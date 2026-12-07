"""Shared helper: rebuild media/manifest.json from the per-item JSON files.

manifest.json is a derived file: every generated asset owns media/items/<id>.json,
so concurrent runs never edit the same path. Run
`python minimax-studio/scripts/minimax_generate.py --manifest-only` to refresh it.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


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
