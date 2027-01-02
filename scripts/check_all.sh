#!/usr/bin/env bash
# Build the feed, run every test and validator. Fails if a committed build output is stale.
set -euo pipefail
cd "$(dirname "$0")/.."
clean_before=$(git status --porcelain -- jinsb test)

python3 scripts/make_jinsb_source.py jinsb/source -o jinsb
rmdir jinsb/icons 2>/dev/null || true

node test/jinsb.test.js | tail -1
node test/camerapop.test.js | tail -1
node test/homebar-status.test.js | tail -1

python3 scripts/validate_jinsb.py
python3 test/downloads.test.py
python3 scripts/check_site.py

# The committed jinsb feed must hash to what repo.json says (fresh clone, no rebuild).
python3 - <<'PY'
import hashlib, json, sys
repo = json.load(open("jinsb/repo.json"))
for p in repo["packages"]:
    have = hashlib.sha256(open("jinsb/" + p["file"], "rb").read()).hexdigest()
    if have != p["sha256"]:
        sys.exit("jinsb sha256 mismatch for %s: %s != %s" % (p["id"], p["sha256"], have))
PY
have=ok
echo "jinsb sha256 ok: $have"

# On a clean tree, rebuilding must not change anything (a change means a committed output is stale).
if [ -z "$clean_before" ] && [ -n "$(git status --porcelain -- jinsb)" ]; then
  echo "committed build output is stale; rebuilt files differ:" >&2; git status --short -- jinsb >&2; exit 1
fi
echo "all checks passed"
