#!/usr/bin/env python3
# make_repo_page.py <repo.json> <out folder>     writes index.html, style.css and copy.js for the source's page
# The page lists what repo.json lists; nothing is typed in by hand. No scripts but the copy button, no external requests.
import html, json, sys
from pathlib import Path

URL = "https://isaaczipperstein.com/jinsb/"
repo = json.load(open(sys.argv[1], encoding="utf-8")); out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
e = html.escape
items = []
for p in sorted(repo["packages"], key=lambda p: p["name"].lower()):
    items.append(f'<li><div class="tile" aria-hidden="true">{e(p["name"][:1])}</div><div><h2>{e(p["name"])} <span class="v">{e(p["version"])}</span></h2><p>{e(p.get("description", ""))}</p></div></li>')
page = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0c0d10">
<title>IZIP Repo · Tweaks for jinsb</title>
<meta name="description" content="Tweaks for jinsb by Isaac Zipperstein: Intruder Alert and Camera Pop.">
<meta property="og:title" content="IZIP Repo · Tweaks for jinsb">
<meta property="og:image" content="{URL}icon.png">
<meta name="twitter:card" content="summary">
<link rel="icon" href="icon.png">
<link rel="apple-touch-icon" href="icon.png">
<link rel="canonical" href="{URL}">
<link rel="stylesheet" href="style.css">
</head>
<body>
<main>
  <header><img src="icon.png" alt="" width="84" height="84"><div><h1>IZIP Repo</h1><p class="sub">Tweaks for <a href="https://github.com/34306/jinsb">jinsb</a></p></div></header>
  <p>In jinsb, open Sources, tap + and add:</p>
  <div class="add"><code id="url">{URL}</code><button id="copy" type="button" hidden>Copy</button></div>
  <ul>
    {chr(10).join(items)}
  </ul>
  <p class="note">After an update, close jinsb in the app switcher, open it and tap Inject. Camera Pop needs an iPhone with Camera Control.</p>
  <footer>
    <a href="https://github.com/AplAddict/cyanide-tweaks">Source and docs</a> · <a href="https://isaaczipperstein.com/">isaaczipperstein.com</a>
    <p>Camera Pop is GPL-3.0 and adapted from PullOver Pro by Jond_ie, which is based on PullOver by c1d3r (Will Smillie).</p>
  </footer>
</main>
<script src="copy.js" defer></script>
</body>
</html>
"""
css = """@font-face{font-family:"DM Sans";font-style:normal;font-weight:400 700;font-display:swap;src:url(/fonts/dm-sans-latin.woff2) format("woff2")}
@font-face{font-family:"DM Mono";font-style:normal;font-weight:400;font-display:swap;src:url(/fonts/dm-mono-400-latin.woff2) format("woff2")}
:root{color-scheme:dark;--bg:#0c0d10;--surface:#16171c;--line:#ffffff24;--text:#f6f4f0;--dim:#f6f4f0b3;--accent:#ff866d}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;color:var(--text);font:400 16px/1.55 "DM Sans",system-ui,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:640px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) 20px 56px}
header{display:flex;gap:16px;align-items:center;margin:8px 0 28px}
header img{border-radius:19px;flex:none;box-shadow:0 0 0 1px var(--line)}
h1{margin:0;font-size:2rem;line-height:1.1;letter-spacing:-.02em}
.sub{margin:4px 0 0;color:var(--dim)}
a{color:var(--accent);text-underline-offset:3px}
a:focus-visible,button:focus-visible{outline:2px solid #9cd8ff;outline-offset:3px}
.add{display:flex;gap:10px;align-items:center;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:10px 10px 10px 14px;margin:8px 0 26px}
.add code{flex:1;min-width:0;overflow-x:auto;white-space:nowrap;font:400 .9rem "DM Mono",ui-monospace,monospace;user-select:all}
.add button{flex:none;min-height:44px;min-width:76px;border:0;border-radius:10px;background:var(--accent);color:#0c0d10;font:600 .95rem "DM Sans",system-ui,sans-serif;cursor:pointer}
ul{list-style:none;margin:0;padding:0;display:grid;gap:12px}
li{display:flex;gap:14px;background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:16px}
.tile{flex:none;width:48px;height:48px;border-radius:12px;background:#ffffff12;display:grid;place-items:center;font-weight:700;font-size:1.3rem;color:var(--accent)}
h2{margin:0;font-size:1.05rem}
.v{color:var(--dim);font:400 .8rem "DM Mono",ui-monospace,monospace;margin-left:6px}
li p{margin:4px 0 0;color:var(--dim);font-size:.95rem}
.note{color:var(--dim);margin:26px 0 0;font-size:.95rem}
footer{margin-top:34px;padding-top:18px;border-top:1px solid var(--line);color:var(--dim);font-size:.88rem}
footer p{margin:8px 0 0}
@media (prefers-reduced-motion:no-preference){.add button{transition:transform .15s}.add button:active{transform:scale(.96)}}
"""
js = """(function () {
  var b = document.getElementById("copy"), u = document.getElementById("url");
  if (!b || !u || !navigator.clipboard) return;
  b.hidden = false;
  b.addEventListener("click", function () {
    navigator.clipboard.writeText(u.textContent).then(function () { b.textContent = "Copied"; setTimeout(function () { b.textContent = "Copy"; }, 1600); });
  });
})();
"""
(out / "index.html").write_text(page, encoding="utf-8"); (out / "style.css").write_text(css, encoding="utf-8"); (out / "copy.js").write_text(js, encoding="utf-8")
print("page written:", out)
