#!/usr/bin/env python3
"""Check jinsb/repo.json and jinsb/packages/*.json the way jinsb's Sources.m loads them.

Mirrors apply_index, sources_install and sources_prefs_schema from jinsb 2.6.0. It cannot prove the
app accepts the feed; it catches every condition in which the app's loader would skip or refuse it.
"""
import hashlib
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JINSB = ROOT / "jinsb"
KINDS = {"switch", "slider", "text", "choice", "note"}
MAX_PACKAGE = 2 * 1024 * 1024
ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}")
AUTHOR = "IZIP (AplAddict)"
errors = []


def err(msg):
    errors.append(msg)


def text(v):
    return v if isinstance(v, str) else str(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def check_prefs(pid, rows, script):
    keys = []
    for i, r in enumerate(rows):
        where = f"{pid} prefs[{i}]"
        if not isinstance(r, dict) or r.get("kind") not in KINDS:
            err(f"{where}: kind must be one of {sorted(KINDS)} (the app silently drops the row)")
            continue
        if not (text(r.get("title")) or text(r.get("key"))):
            err(f"{where}: needs title or key")
        if r["kind"] == "note":
            continue
        key = text(r.get("key"))
        if not key:
            err(f"{where}: non-note row needs key")
            continue
        keys.append(key)
        if r["kind"] == "slider":
            lo = r.get("min", 0)
            hi = r.get("max", 1)
            if not all(isinstance(x, (int, float)) for x in (lo, hi)) or hi <= lo:
                err(f"{where}: slider needs numeric min < max")
            elif not lo <= r.get("default", lo) <= hi:
                err(f"{where}: default outside min..max (the app clamps it)")
        if r["kind"] == "switch" and not isinstance(r.get("default"), bool):
            err(f"{where}: switch default should be true/false")
        if r["kind"] == "choice" and not (r.get("options") and all(text(o) for o in r["options"])):
            err(f"{where}: choice needs options")
    dup = {k for k in keys if keys.count(k) > 1}
    if dup:
        err(f"{pid}: duplicate pref keys {sorted(dup)}")
    used = set(re.findall(r"\b(?:bool|num|str|pref)\(\"(\w+)\"", script))
    # Helpers that take a pref key as an argument, and a table of link switches (Home Bar Status).
    used |= set(re.findall(r"\bliveColor\(\"(\w+)\"", script))
    for a, b in re.findall(r"\bcolorFrom\(\"(\w+)\",\s*\"(\w+)\"", script):
        used |= {a, b}
    used |= set(re.findall(r"\b(open\w+):\s*\"https://", script))
    if used - set(keys):
        err(f"{pid}: script reads prefs that are not declared: {sorted(used - set(keys))}")
    if set(keys) - used:
        err(f"{pid}: declared prefs the script never reads: {sorted(set(keys) - used)}")


def check_script(pid, script):
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f:
        f.write(script)
    r = subprocess.run(["node", "--check", f.name], capture_output=True, text=True)
    Path(f.name).unlink()
    if r.returncode:
        err(f"{pid}: script does not parse: {r.stderr.strip().splitlines()[-1] if r.stderr else r.returncode}")


def main() -> int:
    repo = json.loads((JINSB / "repo.json").read_text())
    if not isinstance(repo.get("packages"), list):
        err("repo.json: packages must be a list (otherwise 'not a jinsb source')")
        repo = {"packages": []}
    if not text(repo.get("name")):
        err("repo.json: name missing (the app falls back to the URL)")
    if "icon" in repo and not (JINSB / repo["icon"]).is_file():
        err(f"repo.json: icon {repo['icon']} not found (source icon, optional)")
    ids = set()
    for p in repo["packages"]:
        pid = text(p.get("id")) or "<none>"
        if not ID_RE.fullmatch(pid) or pid.startswith("."):
            err(f"{pid}: invalid id")
        if not text(p.get("version")):
            err(f"{pid}: version missing (the app skips the entry)")
        if pid in ids:
            err(f"{pid}: duplicate id")
        ids.add(pid)
        if p.get("only") not in (None, "duo", "bar"):
            err(f"{pid}: only must be duo or bar")
        if not text(p.get("section")):
            err(f"{pid}: no section (it lands under 'Tweaks')")
        if p.get("icon") and not (JINSB / p["icon"]).is_file():
            err(f"{pid}: icon {p['icon']} not found (the app shows no icon, no error)")
        rel = p.get("file")
        if not rel or rel.startswith(("/", "http:", "https:")) or ".." in Path(rel).parts:
            err(f"{pid}: file must be a relative path inside jinsb/ (got {rel!r})")
            continue
        path = JINSB / rel
        if not path.is_file():
            err(f"{pid}: {rel} does not exist")
            continue
        data = path.read_bytes()
        if len(data) > MAX_PACKAGE:
            err(f"{pid}: package is {len(data)} bytes, app limit {MAX_PACKAGE}")
        if not p.get("sha256"):
            err(f"{pid}: no sha256 (the app would install without a check)")
        elif p["sha256"].lower() != hashlib.sha256(data).hexdigest():
            err(f"{pid}: sha256 mismatch: repo.json {p['sha256']} != file {hashlib.sha256(data).hexdigest()}")
        body = json.loads(data)
        if not text(body.get("script")):
            err(f"{pid}: package has no script")
            continue
        if text(body.get("id")) != pid:
            err(f"{pid}: package file id is {body.get('id')!r}")
        if body.get("version") != p.get("version"):
            err(f"{pid}: version differs between repo.json and package file")
        for k in ("name", "section", "description", "author"):
            if body.get(k) != p.get(k):
                err(f"{pid}: {k} differs between repo.json and package file")
        name, descr = text(p.get("name")), text(p.get("description"))
        if p.get("author") != AUTHOR:
            err(f"{pid}: author must be exactly {AUTHOR!r}, got {p.get('author')!r}")
        if name.endswith(" (Beta)") != descr.startswith("Beta. "):
            err(f"{pid}: a beta needs the name to end in ' (Beta)' and the description to start with 'Beta. '")
        check_script(pid, body["script"])
        check_prefs(pid, body.get("prefs") or [], body["script"])
        m = re.search(r'const VERSION = "([^"]+)"', body["script"])
        if m and m.group(1) != p["version"]:
            err(f"{pid}: script VERSION {m.group(1)} != package version {p['version']}")
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"ok: {len(repo['packages'])} jinsb package(s) loadable, sha256 matches")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
