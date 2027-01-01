#!/usr/bin/env python3
"""Fail if repotweaks.json cannot be added by Cyanide Terminus."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FEED = ROOT / "repotweaks.json"
REQUIRED = ("id", "name", "scriptURL")
TYPES = {"switch", "text", "color", "slider", "number"}


def main() -> int:
    feed = json.loads(FEED.read_text())
    errors = []
    if not feed.get("repoName"):
        errors.append("repoName is required")
    tweaks = feed.get("tweaks")
    if not isinstance(tweaks, list) or not tweaks:
        errors.append("tweaks must be a non-empty list")
        tweaks = []
    seen = set()
    for tweak in tweaks:
        ident = tweak.get("id", "<missing id>")
        for key in REQUIRED:
            if not tweak.get(key):
                errors.append(f"{ident}: missing {key}")
        url = tweak.get("scriptURL", "")
        if url and not url.startswith("https://"):
            errors.append(f"{ident}: scriptURL must be HTTPS")
        if ident in seen:
            errors.append(f"{ident}: duplicate id")
        seen.add(ident)
        script = ROOT / "tweaks" / Path(url).name if url else None
        if script and not script.is_file():
            errors.append(f"{ident}: missing local script {script.name}")
        elif script:
            for line in script.read_text().splitlines():
                if "@param:" not in line:
                    continue
                parts = [part.strip() for part in line.split("|")]
                if len(parts) < 4:
                    errors.append(f"{script.name}: @param needs 4 pipe fields")
                    continue
                kind = parts[0].split("@param:", 1)[-1].strip()
                if kind not in TYPES:
                    errors.append(f"{script.name}: unknown @param type {kind}")
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"ok: {len(tweaks)} tweak(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
