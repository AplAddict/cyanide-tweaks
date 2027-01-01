#!/usr/bin/env bash
# publish_site.sh: put the jinsb source and its page on isaaczipperstein.com/jinsb/
#   1. builds the source (make_jinsb_source.py) and runs check_all.sh
#   2. writes the page (make_repo_page.py)
#   3. copies repo.json, icon.png, packages/, index.html, style.css and copy.js into the portfolio checkout's public/jinsb
#      (kept in git there, so a rebuild keeps them) and into dist/jinsb (what nginx serves now)
# The portfolio's nginx routes /jinsb/ (see its nginx.conf); this script changes nothing else of the site.
set -euo pipefail
SITE="${SITE:-/srv/appdata/portfolio/repo}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
rm -rf jinsb/packages jinsb/repo.json jinsb/icon.png jinsb/icons
python3 scripts/make_jinsb_source.py jinsb/source -o jinsb >/dev/null
scripts/check_all.sh >/dev/null
stage="$(mktemp -d)"; trap 'rm -rf "$stage"' EXIT
python3 scripts/make_repo_page.py jinsb/repo.json "$stage" >/dev/null
cp jinsb/repo.json jinsb/icon.png "$stage/"
cp -R jinsb/packages "$stage/packages"
[ -d jinsb/icons ] && cp -R jinsb/icons "$stage/icons" || true
for target in "$SITE/public/jinsb" "$SITE/dist/jinsb"; do
  mkdir -p "$target"
  rsync -a --delete "$stage"/ "$target"/
  find "$target" -type d -exec chmod 755 {} + ; find "$target" -type f -exec chmod 644 {} +
done
echo "published to $SITE/{public,dist}/jinsb"
