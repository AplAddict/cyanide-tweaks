#!/usr/bin/env python3
"""Checks for the hand-written pages in site/jinsb/ (the Home Bar Status guide, bridge and agent skill)."""
import json, re, subprocess, sys, tempfile, time, urllib.request
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site" / "jinsb"
FILES = ["home-bar-status.html", "home-bar-status.css", "hbs_feed.py", "hbs-config-example.json", "home-bar-status-skill.md"]
errors = []


def err(msg):
    errors.append(msg)


for f in FILES:
    if not (SITE / f).is_file():
        err("missing site/jinsb/" + f)
if errors:
    sys.exit("\n".join(errors))

html = (SITE / "home-bar-status.html").read_text(encoding="utf-8")
skill = (SITE / "home-bar-status-skill.md").read_text(encoding="utf-8")
everything = html + skill + (SITE / "hbs-config-example.json").read_text(encoding="utf-8")


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hrefs, self.ids = [], set()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            self.ids.add(a["id"])
        for k in ("href", "src"):
            if k in a:
                self.hrefs.append(a[k])


p = Links()
p.feed(html)
for href in p.hrefs:
    if href.startswith("#"):
        if href[1:] not in p.ids:
            err("anchor without target: " + href)
    elif not re.match(r"[a-z]+:|/", href) and not (SITE / href.split("?")[0]).is_file():
        err("relative link to a missing file: " + href)
    elif href.startswith("/jinsb/") and href != "/jinsb/" and not (SITE / href[len("/jinsb/"):].split("?")[0]).is_file() and not href.endswith(("style.css", "icon.png")):
        err("link to a file that is not shipped: " + href)

if not skill.startswith("---\nname: home-bar-status-setup\n") or "\ndescription: " not in skill.split("---")[1]:
    err("skill needs name and description frontmatter")
for must in ("Never enable Tailscale Funnel", "**No secrets in the feed or the URL.**", "Do not fabricate data", "HBS feed host="):
    if must not in skill and must.lower() not in skill.lower():
        err("skill is missing: " + must)
for banned in (r"tail5cb2d5", r"server\.tail", r"(?i)\b(api[_-]?key|secret|token|password)\s*[:=]\s*\S{6,}", r"(?i)State \(demo\)|Value \(demo\)|feed probe|blocking (fetch|fallback)|live input"):
    if re.search(banned, everything):
        err("banned text present: " + banned)

# The bridge runs on the shipped example config and returns a valid feed.
with tempfile.TemporaryDirectory() as d:
    out = subprocess.run([sys.executable, str(SITE / "hbs_feed.py"), "once", "--config", str(SITE / "hbs-config-example.json")], capture_output=True, text=True, timeout=30)
    if out.returncode != 0:
        err("bridge once failed: " + out.stderr[-200:])
    else:
        feed = json.loads(out.stdout)
        if feed.get("state") != "working" or feed.get("values", {}).get("battery", {}).get("value") != 64:
            err("example feed is not the documented working / battery 64")
    # The skill's file-source advice: a file with a stale observed_at is ignored.
    cfgp = Path(d) / "c.json"
    statep = Path(d) / "s.json"
    statep.write_text(json.dumps({"state": "working", "observed_at": int(time.time()) - 5000}))
    cfgp.write_text(json.dumps({"sources": [{"type": "file", "id": "status", "path": str(statep), "max_age": 600}]}))
    out = subprocess.run([sys.executable, str(SITE / "hbs_feed.py"), "once", "--config", str(cfgp)], capture_output=True, text=True, timeout=30)
    if out.returncode != 0 or json.loads(out.stdout).get("state") == "working":
        err("a stale file source must not report its old state")

if errors:
    sys.exit("site pages: " + "; ".join(errors))
print("site pages ok")
