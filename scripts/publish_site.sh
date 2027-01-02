#!/usr/bin/env bash
# publish_site.sh: put the jinsb source and its page on isaaczipperstein.com/jinsb/
#   1. builds the source (make_jinsb_source.py) and runs check_all.sh; any failure stops here, nothing is published
#   2. writes the page (make_repo_page.py), adds the files in site/jinsb/ (Home Bar Status guide, bridge, agent skill) and re-checks every package's sha256 against repo.json in the staging folder
#   3. copies repo.json, icon.png, packages/, index.html, style.css and copy.js into the portfolio checkout's public/jinsb
#      (the vite input, so a rebuild of dist keeps them) and into dist/jinsb (what nginx serves now)
# The portfolio's nginx routes /jinsb/ (see docs/site.md); this script changes nothing else of the site.
#
# Publishing order per target, so a visitor never gets a half-written feed:
#   a. new package files are added (repo.json still points at the old ones, which are still there)
#   b. everything else (repo.json, index.html, css, js, icon) is moved into place together (rsync --delay-updates)
#   c. superseded package files are removed
# Unchanged files are not rewritten (--checksum), so re-running is a no-op and ETags stay stable.
# dist/ is root-owned on this host: run as root (sudo scripts/publish_site.sh) or the preflight below stops before anything is written.
# SITE=/some/temp/folder scripts/publish_site.sh publishes to a scratch copy instead (use that for tests).
set -euo pipefail
umask 022
SITE="${SITE:-/srv/appdata/portfolio/repo}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
command -v rsync >/dev/null || { echo "rsync is not installed" >&2; exit 1; }

targets=("$SITE/public/jinsb" "$SITE/dist/jinsb")
# Preflight: refuse up front if a target is not writable, so public/ and dist/ never end up different.
for t in "${targets[@]}"; do
  probe="$t"; [ -e "$probe" ] || probe="$(dirname "$t")"
  [ -w "$probe" ] || { echo "not writable: $probe (run as root?)" >&2; exit 1; }
  [ ! -e "$t/packages" ] || [ -w "$t/packages" ] || { echo "not writable: $t/packages (run as root?)" >&2; exit 1; }
done

rm -rf jinsb/packages jinsb/repo.json jinsb/icon.png jinsb/icons
python3 scripts/make_jinsb_source.py jinsb/source -o jinsb >/dev/null
scripts/check_all.sh >/dev/null
stage="$(mktemp -d)"; trap 'rm -rf "$stage"' EXIT
python3 scripts/make_repo_page.py jinsb/repo.json "$stage" >/dev/null
cp jinsb/repo.json jinsb/icon.png "$stage/"
cp -R jinsb/packages "$stage/packages"
[ -d jinsb/icons ] && cp -R jinsb/icons "$stage/icons" || true
# Hand-written pages and downloads that live beside the feed (site/jinsb/), kept so --delete-after never removes them.
[ -d site/jinsb ] && cp -R site/jinsb/. "$stage/"
python3 - "$stage" <<'PY'
import hashlib, json, sys
root = sys.argv[1]
repo = json.load(open(root + "/repo.json"))
for p in repo["packages"]:
    if hashlib.sha256(open(root + "/" + p["file"], "rb").read()).hexdigest() != p["sha256"]:
        sys.exit("staged package does not match repo.json: " + p["id"])
print("staged feed ok:", len(repo["packages"]), "packages")
PY

flags=(-rl --checksum --chmod=D755,F644)
for t in "${targets[@]}"; do
  mkdir -p "$t/packages"
  rsync "${flags[@]}" "$stage/packages/" "$t/packages/"
  # Do not delete the site's hand-authored guides/media or the host-local downloads.json.
  # Only the packages/ directory is generator-owned and safe to prune below.
  rsync "${flags[@]}" --delay-updates --exclude=/packages/ --exclude=/downloads.json "$stage/" "$t/"
  rsync "${flags[@]}" --delete "$stage/packages/" "$t/packages/"
  chmod 755 "$t"
done
echo "published to $SITE/{public,dist}/jinsb"
