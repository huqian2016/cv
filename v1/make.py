#!/usr/bin/env python3
"""Build the short drama in v1/ end to end, from storyboard.json.

Everything is data driven: edit v1/storyboard.json (or swap prompt text) and re-run.
Each artefact is cached by a content hash, so only changed shots are regenerated.

    python v1/make.py --steps assets        # character sheets + scene plates
    python v1/make.py --steps keyframes     # one still per shot (image edit, uses the sheets)
    python v1/make.py --steps shots         # still -> video for every shot
    python v1/make.py --steps render        # concat + subtitles + title/end cards
    python v1/make.py                       # all of the above

    python v1/make.py --steps shots --only s12,s13 --force
    python v1/make.py --steps shots --from s20
    python v1/make.py --dry-run             # show what would be generated

Cost knobs live in storyboard.json -> settings.video / settings.final.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".cache"
STATE_FILE = CACHE / "state.json"

BASE_URL = (os.environ.get("MINIMAX_BASE_URL") or "https://api.minimaxi.com").rstrip("/")
API_KEY = (os.environ.get("MINIMAX_API_KEY") or "").strip()

POLL_INTERVAL = 8
VIDEO_TIMEOUT = 20 * 60
RETRIES = 3


# --------------------------------------------------------------------- basics

def log(msg: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def die(msg: str) -> None:
    print(f"ERROR: {msg}", file=sys.stderr, flush=True)
    sys.exit(1)


def api_key() -> str:
    global API_KEY
    if API_KEY:
        return API_KEY
    key_file = ROOT.parent / "minmax-api-key.md"
    if key_file.exists():
        for line in key_file.read_text(encoding="utf-8").splitlines():
            if line.lower().startswith("key:"):
                API_KEY = line.split(":", 1)[1].strip()
                return API_KEY
    die("set MINIMAX_API_KEY or add a 'key: ...' line to minmax-api-key.md")


def sha(*parts) -> str:
    h = hashlib.sha256()
    for part in parts:
        h.update(repr(part).encode("utf-8"))
    return h.hexdigest()[:16]


def load_state() -> dict:
    CACHE.mkdir(parents=True, exist_ok=True)
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            pass
    return {}


def save_state(state: dict) -> None:
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def http_json(url: str, payload: dict | None = None, timeout: int = 120) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(
        url,
        data=data,
        headers={"Authorization": f"Bearer {api_key()}", "Content-Type": "application/json"},
        method="POST" if data else "GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {error.code}: {body[:400]}") from None


def download(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=300) as response:
        return response.read()


def upload_media(data: bytes, filename: str, purpose: str = "video_generation_input") -> str:
    boundary = f"----v1{uuid.uuid4().hex}"
    suffix = Path(filename).suffix.lower()
    mime = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}.get(
        suffix, "application/octet-stream"
    )
    body = bytearray()
    body += f"--{boundary}\r\nContent-Disposition: form-data; name=\"purpose\"\r\n\r\n{purpose}\r\n".encode()
    body += (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
        f"Content-Type: {mime}\r\n\r\n"
    ).encode()
    body += data
    body += f"\r\n--{boundary}--\r\n".encode()

    request = urllib.request.Request(
        f"{BASE_URL}/v1/files/upload",
        data=bytes(body),
        headers={"Authorization": f"Bearer {api_key()}",
                 "Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=300) as response:
        result = json.loads(response.read().decode("utf-8"))
    status = result.get("base_resp") or {}
    if status.get("status_code") != 0:
        raise RuntimeError(f"upload error {status.get('status_code')}: {status.get('status_msg')}")
    return str((result.get("file") or {}).get("file_id"))


def with_retries(label: str, fn):
    last = None
    for attempt in range(1, RETRIES + 1):
        try:
            return fn()
        except Exception as error:  # noqa: BLE001 - surface the last message
            last = error
            wait = min(30, 5 * attempt)
            log(f"  {label} failed ({attempt}/{RETRIES}): {str(error)[:200]}")
            if attempt < RETRIES:
                time.sleep(wait)
    raise RuntimeError(f"{label} failed after {RETRIES} attempts: {last}")


# ----------------------------------------------------------------- generators

def gen_image(prompt: str, size: str, model: str, fmt: str, refs: list[str] | None = None) -> bytes:
    def call() -> bytes:
        if refs:
            payload = {
                "model": model,
                "prompt": prompt,
                "images": [{"image_url": ref} for ref in refs],
                "size": size,
                "response_format": "b64_json",
                "output_format": fmt,
            }
            result = http_json(f"{BASE_URL}/v1/images/edits", payload, timeout=600)
        else:
            payload = {
                "model": model,
                "prompt": prompt,
                "size": size,
                "n": 1,
                "response_format": "b64_json",
                "output_format": fmt,
            }
            result = http_json(f"{BASE_URL}/v1/images/generations", payload, timeout=600)
        item = (result.get("data") or [{}])[0]
        if "error" in item:
            raise RuntimeError(f"image error {item['error'].get('code')}: {item['error'].get('message')}")
        if item.get("b64_json"):
            import base64
            return base64.b64decode(item["b64_json"])
        if item.get("url"):
            return download(item["url"])
        raise RuntimeError("no image in response")

    return with_retries("image", call)


def gen_video(prompt: str, model: str, resolution: str, duration: int, audio: bool,
              first_frame_id: str | None) -> bytes:
    def submit() -> str:
        content = [{"type": "text", "text": prompt}]
        if first_frame_id:
            content.append({"type": "image_url",
                            "image_url": {"url": f"mm_file://{first_frame_id}"},
                            "role": "first_frame"})
        result = http_json(
            f"{BASE_URL}/v2/video_generation",
            {
                "model": model,
                "content": content,
                "resolution": resolution,
                "duration": duration,
                "ratio": "adaptive" if first_frame_id else "9:16",
                "generate_audio": audio,
            },
            timeout=120,
        )
        task_id = result.get("task_id")
        if not task_id:
            raise RuntimeError(f"no task_id: {result}")
        return str(task_id)

    task_id = with_retries("submit", submit)
    log(f"  task {task_id} queued")
    deadline = time.monotonic() + VIDEO_TIMEOUT
    while True:
        task = (http_json(f"{BASE_URL}/v2/query/video_generation/{task_id}") or {}).get("task") or {}
        status = task.get("status")
        if status == "succeeded":
            url = (task.get("content") or {}).get("url")
            if not url:
                raise RuntimeError(f"task succeeded without url: {task}")
            return download(url)
        if status in ("failed", "cancelled"):
            raise RuntimeError(f"video {status}: {task.get('error')}")
        if time.monotonic() > deadline:
            raise RuntimeError(f"video task timeout after {VIDEO_TIMEOUT}s")
        time.sleep(POLL_INTERVAL)


# ----------------------------------------------------------------------- ffmpeg

def ffmpeg_exe() -> str:
    import shutil
    exe = os.environ.get("FFMPEG_BINARY") or shutil.which("ffmpeg")
    if not exe:
        die("ffmpeg not found: install it or set FFMPEG_BINARY")
    return exe


FFMPEG = None
FFPROBE = None


def ff_path(path: Path) -> str:
    """Path usable inside an ffmpeg filter (drive colons must be escaped)."""
    return path.resolve().as_posix().replace(":", r"\:")


def ff_text(text: str) -> str:
    return (str(text).replace("\\", r"\\").replace(":", r"\:")
            .replace("'", r"\'").replace("%", r"\%"))


def run(cmd: list[str]) -> str:
    completed = subprocess.run(cmd, capture_output=True, text=True)
    if completed.returncode != 0:
        raise RuntimeError(f"{' '.join(cmd[:4])} ... failed:\n{completed.stderr[-800:]}")
    return completed.stdout


def normalize_video(source: bytes, destination: Path, width: int, height: int, fps: int,
                    duration: float) -> None:
    tmp = CACHE / f"raw-{uuid.uuid4().hex}.mp4"
    tmp.write_bytes(source)
    try:
        probe = run([FFPROBE, "-v", "error", "-show_entries", "stream=codec_type",
                     "-of", "csv=p=0", str(tmp)])
        has_audio = "audio" in probe
        cmd = [FFMPEG, "-y", "-loglevel", "error", "-i", str(tmp)]
        if not has_audio:
            cmd += ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"]
        cmd += [
            "-vf", (f"scale={width}:{height}:force_original_aspect_ratio=increase:flags=lanczos,"
                    f"crop={width}:{height},fps={fps},setsar=1"),
            "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
            "-t", f"{duration:.3f}",
            "-shortest", "-movflags", "+faststart", str(destination),
        ]
        run(cmd)
    finally:
        tmp.unlink(missing_ok=True)


def probe_duration(path: Path) -> float:
    out = run([FFPROBE, "-v", "error", "-show_entries", "format=duration",
               "-of", "default=nw=1:nk=1", str(path)])
    return float(out.strip() or 0)


def srt_time(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


# -------------------------------------------------------------------- storyboard

def resolve(text: str, board: dict) -> str:
    def sub(match: re.Match) -> str:
        name = match.group(1)
        if name in board["characters"]:
            return board["characters"][name]["prompt"]
        if name in board["scenes"]:
            return board["scenes"][name]["prompt"]
        return match.group(0)

    return re.sub(r"\{(\w+)\}", sub, text)


def shot_frame_prompt(shot: dict, board: dict) -> str:
    if shot.get("frame_en"):
        return resolve(shot["frame_en"], board)
    scene = board["scenes"][shot["scene"]]["prompt"]
    style = board["settings"].get("keyframe_style", "photorealistic cinematic still")
    return f"{scene}. {resolve(shot['prompt'], board)}. {style}"


def shot_ids(board: dict) -> list[str]:
    return [shot["id"] for shot in board["shots"]]


# ------------------------------------------------------------------------ steps

def step_assets(board: dict, state: dict, force: bool) -> None:
    cfg = board["settings"]["image"]
    (ROOT / "assets/characters").mkdir(parents=True, exist_ok=True)
    (ROOT / "assets/scenes").mkdir(parents=True, exist_ok=True)

    for kind, folder in (("characters", "assets/characters"), ("scenes", "assets/scenes")):
        for name, entry in board[kind].items():
            key = f"{kind[:-1]}:{name}"
            prompt = (
                f"Full body photograph of {entry['prompt']}, standing straight facing the camera, "
                f"plain light grey seamless studio background, soft even lighting, photorealistic, "
                f"no text, no labels, no panels."
                if kind == "characters"
                else f"{entry['prompt']}, no people, empty location, wide establishing view, photorealistic."
            )
            digest = sha(prompt, cfg["size"], cfg["model"])
            path = ROOT / folder / f"{name}.{cfg['output_format']}"
            if not force and state.get(key, {}).get("hash") == digest and path.exists():
                log(f"assets {key}: cached")
                continue
            log(f"assets {key}: generating")
            path.write_bytes(gen_image(prompt, cfg["size"], cfg["model"], cfg["output_format"]))
            state[key] = {"hash": digest, "file": str(path.relative_to(ROOT)).replace("\\", "/")}
            save_state(state)


def step_keyframes(board: dict, state: dict, force: bool, only: set[str] | None,
                   workers: int = 1) -> None:
    cfg = board["settings"]
    if not cfg.get("keyframes", False):
        log("keyframes: disabled in settings, skipping")
        return
    img = cfg["image"]
    (ROOT / "assets/keyframes").mkdir(parents=True, exist_ok=True)

    # Upload every reference panel once, then reuse the mm_file ids for all shots.
    uploaded: dict[str, str] = {}
    for kind in ("characters", "scenes"):
        for name in board[kind]:
            ref_path = ROOT / "assets" / kind / f"{name}.{img['output_format']}"
            if ref_path.exists():
                key = f"{kind[:-1]}:{name}"
                uploaded[key] = upload_media(ref_path.read_bytes(), ref_path.name)
    log(f"keyframes: {len(uploaded)} reference panel(s) uploaded")

    lock = threading.Lock()
    queue = [shot for shot in board["shots"] if not only or shot["id"] in only]

    def handle(shot: dict) -> None:
        sid = shot["id"]
        prompt = shot_frame_prompt(shot, board)
        digest = sha(prompt, img["size"], img["model"])
        key = f"keyframe:{sid}"
        path = ROOT / "assets/keyframes" / f"{sid}.{img['output_format']}"
        with lock:
            if not force and state.get(key, {}).get("hash") == digest and path.exists():
                log(f"keyframe {sid}: cached")
                return

        refs = []
        for name in [*shot.get("cast", []), shot["scene"]]:
            kind = "characters" if name in board["characters"] else "scenes"
            ref = uploaded.get(f"{kind[:-1]}:{name}")
            if ref:
                refs.append(f"mm_file://{ref}")

        log(f"keyframe {sid}: generating ({len(refs)} ref panel(s))")
        try:
            data = gen_image(prompt, img["size"], img["model"], img["output_format"], refs=refs)
        except Exception as error:  # noqa: BLE001 - keep going
            log(f"keyframe {sid}: FAILED {str(error)[:200]}")
            return
        path.write_bytes(data)
        with lock:
            state[key] = {"hash": digest, "file": str(path.relative_to(ROOT)).replace("\\", "/")}
            save_state(state)
        log(f"keyframe {sid}: ok")

    if workers > 1:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            list(pool.map(handle, queue))
    else:
        for shot in queue:
            handle(shot)


def step_shots(board: dict, state: dict, force: bool, only: set[str] | None,
               start_from: str | None, limit: int | None, workers: int = 1) -> None:
    cfg = board["settings"]
    vid = cfg["video"]
    final = cfg["final"]
    (ROOT / "shots").mkdir(parents=True, exist_ok=True)

    ids = shot_ids(board)
    if start_from:
        ids = ids[ids.index(start_from):] if start_from in ids else ids

    queue = [shot for shot in board["shots"] if shot["id"] in ids and (not only or shot["id"] in only)]
    if limit:
        queue = queue[:limit]
    if not queue:
        log("shots: nothing to do")
        return

    lock = threading.Lock()
    counter = {"done": 0, "failed": 0}
    total = len(queue)
    started = time.monotonic()

    def handle(shot: dict) -> None:
        sid = shot["id"]
        prompt = resolve(shot["prompt"], board)
        duration = int(shot.get("duration") or vid["duration"])
        keyframe = ROOT / "assets/keyframes" / f"{sid}.{cfg['image']['output_format']}"
        frame_digest = sha(keyframe.read_bytes()) if cfg.get("keyframes") and keyframe.exists() else "none"
        digest = sha(prompt, vid["model"], vid["resolution"], duration, vid["audio"],
                     final["width"], final["height"], final["fps"], frame_digest)
        key = f"shot:{sid}"
        path = ROOT / "shots" / f"{sid}.mp4"
        with lock:
            if not force and state.get(key, {}).get("hash") == digest and path.exists():
                log(f"shot {sid}: cached")
                return

        shot_started = time.monotonic()
        log(f"shot {sid} ({shot['caption']}): {duration}s {vid['resolution']} {vid['model']}")
        try:
            frame_id = None
            if cfg.get("keyframes") and keyframe.exists():
                frame_id = with_retries("upload", lambda: upload_media(keyframe.read_bytes(), keyframe.name))
            raw = gen_video(prompt, vid["model"], vid["resolution"], duration, vid["audio"], frame_id)
            normalize_video(raw, path, final["width"], final["height"], final["fps"], duration)
        except Exception as error:  # noqa: BLE001 - keep the batch going
            with lock:
                counter["failed"] += 1
            log(f"shot {sid}: FAILED {str(error)[:200]}")
            return

        with lock:
            state[key] = {"hash": digest, "file": str(path.relative_to(ROOT)).replace("\\", "/")}
            save_state(state)
            counter["done"] += 1
            remaining = total - counter["done"] - counter["failed"]
            eta = (time.monotonic() - started) / max(1, counter["done"]) * remaining / 60
            log(f"shot {sid}: done in {time.monotonic() - shot_started:.0f}s "
                f"[{counter['done']}/{total}, {counter['failed']} failed, eta {eta:.0f} min]")

    if workers > 1:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            list(pool.map(handle, queue))
    else:
        for shot in queue:
            handle(shot)


def step_render(board: dict, state: dict) -> None:
    cfg = board["settings"]["final"]
    (ROOT / "build").mkdir(parents=True, exist_ok=True)

    clips = []
    timeline = []
    cursor = 0.0
    for shot in board["shots"]:
        source = ROOT / "shots" / f"{shot['id']}.mp4"
        if not source.exists():
            die(f"missing clip {source.name}; run --steps shots first")
        want = float(shot.get("duration") or board["settings"]["video"]["duration"])
        actual = probe_duration(source)
        if actual > want + 0.05:
            # MiniMax pads a few frames; cut back to the planned length so the timing matches the design.
            trimmed = ROOT / "build" / f"trim-{shot['id']}.mp4"
            run([FFMPEG, "-y", "-loglevel", "error", "-i", str(source), "-t", f"{want:.3f}",
                 "-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-pix_fmt", "yuv420p",
                 "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(trimmed)])
            source = trimmed
            actual = want
        clips.append(source)
        timeline.append((cursor, cursor + actual, shot.get("subtitle") or "", shot))
        cursor += actual

    list_file = ROOT / "build" / "concat.txt"
    list_file.write_text("".join(f"file '{c.as_posix()}'\n" for c in clips), encoding="utf-8")

    srt_file = ROOT / "build" / "subtitles.srt"
    srt_lines = []
    for index, (begin, end, text, _shot) in enumerate(
        [t for t in timeline if t[2]], start=1
    ):
        srt_lines.append(f"{index}\n{srt_time(begin)} --> {srt_time(end)}\n{text}\n")
    srt_file.write_text("\n".join(srt_lines), encoding="utf-8")

    joined = ROOT / "build" / "joined.mp4"
    run([FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0",
         "-i", str(list_file), "-c", "copy", str(joined)])

    font = next((p for p in [ROOT / "build" / "font.ttf",
                             Path("C:/Windows/Fonts/msyh.ttc"),
                             Path("/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc")]
                 if p.exists()), None)

    filters = []
    if cfg.get("burn_subtitles"):
        filters.append(f"subtitles='{ff_path(srt_file)}':force_style='FontSize=20,Outline=2,"
                       f"Alignment=2,MarginV=60'")
    if font and cfg.get("title_card"):
        filters.append(
            f"drawtext=fontfile='{ff_path(font)}':text='{ff_text(cfg['title_card'])}':fontcolor=white:"
            f"fontsize=64:box=1:boxcolor=black@0.55:boxborderw=24:x=(w-text_w)/2:y=h*0.20:enable='lt(t,2.2)'"
        )
    if font and cfg.get("end_card"):
        filters.append(
            f"drawtext=fontfile='{ff_path(font)}':text='{ff_text(cfg['end_card'])}':fontcolor=white:"
            f"fontsize=44:box=1:boxcolor=black@0.55:boxborderw=20:x=(w-text_w)/2:y=h*0.26:"
            f"enable='gt(t,{max(0.0, cursor - 2.2)})'"
        )

    out = ROOT / "final.mp4"
    cmd = [FFMPEG, "-y", "-loglevel", "error", "-i", str(joined)]
    if filters:
        cmd += ["-vf", ",".join(filters)]
    cmd += ["-c:v", "libx264", "-crf", str(cfg.get("crf", 26)), "-preset", "medium",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k",
            "-movflags", "+faststart", str(out)]
    run(cmd)

    meta = {
        "title": board["title"],
        "version": board["version"],
        "duration": round(cursor, 2),
        "shots": len(clips),
        "size": [cfg["width"], cfg["height"]],
        "built_at": datetime.now().isoformat(timespec="seconds"),
    }
    (ROOT / "build" / "final.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n",
                                               encoding="utf-8")
    log(f"render: {out.name} {meta['duration']}s / {len(clips)} shots / "
        f"{out.stat().st_size / 1_048_576:.1f} MB")


# ------------------------------------------------------------------------- main

def main() -> None:
    global FFMPEG, FFPROBE
    parser = argparse.ArgumentParser(description="Build v1 short drama from storyboard.json")
    parser.add_argument("--steps", default="all",
                        help="comma separated: assets,keyframes,shots,render or all")
    parser.add_argument("--only", default="", help="comma separated shot ids, e.g. s12,s13")
    parser.add_argument("--from", dest="start_from", default="", help="start at this shot id")
    parser.add_argument("--limit", type=int, default=0, help="generate at most N shots this run")
    parser.add_argument("--workers", type=int, default=1, help="parallel shot workers (1-4)")
    parser.add_argument("--force", action="store_true", help="ignore the cache")
    parser.add_argument("--dry-run", action="store_true", help="list what would be generated")
    args = parser.parse_args()

    board = json.loads((ROOT / "storyboard.json").read_text(encoding="utf-8-sig"))
    state = load_state()
    only = {s.strip() for s in args.only.split(",") if s.strip()} or None
    steps = [s.strip() for s in args.steps.split(",") if s.strip()]
    if "all" in steps:
        steps = ["assets", "keyframes", "shots", "render"]

    if args.dry_run:
        log(f"storyboard: {board['title']} ({board['version']}) — {len(board['shots'])} shots")
        for name in steps:
            log(f"would run step: {name}")
        for shot in board["shots"]:
            if only and shot["id"] not in only:
                continue
            log(f"  {shot['id']} [{shot['scene']}] {shot['caption']}")
        return

    if any(step in steps for step in ("assets", "keyframes", "shots", "render")):
        FFMPEG = ffmpeg_exe()
        import shutil as _shutil
        FFPROBE = _shutil.which("ffprobe") or str(Path(FFMPEG).with_name(
            "ffprobe.exe" if os.name == "nt" else "ffprobe"))

    started = time.monotonic()
    if "assets" in steps:
        step_assets(board, state, args.force)
    if "keyframes" in steps:
        step_keyframes(board, state, args.force, only, max(1, min(3, args.workers)))
    if "shots" in steps:
        step_shots(board, state, args.force, only, args.start_from or None, args.limit or None,
                   max(1, min(4, args.workers)))
    if "render" in steps:
        step_render(board, state)
    log(f"finished in {(time.monotonic() - started) / 60:.1f} min")


if __name__ == "__main__":
    main()
