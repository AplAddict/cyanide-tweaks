# Intruder Alert for jinsb

Port of Intruder Alert to [jinsb](https://github.com/34306/jinsb) (checked against jinsb 2.6.0).
It polls `SBFMobileKeyBag.state.failedAttemptCount` once a second and reacts to each new wrong
passcode. Source: `jinsb/source/tweaks/IntruderAlert/`. Published feed: `jinsb/repo.json` and
`jinsb/packages/`.

Add `https://raw.githubusercontent.com/AplAddict/cyanide-tweaks/main/jinsb/repo.json` in jinsb's
Sources tab, open **Intruder Alert**, install, then open its settings.

## Settings

All rows are in the package's `prefs`. A channel is on when its URL is filled in.

| Key | Kind | Default | What it does |
|---|---|---|---|
| `enabled` | switch | on | Master switch. Off disarms the poll and stops torch, alarm, location. |
| `test` | switch | off | Sends one test alert when the script loads (install or jinsb restart), not on later setting changes. Ignores thresholds. |
| `template` | text | `{deviceName}: {failedAttemptCount} wrong passcode attempt(s) at {time}` | Message. Placeholders: `{deviceName}` `{device}` `{os}` `{time}` `{failedAttemptCount}` `{maxAttempts}` `{trigger}` `{version}`. |
| `alertAfter` | slider 1-10 | 1 | Wrong-attempt number from which channels fire. |
| `resetAlert` | switch | on | Alert when the counter drops back to 0 (phone unlocked). |
| `cooldown` | slider 0-600 s | 30 | Minimum gap between alerts. The attempt that first reaches a threshold always passes. |
| `reactAfter` | slider 1-10 | 1 | Attempt number for haptic, flashlight and keypad dance. |
| `haptic` | switch | off | Three error pulses. |
| `torch` / `torchSeconds` | switch / slider 1-10 | off / 3 | Flashlight blink, read back after every change. |
| `dance` / `danceSeconds` | switch / slider 1-10 | off / 2 | Core Animation shake on the keypad digits. Polls every 0.4 s while on. |
| `alarm` / `alarmAfter` / `alarmSeconds` | switch / slider / slider | off / 3 / 10 | Looping sound file, then stops. |
| `override` | switch | on | Switch the audio session to Playback so the ringer switch does not mute the alarm. |
| `alarmFile` | text | empty | Sound path; empty uses the first existing system sound. |
| `location` | switch | off | Starts `CLLocationManager`, sends a follow-up alert if a fix arrives within 12 s. |
| `clipboard` | switch | off | Copies the message to the pasteboard. |
| `discord` | text | empty | Discord webhook URL. Accepted hosts: `https://discord.com/api/webhooks/…` and `https://discordapp.com/api/webhooks/…`. |
| `ntfy` | text | empty | Full ntfy topic URL (`https://ntfy.sh/<topic>`). |
| `webhook` | text | empty | Generic JSON webhook URL. Body: `{"text": …, …event fields}`. |

Never paste a real webhook URL into a file in this repo. Enter it only in the app's settings.

## Verification status

**Verified off device** (mock runtime, `test/jinsb.test.js`, 20 checks): polling and threshold logic,
cooldown, counter-reset alert, every effect's call sequence and failure reporting, the Discord
payload shape and limits, non-Discord URLs refused.

**Verified against jinsb's loader** (`scripts/validate_jinsb.py`, which mirrors `Sources.m`):
relative `file` URL resolves under `jinsb/`, `sha256` matches the package bytes, package id and
version agree with `repo.json`, `section` is set, no `only` restriction, every pref kind is one of
`switch slider text choice note`, slider ranges are valid, every pref the script reads is declared
and vice versa, the script passes `node --check`. The feed has no icon; jinsb shows none without
error.

**Not verified in this repo (no on-device record for jinsb)**:

- That the package installs and arms in jinsb: the `[IntruderAlert] v… armed; count N of M` log line.
- That `failedAttemptCount` moves through jinsb's `cls()` bridge. (The same keybag chain was
  confirmed on Cyanide Terminus, iPhone18,2, iOS 27.0.1.)
- **Discord delivery.** `post()` calls `dataTaskWithRequest:` with no completion block, so the log
  says `sent` meaning "request queued", never "delivered". Only a message appearing in the channel
  proves it.
- Haptic, torch, alarm (including the silent-switch override), keypad dance, location: these depend
  on SpringBoard selectors. Each reports its own result in the log, but none is recorded as working.
- The location read of the `coordinate` struct (`[lat, lon]` array in jinsb's bridge).
- Behaviour after a respring or jinsb being closed: the tweak dies with jinsb's process (jinsb's own
  Log tab says so).

## Discord card compatibility

The card built by `discordCard()` (jinsb) and `IA.format.discordCard()` (Cyanide) is sent through a
webhook. Discord answers HTTP 400 for the whole message if any limit is exceeded, so both versions
cut text to the limits before sending (`fitCard` in `tweak.js`, `IA.format.fitEmbed` in
`src/intruder_alert/20_format.js`).

| Field | Discord limit | Handling |
|---|---|---|
| `username` | 80 | clipped; fixed "Intruder Alert" |
| embed `title` | 256 | clipped |
| embed `description` | 4096 | clipped; also shrunk so the embed total stays ≤ 6000 |
| `fields` | 25 | at most 3-4 are produced; sliced to 25 |
| field `name` | 256 | clipped; empty becomes `-` (Discord rejects empty) |
| field `value` | 1024 | clipped; empty becomes `-` |
| footer `text` | 2048 | clipped |
| whole embed | 6000 | description absorbs the excess |
| `color` | integer 0-16777215 | fixed per event kind |
| `timestamp` | ISO 8601 | from `toISOString()`; dropped if unparseable |

Clipping ends with `…` and never splits a surrogate pair (emoji). Lengths count UTF-16 units, which
never undercounts what Discord counts. The body is pure ASCII (`\uXXXX` escapes).

Other webhook behaviour that matters:

- Embeds never ping: `@everyone` in the template does not notify anyone.
- A webhook pointed at a **forum channel** needs a `thread_name` or `thread_id`; without one Discord
  returns 400. Use a webhook URL ending in `?thread_id=<id>` or a normal text channel.
- Cyanide appends `wait=true` (or `&wait=true` after `?thread_id=…`) so Discord replies with the
  message and the log can confirm delivery. jinsb sends the URL as given and reads no reply.
- jinsb only accepts `discord.com` and `discordapp.com` hosts. `ptb.discord.com` and
  `canary.discord.com` webhook URLs are refused by jinsb (they work in the Cyanide build).
- Rate limit is about 5 requests per 2 s per webhook; alerts are spaced by the cooldown so this is
  not reached in normal use, and jinsb would not see a 429 anyway.

## Test protocol

Off device, before any release: `scripts/check_all.sh`. It rebuilds both feeds, runs both test files,
runs `validate_repo.py` and `validate_jinsb.py`, and checks the `sha256`.

On device (each step only after the previous one passes; reactions one at a time):

1. Install from the source. Open the jinsb **Log** tab; expect `[IntruderAlert] v1.1.0 armed; count 0 of 10`.
2. Enter a Discord webhook (private channel) and turn **Test alert** on. The test alert is sent only
   when the script loads, not when a setting changes, so close and reopen jinsb (or reinstall) to run it.
3. Expect `EVENT test …`, `channels: discord sent` **and a card in the channel**. Without the card,
   delivery is unproven. Turn the test switch off again.
4. Lock the phone, enter one wrong passcode. Expect `EVENT failed-attempt count 1`, and a red card.
5. Enter the correct passcode. Expect `EVENT counter-reset` and a green card.
6. Enable haptic only, repeat step 4. Then torch, alarm, dance, location, one per run. Each logs
   `effect <name>: <result>` or `effect <name> FAILED: …`; note what you physically felt or saw.
7. Try a 4000-character template once; the card should arrive cut with `…`, not fail.

Record each result in this file under a dated heading before calling a feature verified.

## Reading the log

jinsb's **Log** tab shows every line; the same text is appended to `jinsb_log.txt` in the app's
Documents folder (rotated to `jinsb_log_old.txt`). Tweak lines start with `[IntruderAlert]`;
jinsb's own problems with the script start with `[JS izip.intruder-alert]`.

| Line | Meaning |
|---|---|
| `v1.1.0 armed; count N of M` | Poll running; N wrong attempts now, lockout at M. |
| `detector unavailable: …` | `SBFMobileKeyBag` could not be read; nothing will fire. |
| `EVENT <trigger> count N: <text>` | An alert fired. Triggers: `failed-attempt`, `device-blocked`, `counter-reset`, `test`. |
| `suppressed by cooldown (count N)` | Attempt seen but inside the cooldown. |
| `channels: discord sent, …` | Requests queued. Not delivery confirmation. |
| `discord FAILED: not a Discord webhook URL` | Host or path rejected; nothing sent. |
| `effect <name>: …` / `effect <name> FAILED: …` | Result of a reaction; text says which step failed. |
| `location fix lat,lon …` / `location: no fix after 12s …` | Follow-up alert sent / gave up. |
| `disabled in settings; nothing armed` | `enabled` is off. |

The tweak never writes a webhook URL to the log; only the channel name and `sent`/`FAILED` appear.
