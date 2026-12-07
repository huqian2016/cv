#!/usr/bin/env python3
"""Delete one published asset (its media/items/<id>.json plus the media file).

Idempotent: deleting an id that is already gone exits 0 after rebuilding the manifest,
so the workflow can safely re-run it after syncing with a branch that moved.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from manifest_util import build_manifest

ROOT = Path(__file__).resolve().parent.parent
MEDIA = Path(os.environ.get("OUTPUT_DIR") or ROOT / "media")


def safe_name(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "-", value)[:80]


def main() -> int:
    entry_id = (os.environ.get("ENTRY_ID") or "").strip()
    if not entry_id:
        print("ENTRY_ID is empty", file=sys.stderr)
        return 2

    item_path = MEDIA / "items" / f"{safe_name(entry_id)}.json"
    if not item_path.exists():
        print(f"entry {entry_id} not found (already deleted?)")
        build_manifest(MEDIA)
        return 0

    item = json.loads(item_path.read_text(encoding="utf-8-sig"))
    item_path.unlink()
    print(f"removed items/{item_path.name}")

    media_name = item.get("file")
    if media_name:
        media_path = MEDIA / Path(str(media_name)).name  # drop any directory part
        if media_path.exists():
            media_path.unlink()
            print(f"removed {media_path.name}")

    build_manifest(MEDIA)
    return 0


if __name__ == "__main__":
    sys.exit(main())
