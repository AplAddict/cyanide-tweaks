#!/usr/bin/env python3
# make_repo_page.py <repo.json> <out folder>     writes index.html, style.css and copy.js for the source's page
# The page lists what repo.json lists; nothing is typed in by hand (the Home Bar Status guide link appears when that tweak is listed). No scripts but the copy button, no external requests
# (the site CSP allows only self and cloudflareinsights).
#
# Beta convention: a package whose name ends in " (Beta)" gets a "Beta" pill and a title without the suffix.
# data-cfasync=false keeps Cloudflare Rocket Loader from rewriting the one script tag.
# Diagnostic packages (section "Diagnostics" or an id containing "probe") are never listed on the page.
import hashlib, html, json, re, sys
from pathlib import Path

URL = "https://isaaczipperstein.com/jinsb/"
BETA = " (Beta)"
e = html.escape


def is_diagnostic(p):
    return p.get("section", "").lower() == "diagnostics" or "probe" in p["id"].lower()


def title_of(name):
    return name[: -len(BETA)].rstrip() if name.endswith(BETA) else name


def summary(p):
    # The pill already says Beta, so the "Beta. " the description starts with is not repeated.
    return re.sub(r"^Beta\.\s+", "", p.get("description", ""))


def join_names(names):
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def tile(p):
    name, version = title_of(p["name"]), p["version"]
    pill = ' <span class="pill">Beta</span>' if p["name"].endswith(BETA) else ""
    return (
        f'<li><div class="tile" aria-hidden="true">{e(name[:1])}</div>'
        f'<div><h2>{e(name)}{pill} <span class="v">{e(version)}</span></h2>'
        f'<p class="downloads" data-package-id="{e(p["id"], quote=True)}">Download count unavailable</p>'
        f'{f"<p>{e(summary(p))}</p>" if summary(p) else ""}</div></li>'
    )


def build(repo):
    pkgs = []
    for p in sorted(repo["packages"], key=lambda p: title_of(p["name"]).lower()):
        if is_diagnostic(p):
            print(f"page: not listing diagnostic package {p['id']}", file=sys.stderr)
        else:
            pkgs.append(p)
    return pkgs


CSS = """@font-face{font-family:"DM Sans";font-style:normal;font-weight:400 700;font-display:swap;src:url(/fonts/dm-sans-latin.woff2) format("woff2")}
@font-face{font-family:"DM Mono";font-style:normal;font-weight:400;font-display:swap;src:url(/fonts/dm-mono-400-latin.woff2) format("woff2")}
:root{color-scheme:dark;--bg:#0c0d10;--surface:#16171c;--line:#ffffff24;--text:#f6f4f0;--dim:#f6f4f0bf;--accent:#ff866d;--focus:#9cd8ff}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;color:var(--text);font:400 16px/1.55 "DM Sans",system-ui,sans-serif;-webkit-text-size-adjust:100%;overflow-wrap:break-word}
main{max-width:640px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) 56px max(20px,env(safe-area-inset-left))}
header{display:flex;gap:16px;align-items:center;margin:8px 0 24px}
header img{border-radius:19px;flex:none;box-shadow:0 0 0 1px var(--line)}
h1{margin:0;font-size:2rem;line-height:1.1;letter-spacing:-.02em}
.sub{margin:4px 0 0;color:var(--dim)}
a{color:var(--accent);text-underline-offset:3px}
.sub a,.links a{display:inline-flex;align-items:center;min-height:44px;min-width:44px;padding:0 6px;margin:0 -6px}
a:focus-visible,button:focus-visible{outline:2px solid var(--focus);outline-offset:3px;border-radius:4px}
.status{margin:0 0 20px;padding:10px 14px;border-left:3px solid var(--accent);background:var(--surface);border-radius:0 10px 10px 0}
.add{display:flex;flex-wrap:wrap;gap:10px;align-items:center;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:12px 12px 12px 14px;margin:8px 0 26px}
.add code{flex:1 1 220px;min-width:0;font:400 .9rem/1.45 "DM Mono",ui-monospace,monospace;overflow-wrap:anywhere;word-break:break-all;user-select:all}
.add button{flex:none;min-height:44px;min-width:88px;padding:0 16px;border:0;border-radius:10px;background:var(--accent);color:#0c0d10;font:600 .95rem "DM Sans",system-ui,sans-serif;cursor:pointer}
@media (max-width:480px){.add button{flex:1 1 100%}}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
ul{list-style:none;margin:0;padding:0;display:grid;gap:12px}
li{display:flex;gap:14px;background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:16px}
li>div:last-child{min-width:0;flex:1}
.tile{flex:none;width:48px;height:48px;border-radius:12px;background:#ffffff12;display:grid;place-items:center;font-weight:700;font-size:1.3rem;color:var(--accent)}
h2{margin:0;font-size:1.05rem;display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
.pill{font:600 .72rem/1 "DM Sans",system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--accent);background:#ff866d29;border:1px solid #ff866d66;border-radius:999px;padding:4px 8px}
.v{color:var(--dim);font:400 .8rem "DM Mono",ui-monospace,monospace;font-variant-numeric:tabular-nums;margin-left:auto;white-space:nowrap}
li p{margin:4px 0 0;color:var(--dim);font-size:.95rem}
.downloads{font:400 .8rem/1.5 "DM Mono",ui-monospace,monospace;color:var(--accent)}
.note{color:var(--dim);margin:26px 0 0;font-size:.95rem}
footer{margin-top:28px;padding-top:12px;border-top:1px solid var(--line);color:var(--dim);font-size:.88rem}
.links{display:flex;flex-wrap:wrap;gap:0 18px}
footer p{margin:8px 0 0}
@media (prefers-reduced-motion:no-preference){.add button{transition:transform .15s}.add button:active{transform:scale(.96)}}
"""

JS = """(function () {
  var b = document.getElementById("copy"), u = document.getElementById("url"), s = document.getElementById("copy-status");
  if (!b || !u || !navigator.clipboard) return;
  b.hidden = false;
  b.addEventListener("click", function () {
    navigator.clipboard.writeText(u.textContent).then(function () {
      b.textContent = "Copied"; s.textContent = "Address copied";
      setTimeout(function () { b.textContent = "Copy"; s.textContent = ""; }, 1600);
    }, function () {
      var r = document.createRange(); r.selectNodeContents(u);
      var sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      s.textContent = "Copy failed. The address is selected.";
    });
  });
})();
(function () {
  var rows = document.querySelectorAll("[data-package-id]");
  if (!rows.length || !window.fetch) return;
  fetch("downloads.json", { cache: "no-store" }).then(function (r) {
    if (!r.ok) throw Error("counts unavailable");
    return r.json();
  }).then(function (data) {
    if (data.metric !== "jinsb-package-requests" || !data.since || !data.counts) return;
    var since = data.since.slice(0, 10);
    var note = document.getElementById("download-note");
    if (note) { note.textContent = "Package downloads since " + since + ". Requests, not unique devices or installs."; note.hidden = false; }
    rows.forEach(function (row) {
      var n = data.counts[row.getAttribute("data-package-id")];
      if (!Number.isSafeInteger(n) || n < 0) return;
      row.textContent = n.toLocaleString() + " download" + (n === 1 ? "" : "s");
    });
  }).catch(function () { /* fail closed: no made-up number */ });
})();
"""


def render(pkgs, css_v, js_v):
    names = [title_of(p["name"]) for p in pkgs]
    desc = "Tweaks for jinsb by Isaac Zipperstein" + (": " + join_names(names) + "." if names else ".")
    has = lambda pid: any(p["id"] == pid for p in pkgs)
    any_beta = any(p["name"].endswith(BETA) for p in pkgs)
    status = '\n  <p class="status"><strong>Beta:</strong> expect rough edges.</p>' if any_beta else ""
    note = "After an update, close jinsb in the app switcher, open it and tap Inject."
    if has("izip.camera-pop"):
        note += " Camera Pop needs an iPhone with Camera Control."
    credit = (
        "\n    <p>Camera Pop is GPL-3.0 and adapted from PullOver Pro by Jond_ie, which is based on PullOver by c1d3r (Will Smillie).</p>"
        if has("izip.camera-pop")
        else ""
    )
    guide = (
        '  <p class="note">Home Bar Status needs a feed you host. <a href="home-bar-status.html">Read the setup guide</a>; it includes a skill for an AI agent.</p>\n'
        if has("izip.homebar-status")
        else ""
    )
    items = "\n    ".join(tile(p) for p in pkgs)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0c0d10">
<meta name="color-scheme" content="dark">
<title>IZIP Repo · Tweaks for jinsb</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{URL}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Isaac Zipperstein">
<meta property="og:title" content="IZIP Repo · Tweaks for jinsb">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{URL}">
<meta property="og:image" content="{URL}icon.png">
<meta property="og:image:width" content="256">
<meta property="og:image:height" content="256">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="IZIP Repo · Tweaks for jinsb">
<meta name="twitter:description" content="{e(desc)}">
<meta name="twitter:image" content="{URL}icon.png">
<link rel="icon" type="image/png" sizes="256x256" href="icon.png">
<link rel="apple-touch-icon" sizes="256x256" href="icon.png">
<link rel="stylesheet" href="style.css?v={css_v}">
</head>
<body>
<main>
  <header><img src="icon.png" alt="" width="84" height="84"><div><h1>IZIP Repo</h1><p class="sub">Tweaks for <a href="https://github.com/34306/jinsb">jinsb</a></p></div></header>{status}
  <p>In jinsb, open Sources, tap + and add:</p>
  <div class="add"><code id="url">{URL}</code><button id="copy" type="button" hidden>Copy</button><span id="copy-status" class="sr" role="status"></span></div>
  <ul role="list" aria-label="Tweaks">
    {items}
  </ul>
  <p class="note" id="download-note" hidden></p>
  <p class="note">{e(note)}</p>
{guide}  <footer>
    <div class="links"><a href="https://github.com/AplAddict/izip-repo">Source and docs</a><a href="https://isaaczipperstein.com/">isaaczipperstein.com</a><a href="https://x.com/AplAddict">@AplAddict on X</a></div>{credit}
  </footer>
</main>
<script src="copy.js?v={js_v}" data-cfasync="false" defer></script>
</body>
</html>
"""


def main():
    repo = json.load(open(sys.argv[1], encoding="utf-8"))
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    # ?v=<hash> keeps a cached style.css/copy.js (Cloudflare's browser TTL is 4 h) from pairing with a newer index.html.
    v = lambda s: hashlib.sha256(s.encode()).hexdigest()[:8]
    (out / "index.html").write_text(render(build(repo), v(CSS), v(JS)), encoding="utf-8")
    (out / "style.css").write_text(CSS, encoding="utf-8")
    (out / "copy.js").write_text(JS, encoding="utf-8")
    print("page written:", out)


main()
