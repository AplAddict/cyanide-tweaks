#!/usr/bin/env bash
# Build both feeds, run every test and validator. Fails if a committed build output is stale.
set -euo pipefail
cd "$(dirname "$0")/.."
clean_before=$(git status --porcelain -- tweaks jinsb src test)

python3 scripts/build_intruder_alert.py
python3 scripts/make_jinsb_source.py jinsb/source -o jinsb
rmdir jinsb/icons 2>/dev/null || true

node test/intruder_alert.test.js | tail -1
node test/jinsb.test.js | tail -1

python3 scripts/validate_repo.py
python3 scripts/validate_jinsb.py

# The committed jinsb feed must hash to what repo.json says (fresh clone, no rebuild).
want=$(python3 -c "import json;print(json.load(open('jinsb/repo.json'))['packages'][0]['sha256'])")
have=$(sha256sum jinsb/packages/*.json | cut -d' ' -f1)
[ "$want" = "$have" ] || { echo "jinsb sha256 mismatch: $want != $have" >&2; exit 1; }
echo "jinsb sha256 ok: $have"

# On a clean tree, rebuilding must not change anything (a change means a committed output is stale).
if [ -z "$clean_before" ] && [ -n "$(git status --porcelain -- tweaks jinsb)" ]; then
  echo "committed build output is stale; rebuilt files differ:" >&2; git status --short -- tweaks jinsb >&2; exit 1
fi
echo "all checks passed"
