---
name: home-bar-status-setup
description: Use when a user wants the Home Bar Status iPhone tweak (jinsb, IZIP Repo) to show live state or a 0-100 value from their own data. Builds and verifies the feed safely; the user does the phone steps.
---

# Set up Home Bar Status live data

Home Bar Status colors the iPhone Home Bar. With a live source it shows either a **State** (`idle`, `working`, `waiting`, `error`) or a **Value** (a 0-100 number, drawn as a 20-segment fill) that your computer serves as a tiny JSON feed over HTTPS. You build the feed; the user installs the tweak and types the URL in on their phone.

Setup guide for humans: https://isaaczipperstein.com/jinsb/home-bar-status.html
Bridge (one stdlib-only Python file): https://isaaczipperstein.com/jinsb/hbs_feed.py
Example config: https://isaaczipperstein.com/jinsb/hbs-config-example.json

## Ground rules

1. **Nothing connects to accounts for you.** There is no built-in Claude, Codex, ChatGPT, GitHub or other integration. Every feed is a command or file you write. Do not claim otherwise.
2. **Ask before you change the user's system.** Ask before installing a service (systemd, launchd, cron), opening a port, or running Tailscale. Everything else below (downloading the bridge into a folder, running `once`) is safe and local.
3. **No secrets in the feed or the URL.** The feed holds a state word and percentages, nothing else. Never put tokens, passwords, keys, account ids or private names in the feed body, the Feed URL, a query string or a value id. If the user's data source needs a credential, keep it in the command's environment on their computer and never print it.
4. **Keep it private.** The bridge has no login and binds 127.0.0.1 only. Use Tailscale Serve (tailnet-only) or an HTTPS proxy with its own access control. **Never enable Tailscale Funnel or any public exposure** for this feed.
5. **Do not fabricate data.** If a command cannot get a real number, it must fail (non-zero exit or no JSON) so the bar shows *unknown*; never print a made-up `0`, `100` or `working`.
6. **You cannot see the phone.** Never say it works until the user shows you the proof in the last step.

## Step 1: find out what to show

Ask the user two things, then stop guessing:

- What should the bar mean? Examples: a build or job running/failed, a download progress, battery, disk space, a queue length, how much of a quota is left, an AI assistant busy or idle.
- Where does that information come from on this computer? (a command, a script, a file a job writes, a status page they can query with a command).

Map it to the feed's two shapes:

| They want | Use | Source prints |
|---|---|---|
| A busy/idle/problem light | **State** | `{"state":"working"}` (one of `idle`, `working`, `waiting`, `error`) |
| A gauge, 0-100 | **Value** | `{"value":64}` |

The number is always a **percentage**: convert other units (`free_gb / total_gb * 100`). A state source must have `id` `status`. A value source `id` is the name of the value: lowercase letters, digits, underscore, 1-24 characters, for example `disk_free`. Up to 12 values per feed.

Default colors (changeable by the user on the phone): idle green, working orange-to-yellow moving gradient, waiting blue pulse, error red pulse; Value green at 50 and up, yellow at 20-49, red below 20. Those Value colors read as "more is better"; if the user's number is "more is worse" (CPU load), send `100 - load`, or tell them to swap the Value colors in the tweak.

## Step 2: get the bridge and prove it locally

```sh
mkdir -p ~/hbs-feed && cd ~/hbs-feed
curl -fsSLO https://isaaczipperstein.com/jinsb/hbs_feed.py
curl -fsSL https://isaaczipperstein.com/jinsb/hbs-config-example.json -o config.json
python3 hbs_feed.py once --config config.json      # prints the feed JSON
```

Read `hbs_feed.py` first if the user asks what it does: it runs only the commands listed in `config.json`, never through a shell, with a 10 second timeout, and serves `GET /status.json` on 127.0.0.1. The config is trusted input because it runs commands: write only commands the user has seen and approved.

Replace the demo sources in `config.json` with the user's. A `command` source is an argv list. These three were run and produce valid feeds:

```json
{
  "port": 8769,
  "refresh_seconds": 60,
  "sources": [
    {"type": "command", "id": "status", "command": ["python3", "job_state.py", "./my-check.sh"]},
    {"type": "command", "id": "disk_free", "command": ["python3", "-c",
      "import json,shutil; u=shutil.disk_usage('/'); print(json.dumps({'value': round(u.free/u.total*100)}))"]},
    {"type": "file", "id": "build", "path": "/home/me/build.json", "max_age": 600}
  ]
}
```

`job_state.py` (turns any command's exit code into a state, 0 = idle, otherwise error):

```python
import json, subprocess, sys
try:
    code = subprocess.run(sys.argv[1:], timeout=8, capture_output=True).returncode
except (OSError, subprocess.TimeoutExpired):
    code = 1
print(json.dumps({"state": "idle" if code == 0 else "error"}))
```

A `file` source reads JSON a job writes, for example `{"state":"working","observed_at":1800000000}` or `{"value":42,"observed_at":1800000000}`. **Always write a fresh Unix-second `observed_at`** in that file; the bridge ignores the file once it is older than `max_age` (default 900 s), but a file with no `observed_at` never goes stale and would keep showing an old state forever.

After every change run `python3 hbs_feed.py once --config config.json` and check:

- exit code 0 and valid JSON with `"state"` and/or `"values"`;
- every value is 0-100 and comes from real data (change the input and run `once` again; the output must change);
- a deliberately failing source produces no value (unknown), not zero.

## Step 3: run it

Foreground for a first test: `python3 hbs_feed.py run --config config.json` (serves `http://127.0.0.1:8769/status.json`, refreshes every `refresh_seconds`, minimum 15). Confirm with `curl -s http://127.0.0.1:8769/status.json`.

To keep it running after logout or reboot, **ask first**, then offer a user-level service (for example a systemd user unit `ExecStart=/usr/bin/python3 %h/hbs-feed/hbs_feed.py run --config %h/hbs-feed/config.json` with `Restart=on-failure`, or a launchd agent on macOS). Say what you are about to install and where.

## Step 4: private HTTPS for the phone

The phone needs `https://`; `127.0.0.1` on the phone is the phone itself.

- Tailscale (recommended): with Tailscale on the computer and the phone, run (after asking) `tailscale serve --bg --https=8452 http://127.0.0.1:8769`. The URL is `https://<this-machine>.<tailnet>.ts.net:8452/status.json`; read the real host from `tailscale status` or `tailscale serve status`. **Serve is tailnet-only; do not run `tailscale funnel`.**
- Otherwise use a reverse proxy with its own access control. Do not expose the bridge port directly; the bridge refuses non-loopback binds unless the config sets `allow_nonloopback`, which you should not set.

Give the user the final URL.

## Step 5: the phone (the user does this)

Hand the user these steps in plain words:

1. In jinsb, add the source `https://isaaczipperstein.com/jinsb/`, install **Home Bar Status** (0.5.0 or newer), switch it on, close jinsb in the app switcher, reopen it and tap Inject.
2. With Tailscale (or your private network) active on the phone, open the feed URL in Safari first. It must show JSON.
3. In the tweak: Source = **State (live feed)** or **Value (live feed)**; Feed URL = the URL; for Value set **Value id** to the id you chose (blank shows the lowest value).
4. Optional: **State and Value colors** accept a color name (Teal, Blue, Indigo, Purple, Pink, Red, Orange, Yellow, Green, Mint, Cyan, White, Black) or `#RRGGBB`.
5. Open jinsb's Log tab and send you the lines starting with `HBS`.

## Step 6: verify from the log, not from hope

| Log line | Meaning |
|---|---|
| `HBS feed host=... via=cache valid age=...s state=... values=...` | The phone read your feed and it validated. This is the proof. |
| `feed ... invalid: request sent, nothing in the URL cache yet` (once, right after setup) | Normal: the first request has not come back yet. |
| Same line repeating | Request not arriving or response not cached: re-check the URL in Safari, Tailscale on the phone, and that the bridge is running. |
| `invalid: expired` / `bad shape` / `not JSON` | The feed answered but failed validation; compare with `once` output. |
| Dim white bar (State) or striped bar (Value) | Unknown: missing, unreachable, expired or invalid data, or the Value id does not exist. It is not zero. |

Then ask the user to change the real input (start a job, drain a value) and confirm the bar changes within about a minute (the tweak refreshes every 60 seconds by default; the bridge every `refresh_seconds`). Only then report it working, and say what was and was not verified.

## Report back

State the source you built, the exact command it runs, where the bridge runs and whether it survives a reboot, the private URL (not any secret), and what the user still has to confirm on the phone. Do not paste tokens, passwords or keys anywhere.

## Limits to tell the user

- One feed URL at a time; State or Value, not both at once (the same feed can carry both and the user switches Source).
- Only the four states and 0-100 values can be shown; arbitrary text or numbers must be mapped first.
- Tested on one phone (iPhone18,2, iOS 27.0.1). Other devices and versions are untested.
- The feed host sees the phone's IP address and poll times.
