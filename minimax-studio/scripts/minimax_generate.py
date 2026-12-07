#!/usr/bin/env python3
"""Generate one image or one video with the MiniMax API and publish it into docs/media.

Used by .github/workflows/generate.yml, but runnable locally too: every input is an
environment variable, so the workflow only has to map its form inputs to env vars.

Image:  MiniMax-H3-Image  ->  POST /v1/images/generations   (4K-capable, size=WxH)
        image-01          ->  POST /v1/image_generation     (512..2048 px per side)
Video:  MiniMax-H3*       ->  POST /v2/video_generation + poll /v2/query/video_generation
Then the asset is fitted to exactly TARGET_W x TARGET_H (cover + center crop, never
stretched) and appended to docs/media/manifest.json, which the Pages front-end reads.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUTPUT_DIR = Path(os.environ.get("OUTPUT_DIR") or ROOT / "media")
# China region by default; set MINIMAX_BASE_URL=https://api.minimax.io for the international one
BASE_URL = (os.environ.get("MINIMAX_BASE_URL") or "https://api.minimaxi.com").rstrip("/")

IMAGE_TIMEOUT = 600
VIDEO_POLL_INTERVAL = 10
VIDEO_MAX_WAIT = 45 * 60


class GenerationError(RuntimeError):
    pass


def env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


def parse_target(raw: str) -> tuple[int, int]:
    try:
        width, height = (int(part) for part in raw.lower().replace("×", "x").split("x"))
    except ValueError:
        raise GenerationError(f"target_size must look like 1920x1080, got {raw!r}") from None
    if width < 16 or height < 16 or width > 8192 or height > 8192:
        raise GenerationError(f"target_size out of range: {width}x{height}")
    return width, height


def api_json(url: str, api_key: str, payload: dict | None = None, timeout: int = 120) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(
        url,
        data=data,
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST" if data else "GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        raise GenerationError(f"{url} -> HTTP {error.code}: {body}") from None


def download(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=IMAGE_TIMEOUT) as response:
        return response.read()


# --------------------------------------------------------------------------- image

def image_request_size(model: str, target_w: int, target_h: int) -> tuple[int, int]:
    """Pick a size the model accepts, keeping the target aspect ratio."""
    ratio = target_w / target_h
    if not 1 / 3 <= ratio <= 3:
        raise GenerationError(f"aspect ratio {ratio:.2f} not supported by {model} (allowed 1:3..3:1)")

    if model == "MiniMax-H3-Image":
        area = target_w * target_h
        low, high = 655_360, 20_000_000
        scale = 1.0
        if area < low:
            scale = (low / area) ** 0.5
        elif area > high:
            scale = (high / area) ** 0.5
        return max(16, round(target_w * scale)), max(16, round(target_h * scale))

    if model == "image-01":
        scale = 1.0
        longest = max(target_w, target_h)
        if longest < 512:
            scale = 512 / longest
        elif longest > 2048:
            scale = 2048 / longest
        width = min(2048, max(512, round(target_w * scale / 8) * 8))
        height = min(2048, max(512, round(target_h * scale / 8) * 8))
        return width, height

    raise GenerationError(f"unsupported image model {model!r}")


def generate_image(api_key: str, prompt: str, model: str, target_w: int, target_h: int) -> tuple[bytes, dict]:
    if model == "image-01" and len(prompt) > 1500:
        raise GenerationError("image-01 accepts at most 1500 characters of prompt")

    width, height = image_request_size(model, target_w, target_h)
    if model == "image-01":
        payload = {
            "model": model,
            "prompt": prompt,
            "width": width,
            "height": height,
            "response_format": "base64",
            "n": 1,
            "prompt_optimizer": True,
        }
        result = api_json(f"{BASE_URL}/v1/image_generation", api_key, payload, IMAGE_TIMEOUT)
        status = result.get("base_resp") or {}
        if status.get("status_code") != 0:
            raise GenerationError(f"image-01 error {status.get('status_code')}: {status.get('status_msg')}")
        encoded = (result.get("data") or {}).get("image_base64") or []
        if not encoded:
            raise GenerationError(f"image-01 returned no image: {result}")
        return base64.b64decode(encoded[0]), {"requested_size": f"{width}x{height}"}

    payload = {
        "model": model,
        "prompt": prompt,
        "size": f"{width}x{height}",
        "n": 1,
        "output_format": "png",
        "response_format": "b64_json",
    }
    result = api_json(f"{BASE_URL}/v1/images/generations", api_key, payload, IMAGE_TIMEOUT)
    item = (result.get("data") or [{}])[0]
    if "error" in item:
        raise GenerationError(f"image error {item['error'].get('code')}: {item['error'].get('message')}")
    if item.get("b64_json"):
        return base64.b64decode(item["b64_json"]), {"requested_size": f"{width}x{height}"}
    if item.get("url"):
        return download(item["url"]), {"requested_size": f"{width}x{height}"}
    raise GenerationError(f"no image in response: {result}")


# --------------------------------------------------------------------------- video

def generate_video(api_key: str, prompt: str, model: str, resolution: str, ratio: str,
                   duration: int, audio: bool) -> tuple[bytes, dict]:
    if not 4 <= duration <= 15:
        raise GenerationError("duration must be between 4 and 15 seconds")
    if resolution == "2K" and model not in ("MiniMax-H3", "MiniMax-H3-MG"):
        raise GenerationError(f"{model} does not support 2K; use MiniMax-H3 or pick 768P")

    created = api_json(
        f"{BASE_URL}/v2/video_generation",
        api_key,
        {
            "model": model,
            "content": [{"type": "text", "text": prompt}],
            "resolution": resolution,
            "duration": duration,
            "ratio": ratio,
            "generate_audio": audio,
        },
        timeout=120,
    )
    task_id = created.get("task_id")
    if not task_id:
        raise GenerationError(f"no task_id returned: {created}")
    print(f"video task {task_id} queued", flush=True)

    url = f"{BASE_URL}/v2/query/video_generation/{urllib.parse.quote(str(task_id))}"
    deadline = time.monotonic() + VIDEO_MAX_WAIT
    while True:
        task = api_json(url, api_key).get("task") or {}
        status = task.get("status")
        print(f"video task {task_id}: {status}", flush=True)
        if status == "succeeded":
            video_url = (task.get("content") or {}).get("url")
            if not video_url:
                raise GenerationError(f"task succeeded without url: {task}")
            return download(video_url), {"resolution": task.get("resolution"), "ratio": task.get("ratio")}
        if status in ("failed", "cancelled"):
            raise GenerationError(f"video task {status}: {task.get('error')}")
        if time.monotonic() > deadline:
            raise GenerationError(f"video task {task_id} still {status} after {VIDEO_MAX_WAIT}s")
        time.sleep(VIDEO_POLL_INTERVAL)


# --------------------------------------------------------------------------- fit + publish

def fit_image(raw: bytes, target_w: int, target_h: int) -> Image.Image:
    with Image.open(io.BytesIO(raw)) as image:
        return ImageOps.fit(image.convert("RGB"), (target_w, target_h), Image.LANCZOS, centering=(0.5, 0.5))


def fit_video(source: bytes, destination: Path, target_w: int, target_h: int) -> None:
    with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as handle:
        handle.write(source)
        source_path = Path(handle.name)
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error",
                "-i", str(source_path),
                "-vf",
                f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=lanczos,"
                f"crop={target_w}:{target_h}",
                "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
                str(destination),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
    finally:
        source_path.unlink(missing_ok=True)


def write_item(item: dict) -> None:
    """One JSON file per asset: concurrent runs then never touch the same path."""
    items_dir = OUTPUT_DIR / "items"
    items_dir.mkdir(parents=True, exist_ok=True)
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", str(item["id"]))[:80] or uuid.uuid4().hex[:8]
    (items_dir / f"{name}.json").write_text(
        json.dumps(item, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def build_manifest() -> None:
    """Rebuild manifest.json from media/items/*.json (derived file, safe to regenerate)."""
    items_dir = OUTPUT_DIR / "items"
    items = []
    for path in sorted(items_dir.glob("*.json")):
        try:
            items.append(json.loads(path.read_text(encoding="utf-8-sig")))
        except json.JSONDecodeError:
            print(f"skipping unreadable item file {path}", file=sys.stderr)
    items.sort(key=lambda entry: entry.get("created_at", ""), reverse=True)
    items = items[:200]
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUTPUT_DIR / "manifest.json").write_text(
        json.dumps({"items": items}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"manifest.json rebuilt with {len(items)} item(s)", flush=True)


def main() -> None:
    api_key = env("MINIMAX_API_KEY")
    if not api_key:
        raise GenerationError("MINIMAX_API_KEY is empty; add it as a repository secret")

    kind = env("KIND", "image").lower()
    prompt = env("PROMPT")
    if not prompt:
        raise GenerationError("prompt is empty")
    target_w, target_h = parse_target(env("TARGET_SIZE", "1920x1080"))
    request_id = env("REQUEST_ID") or uuid.uuid4().hex

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    token = request_id[:8]
    item = {
        "id": request_id,
        "kind": kind,
        "prompt": prompt,
        "width": target_w,
        "height": target_h,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }

    if kind == "image":
        model = env("IMAGE_MODEL", "MiniMax-H3-Image")
        raw, extra = generate_image(api_key, prompt, model, target_w, target_h)
        image = fit_image(raw, target_w, target_h)
        filename = f"image-{stamp}-{token}.png"
        image.save(OUTPUT_DIR / filename, format="PNG", optimize=True)
        item.update({"model": model, **extra, "file": filename})
    elif kind == "video":
        model = env("VIDEO_MODEL", "MiniMax-H3")
        resolution = env("VIDEO_RESOLUTION", "768P")
        ratio = env("VIDEO_RATIO", "16:9")
        duration = int(env("VIDEO_DURATION", "6"))
        audio = env("VIDEO_AUDIO", "on").lower() not in ("off", "false", "0", "no")
        raw, extra = generate_video(api_key, prompt, model, resolution, ratio, duration, audio)
        filename = f"video-{stamp}-{token}.mp4"
        fit_video(raw, OUTPUT_DIR / filename, target_w, target_h)
        item.update(
            {
                "model": model,
                "resolution": resolution,
                "ratio": ratio,
                "duration": duration,
                "audio": audio,
                "file": filename,
                **{k: v for k, v in extra.items() if v},
            }
        )
    else:
        raise GenerationError(f"kind must be image or video, got {kind!r}")

    write_item(item)
    build_manifest()
    print(f"published docs/media/{filename} ({target_w}x{target_h}) for request {request_id}", flush=True)
    print(f"MEDIA_URL=media/{filename}")


if __name__ == "__main__":
    if "--manifest-only" in sys.argv:
        build_manifest()
        sys.exit(0)
    try:
        main()
    except GenerationError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
