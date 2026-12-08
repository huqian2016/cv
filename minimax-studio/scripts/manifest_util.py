"""Shared helper: rebuild media/manifest.json from the per-item JSON files.

manifest.json is a derived file: every generated asset owns media/items/<id>.json,
so concurrent runs never edit the same path. Run
`python minimax-studio/scripts/minimax_generate.py --manifest-only` to refresh it.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path


def safe_item_name(value: str) -> str:
    """Map an entry id to a filename that is safe on every platform."""
    return re.sub(r"[^A-Za-z0-9._-]+", "-", value)[:80]


def build_manifest(media_dir: Path) -> int:
    items_dir = media_dir / "items"
    items = []
    for path in sorted(items_dir.glob("*.json")):
        try:
            items.append(json.loads(path.read_text(encoding="utf-8-sig")))
        except json.JSONDecodeError:
            print(f"skipping unreadable item file {path}", file=sys.stderr)
    items.sort(key=lambda entry: entry.get("created_at", ""), reverse=True)
    items = items[:200]
    media_dir.mkdir(parents=True, exist_ok=True)
    (media_dir / "manifest.json").write_text(
        json.dumps({"items": items}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"manifest.json rebuilt with {len(items)} item(s)", flush=True)
    return len(items)


def adopt_manifest_entries(media_dir: Path) -> int:
    """Create item files for entries written before media/items existed.

    Only entries whose media file is still on disk are adopted, so a deleted asset
    can never be resurrected by a later generation run.
    """
    manifest = media_dir / "manifest.json"
    items_dir = media_dir / "items"
    if not manifest.exists():
        return 0
    try:
        data = json.loads(manifest.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError:
        return 0

    items_dir.mkdir(parents=True, exist_ok=True)
    adopted = 0
    for entry in data.get("items", []):
        entry_id = str(entry.get("id") or "").strip()
        media_name = str(entry.get("file") or "").strip()
        if not entry_id or not media_name:
            continue
        target = items_dir / f"{safe_item_name(entry_id)}.json"
        if target.exists() or not (media_dir / Path(media_name).name).exists():
            continue
        target.write_text(json.dumps(entry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        adopted += 1

    if adopted:
        print(f"adopted {adopted} legacy manifest entr{'y' if adopted == 1 else 'ies'}", flush=True)
    return adopted
