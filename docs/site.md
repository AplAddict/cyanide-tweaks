# IZIP Repo site (isaaczipperstein.com/jinsb/)

The public page and the jinsb feed are one static folder, `https://isaaczipperstein.com/jinsb/`:

| File | Made by | Used by |
|---|---|---|
| `repo.json`, `packages/*.json`, `icon.png` | `scripts/make_jinsb_source.py` from `jinsb/source/` | jinsb (the app) |
| `index.html`, `style.css`, `copy.js` | `scripts/make_repo_page.py` from `repo.json` | people opening the address in a browser |

jinsb is given `https://isaaczipperstein.com/jinsb/` and appends `repo.json` itself (`Sources.m:index_url`, read in source).
Package files and the icon are resolved against that `repo.json` URL (`Sources.m:214,242`, read in source), so they must stay next to it.
jinsb keys its cached copy and the saved source list by the exact address the user typed.

The old address `https://raw.githubusercontent.com/AplAddict/cyanide-tweaks/main/jinsb/repo.json` still serves the same feed (GitHub redirects it from the repo's old name, `cyanide-tweaks`, now `izip-repo`) while the GitHub repo is public and `main` keeps `jinsb/repo.json` and `jinsb/packages/`. Do not remove those from `main` until nobody uses it.

## Generating the page

```
python3 scripts/make_repo_page.py jinsb/repo.json <out folder>
```

- Lists every package in `repo.json`, sorted by title. Nothing is typed in by hand except the fixed wording.
- A package whose `name` ends in ` (Beta)` gets a "Beta" pill and a title without the suffix. A leading `Beta. ` in its description is dropped on the page (the pill says it). When any listed package is a beta the page shows "Beta: expect rough edges."
- Packages in section `Diagnostics`, or with `probe` in the id, are never listed (a note goes to stderr). They would still be in `repo.json`; the cleanup lane removes them from the feed.
- The Camera Pop GPL/PullOver credit and the Camera Control note appear only when `izip.camera-pop` is listed.
- `<meta description>`, Open Graph and Twitter tags are built from the listed names.
- `style.css` and `copy.js` are linked as `?v=<hash of content>`. Cloudflare sets a 4 hour browser cache on css/js/png regardless of the origin's `no-cache` (seen live), so without the hash a visitor could pair a new `index.html` with an old stylesheet.
- `copy.js` has `data-cfasync="false"` so Cloudflare Rocket Loader leaves it alone.
- No external requests: fonts are the site's own `/fonts/dm-sans-latin.woff2` and `/fonts/dm-mono-400-latin.woff2`. The site CSP allows `self` and cloudflareinsights only.
- Checked with headless Chromium at 390x900 and 1280x800 on a local copy: no horizontal overflow, all links/buttons at least 44px tall (measured), tab order jinsb, Copy, Source and docs, isaaczipperstein.com, transitions off under `prefers-reduced-motion: reduce`, the URL wraps instead of scrolling. Contrast (computed): text 17.7:1 on the page background, dimmed text 8.5:1 on the card surface, coral links 7.6:1, button label 8.2:1, Beta pill 5.8:1 (AA needs 4.5).

## Publishing

### Package download counts

The site displays successful origin package requests made by the `jinsb/` client, not unique devices, installations or active tweaks. It excludes web visitors, bots, curl, development-feed requests, errors, Cloudflare cache hits, and old GitHub raw source URLs. Counts are cumulative from the first local container log available at setup; older history is unavailable. A 0 means no matching request observed in that window. A missing or invalid `downloads.json` displays “Download count unavailable,” never a fabricated 0.

`scripts/count_package_downloads.py` reads Docker's `portfolio-static` JSON log incrementally, storing only cumulative per-package totals, a byte offset and first-observed time in `/var/lib/izip-repo/downloads-state.json`. It publishes `/srv/appdata/portfolio/repo/dist/jinsb/downloads.json` atomically. No IP, device ID, UA or raw request line is persisted by this script. Restrict state to root; `downloads.json` is public. Run as root every five minutes with `flock` (or an equivalent timer); on a Docker log rotation/recreation the new file is read from the beginning, retaining totals. If the job is stopped for longer than the rotated logs survive, some requests are lost; don't present totals as exhaustive.

`scripts/publish_site.sh` preserves the independently generated `downloads.json` in both output trees, and does not delete hand-authored site guides or media (only the generator-owned `packages/` directory is pruned). A full portfolio Vite build may replace `dist`; rerun the counter after any such build. Keep the public stats file out of `public/jinsb` and Git: it is a live observation, not source.


```
sudo scripts/publish_site.sh          # live
SITE=/tmp/scratch scripts/publish_site.sh   # test into a scratch folder (has public/ and dist/)
```

The script:

1. Fails up front if `public/jinsb` or `dist/jinsb` is not writable. `dist/` is root-owned on this host, so run it with `sudo`. Without it, a run as `isaaczipper` would update `public/jinsb` (writable) and then fail on `dist/jinsb` (not writable for `isaaczipper`, checked), leaving the two different.
2. Rebuilds the source, runs `scripts/check_all.sh` (`set -e`: a failure stops everything; nothing is published), builds the page into a temp folder and re-checks each package's sha256 against `repo.json`.
3. Per target (`public/jinsb`, then `dist/jinsb`): adds new package files; moves `repo.json`, page files and icon into place together (`rsync --delay-updates`); then deletes superseded packages. Mode 755 dirs, 644 files (`--chmod`), so the live folder is never briefly 700 (the old `rsync -a` copied the temp folder's 700 onto it until `chmod` ran).
4. Uses `--checksum` without `-t`: unchanged files are not rewritten, so re-running does nothing and ETags stay stable.

`public/jinsb` is the Vite input (a `npm run build` copies it into `dist/`); `dist/jinsb` is what nginx serves. As of this writing `public/jinsb` is untracked in the portfolio checkout's git (`?? public/jinsb/`), so commit it there or a `git clean` removes it.

## nginx (live, `/srv/appdata/portfolio/nginx.conf`, mounted read-only into `portfolio-static`)

```nginx
  # ── IZIP Repo: a jinsb source (repo.json, packages, icon) and its page ──
  location = /jinsb {
    return 301 https://$host/jinsb/;
  }

  location ^~ /jinsb/ {
    index index.html;
    try_files $uri $uri/ =404;
    add_header Cache-Control "no-cache" always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    add_header X-Frame-Options DENY always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
    add_header Content-Security-Policy "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://account.isaaczipperstein.com https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self' mailto:" always;
  }
```

`^~` keeps the site's regex rule for `.png/.css/...` (30 day cache) from applying. The headers are repeated because `add_header` in a location replaces the server-level ones.

Live results (curl, 2027-01-01):

- `/jinsb` returns 301 to `/jinsb/`; `/jinsb/` returns 200 `text/html`; `repo.json` and packages `application/json`; `.png` `image/png`; css/js correct types; `nosniff`, CSP, `X-Frame-Options` present; `/jinsb/nope` 404; `/jinsb/packages/` 403 (no listing); `/jinsb/.git/config` 404; `http://` 301 to https; gzip and br work; range requests work (206).
- `repo.json`, packages and `index.html`: origin `Cache-Control: no-cache`, Cloudflare `cf-cache-status: DYNAMIC` (not cached at the edge, no `max-age` sent). `icon.png`, `style.css`, `copy.js` come back with `cache-control: max-age=14400` and `REVALIDATED`/`MISS` (Cloudflare's 4 hour browser TTL). That is why the page links css/js with `?v=`. jinsb itself ignores caches (`NSURLRequestReloadIgnoringLocalCacheData`, `Sources.m:78`).
- The feed is not CORS-enabled; jinsb is a native app and does not need it.
- Cloudflare bot check (error 1010 "browser signature banned"): 403 for `Python-urllib/*` and `libwww-perl/*`. 200 for `jinsb/1 CFNetwork/1568.100.1 Darwin/24.0.0`, `jinsb/1 CFNetwork/3860.100.1 Darwin/25.0.0`, a Safari iPhone UA, `curl`, `python-requests`, `okhttp`, `Go-http-client`, an empty UA. jinsb uses a default `NSURLSession`, so its UA is the CFNetwork form. The origin does not block any of them (the 403 only happens through Cloudflare). Scripts that fetch the feed should not use urllib's default UA; set one, or use `curl`.
- Every package in the live `repo.json` hashes to the `sha256` it lists (3/3 when checked). The old raw.githubusercontent.com `repo.json` still returns 200 with the same 2030-byte feed.

### Proposed changes (not applied; the lead deploys)

None are required. Two optional ones:

1. Keep the JSON out of search results (the page stays indexable). Put the `map` above the `server {` line and the extra `add_header` inside `location ^~ /jinsb/`:

```nginx
map $uri $jinsb_robots {
  ~^/jinsb/(repo\.json|packages/) "noindex";
  default "";
}
# inside location ^~ /jinsb/ { ... }
    add_header X-Robots-Tag $jinsb_robots always;
```

An empty value means nginx sends no header. Validate with `docker exec portfolio-static nginx -t` after the file is changed, then `docker exec portfolio-static nginx -s reload`.

2. Nothing else in the block needs to change. The CSP still lists `'unsafe-inline'` for styles and `account.isaaczipperstein.com` for connect; the page uses neither, but the CSP matches the rest of the site and Cloudflare's injected analytics needs `static.cloudflareinsights.com`, so it is left as is.

## sitemap.xml and robots.txt

- `robots.txt`: `Allow: /`, `Disallow: /data/`, sitemap pointer. `/jinsb/` is allowed; no change needed.
- `sitemap.xml` (`repo/sitemap.xml` and `repo/dist/sitemap.xml`, identical, CRLF line endings) does not list `/jinsb/`, and no page on the site links to it, so search engines have no route to it.
- Proposal: add it. It is a finished public page with a canonical URL and it is the only way a search engine would find it. Add before `</urlset>`, in both files (keep CRLF):

```xml
  <url>
    <loc>https://isaaczipperstein.com/jinsb/</loc>
    <lastmod>2027-01-02</lastmod>
  </url>
```

  Do not list `repo.json` or packages. If Isaac wants the page unlisted (share by link only), leave the sitemap as is and add `<meta name="robots" content="noindex">` to the page.

## Rollback

nginx: backups are `/srv/appdata/portfolio/nginx.conf.bak-izip-repo-*` (the one before the `/jinsb/` block is `nginx.conf.bak-izip-repo-20270101T235256Z`, which differs from the live file by exactly the block above) and `nginx.conf.bak-ai-usage`.

```
cd /srv/appdata/portfolio
sudo cp -p nginx.conf nginx.conf.bak-$(date -u +%Y%m%dT%H%M%SZ)-pre-rollback
sudo cp -p nginx.conf.bak-izip-repo-20270101T235256Z nginx.conf
docker exec portfolio-static nginx -t && docker exec portfolio-static nginx -s reload
```

After this `/jinsb/` is a 404 on the site (the feed also still works at the raw.githubusercontent.com address, but anyone who added the isaaczipperstein.com address loses updates until it is back). Compose bind-mounts `./nginx.conf` as a single file; some editors replace the inode, so if the container does not see the change, `docker compose restart` (or `docker restart portfolio-static`) is needed instead of reload.

Page or feed: re-run `scripts/publish_site.sh` from the previous good commit (`git checkout <sha> -- .`, or check the commit out in a worktree) with `sudo`. Package files are versioned by name, so an earlier feed is just an earlier `repo.json` plus its packages.

## If the domain or path changes

Things that hold the address:

- `scripts/make_repo_page.py`: `URL` (shown address, canonical, og:url, og:image, twitter:image). The relative links (`icon.png`, css, js) need no change.
- `scripts/publish_site.sh`: the target folder name `public/jinsb` and `dist/jinsb` (follow the new path), and `SITE`.
- nginx: both `location` lines, the `return 301 https://$host/jinsb/`, and for a new domain the `server_name`/Cloudflare zone, DNS and TLS. If the new host is a different site/container, the CSP `connect-src` needs no change.
- `robots.txt` and `sitemap.xml` on the new host (`<loc>`); README, `docs/*.md` and the GitHub description where the address is written.
- The `repo.json` file needs no change (`icon` and `file` are relative), but `jinsb/source/source.json` must stay consistent.
- Users: jinsb stores the address as typed and caches by it. Everyone has to add the new address again; the old one does not update on its own.

Keep the old address alive. The cheap way is a prefix redirect at the old location that covers `repo.json`, packages and the icon (they are resolved relative to the *typed* address, so each of them has to answer there):

```nginx
location ^~ /jinsb/ { rewrite ^/jinsb/(.*)$ https://NEW-HOST/NEW-PATH/$1 permanent; }
```

jinsb's `NSURLSession` follows redirects; [unverified on device] that a redirected `repo.json` plus redirected package downloads install correctly. Test with a real jinsb before relying on it, or serve a full copy at the old path instead (safest).
