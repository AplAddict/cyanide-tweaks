# Intruder Alert for jinsb

Port of Intruder Alert to [jinsb](https://github.com/34306/jinsb) (checked against jinsb 2.6.0).
It polls `SBFMobileKeyBag.state.failedAttemptCount` once a second (every 0.4 s while the keypad dance
is on) and reacts to each new wrong passcode. Version 1.1.3. Source: `jinsb/source/tweaks/IntruderAlert/`. Published feed: `jinsb/repo.json` and
`jinsb/packages/`.

Add `https://isaaczipperstein.com/jinsb/` in jinsb's
Sources tab, open **Intruder Alert**, install, then open its settings.

## Settings

All rows are in the package's `prefs`. A channel is on when its URL is filled in. Every slider is
clamped to the range in the table, whatever value is stored. [mock-tested]

| Key | Kind | Default | What it does |
|---|---|---|---|
| `enabled` | switch | on | Master switch. Off disarms the poll and undoes every effect (see *Switching off*). |
| `test` | switch | off | Sends one test alert when the script loads (install or jinsb restart), not on later setting changes. Ignores thresholds. |
| `template` | text | `{deviceName}: {failedAttemptCount} wrong passcode attempt(s) at {time}` | Message. Placeholders: `{deviceName}` `{device}` `{os}` `{time}` `{failedAttemptCount}` `{maxAttempts}` `{trigger}` `{version}`. Unknown placeholders stay as written. |
| `alertAfter` | slider 1-10 | 1 | Wrong-attempt number from which channels fire. |
| `resetAlert` | switch | on | Alert when the counter drops back to 0, only after an attempt number that was itself at or above `alertAfter`. |
| `cooldown` | slider 0-600 s | 30 | Rate limit for what is **sent** (channels and location). See *Cooldown*. |
| `reactAfter` | slider 1-10 | 1 | Attempt number for haptic, flashlight and keypad dance. |
| `haptic` | switch | off | Three error pulses, 0.4 s apart. |
| `torch` / `torchSeconds` | switch / slider 1-10 | off / 3 | Flashlight blink, read back after every change; always ends with a read-back that it is off. |
| `dance` / `danceSeconds` | switch / slider 1-6 | off / 2 | Core Animation shake on the keypad digits. Polls every 0.4 s while on. |
| `alarm` / `alarmAfter` / `alarmSeconds` | switch / slider 1-10 / slider 1-60 | off / 3 / 10 | Looping sound file, stops after `alarmSeconds`. Repeats on every wrong attempt from `alarmAfter` on. |
| `override` | switch | on | Switch the audio session to Playback so the ringer switch does not mute the alarm; the old category is put back when the alarm ends. |
| `alarmFile` | text | empty | Sound path; empty uses the first existing of three system sounds. |
| `location` | switch | off | Experimental. Asks CoreLocation for a fix; sends a second message if a fresh fix arrives within 12 s. |
| `clipboard` | switch | off | Copies the message to the pasteboard (Universal Clipboard can carry it to your other devices). |
| `discord` | text | empty | Discord webhook URL. Hosts: `discord.com`, `discordapp.com`, `ptb.` and `canary.` variants, path `/api/[vN/]webhooks/`, https only. |
| `ntfy` | text | empty | Full ntfy topic URL (`https://ntfy.sh/<topic>`), https only. The message is cut to 1000 characters. |
| `webhook` | text | empty | Generic JSON webhook URL, https only. Body: `{"text": …, …event fields}`. |

Plain `http://` URLs, URLs without a host and URLs with spaces are refused and nothing is sent; the
log says `FAILED: needs an https URL`. The alert carries the device name and, with `location` on, the
coordinates, so it does not go out unencrypted.

Never paste a real webhook URL into a file in this repo. Enter it only in the app's settings.

### Cooldown

- It limits only what is sent: the three channels and the location message. Haptic, flashlight, keypad
  and alarm are not held back; they run on every wrong attempt from their own threshold.
- The attempt whose number equals `alertAfter` is always sent (the first alert after a reset of the
  counter is never swallowed). Later attempts are sent only if `cooldown` seconds have passed since the last sent alert.
- The counter-reset alert and the test alert ignore the cooldown, and the reset alert restarts it.
- If two attempts arrive within one poll, they count as one event.
- If the phone clock is set backwards, the elapsed time counts as passed rather than blocking alerts until the clock catches up.
- There is no retry and no queue. An alert that was suppressed is not sent later.

### Switching off

`enabled` off, or the tweak switched off in jinsb, runs one routine: poll stopped, torch off (read
back), alarm stopped and the audio category restored, keypad animations removed, location updates
stopped, the pending location message cancelled, queued haptic pulses dropped. [mock-tested]
A respring or jinsb ending also ends the tweak (jinsb's own Log tab says so).

### Network

- Every request is asynchronous (`NSURLSession`, request timeout 20 s), so the main thread is not blocked.
  The poll itself is three Objective-C messages per second.
- **No completion handler can be passed from a script**, so the log says `queued (delivery is not
  confirmed here)`. Only a message in the channel proves delivery.
- One attempt, no retry. HTTP 4xx/5xx, 429 rate limits, DNS failures and the 20 s timeout are invisible to the tweak.
  A request made while the phone has no network is lost.
- Redirects are followed by `NSURLSession`.

## Secrets and the log

- This tweak never writes a configured URL to the log: every URL in a log line is replaced by `<url>`,
  and the parts of the three configured URLs (token, topic, query values) are removed from any line,
  including exception texts that quote them without the scheme. [mock-tested, `test/jinsb.test.js` 18]
- **The leak is in jinsb itself.** jinsb 2.6.0 logs every stored setting when the app starts:
  `[PREFS] pref.izip.intruder-alert.discord=<the URL>, …` (`jinsb/Prefs.m:187-189`, a comment there says
  "not the addresses of the sources", but tweak settings are included). The line goes to the **Log**
  tab and to `jinsb_log.txt` in the app's Documents folder. [read in source of jinsb 2.6.0; the
  line itself was not seen on a phone in this audit]
- A tweak cannot stop that: the URL has to be stored as a setting for the tweak to read it, and `setPref`
  does not exist in the resident engine (`resident.js`, `functionsFor`).
- What to do: do not share jinsb's log or `jinsb_log.txt`. If one was shared, create a new webhook
  and delete the old one in Discord. A one-line fix for jinsb (print `<address hidden>` for values that contain `://`) has
  to come from the jinsb author (34306/jinsb); until it is in the app, the tweak's settings page warns about it.

## The error `stringWithString_(body).dataUsingEncoding_ is not a function`

Versions before 1.1.1 built the request body with `cls("NSString").stringWithString_(body).dataUsingEncoding_(4)`.
In jinsb's bridge an `NSString` result is copied into a plain JavaScript string
(`resident.js`: `NSString`, `NSNumber`, `NSArray`, `NSDictionary`, `NSDate` are in the copied list), so
no message can be chained onto it. 1.1.1/1.1.2 build the body as `NSData.alloc().initWithBase64EncodedString_options_(base64, 0)`,
where the base64 text is made in JavaScript.

What the fix rests on (read in jinsb 2.6.0's `resident.js`, **not seen working on a phone**):

1. `NSData` is not in the copied list, so the result of `initWith…` stays a handle that `setHTTPBody_` accepts.
2. `alloc()` returns a handle that `init…` can be called on (`resident.js`, `sendTo`).
3. A JavaScript string passed for an `NSString` argument and `0` for an `NSUInteger` argument are converted.
4. `dataTaskWithRequest_` returns a task handle and `resume()` works on it.

The mock tests (`test/jinsb.test.js`, `1 …`) enforce that the body reaches the request as `NSData` from
base64 and that no message is chained onto a string; they cannot tell whether the bridge of the
jinsb version on the phone behaves as read above. If the next phone log shows `discord FAILED: …`, that text says which step failed.

## Verification status

Labels: **[mock-tested]** a fake SpringBoard in `test/jinsb.test.js` (73 checks), which proves the logic
and the call sequence only; **[read in source]** read in jinsb 2.6.0's `resident.js`/`Prefs.m`;
**[unverified on device]** nothing in a phone log.

**Phone-confirmed for the jinsb port:** nothing. No phone log of this package running is recorded in
this repo. (The same keybag chain was confirmed on the Cyanide build, iPhone18,2, iOS 27.0.1.) The
1.1.0 code comments mention a device log that showed the keypad class `SBGlassPasscodeNumberPadButton` and
location authorization 0 in SpringBoard; that log is not in this repo.

| Area | Status |
|---|---|
| Install, arming, `failedAttemptCount` through `cls()` | [unverified on device] |
| Threshold, cooldown, reset alert, settings clamping, switch-off | [mock-tested] |
| Discord delivery (body as NSData from base64, card shape and limits) | [mock-tested] + [read in source]; [unverified on device]: the 1.1.2 repair has no confirming phone evidence |
| ntfy, generic webhook | same as Discord |
| Haptic, flashlight, keypad dance | [mock-tested]; [unverified on device] |
| Alarm playback | [mock-tested]; [unverified on device]. The system sound files are tried in order (`alarm.caf`, `low_power.caf`, `sms-received1.caf`); whether one exists on iOS 27 is not known. Volume is the media volume. |
| Playing through the silent switch | [mock-tested] that the category is set to Playback and put back; [unverified on device]: whether SpringBoard's audio session obeys that, or whether the sound is heard with the switch muted, is not known. The session is not deactivated afterwards. |
| Location | [mock-tested] for the logic (status steps, fix age, one lookup at a time); [unverified on device]. SpringBoard's own manager reported authorization 0 in the earlier log, and `requestWhenInUseAuthorization` and the manager for `com.apple.Maps` are guesses that were never seen to work. |
| Behaviour after respring / jinsb closed | [read in source]: the tweak ends with jinsb or SpringBoard |

One risk that mocks cannot show: an Objective-C exception raised by a message can be caught by
`try`/`catch` only where the script runs inside SpringBoard; where jinsb runs the script itself, it
ends SpringBoard (jinsb README). The torch is guarded (the camera is locked before `setTorchMode:`);
the private location calls are not known to be exception-free, which is one more reason `location` is off by default.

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
- The tweak accepts `discord.com`, `discordapp.com` and their `ptb.` / `canary.` hosts (https only).
- Rate limit is about 5 requests per 2 s per webhook; alerts are spaced by the cooldown so this is
  not reached in normal use, and jinsb would not see a 429 anyway.

## Test protocol

Off device, before any release: `scripts/check_all.sh`. It rebuilds both feeds, runs both test files,
runs `validate_repo.py` and `validate_jinsb.py`, and checks the `sha256`.

On device, with a private Discord channel. Use a **new** webhook, and do not share the jinsb log afterwards
(see *Secrets and the log*). Each step only after the previous one passes; one reaction per run.

1. Install. In the jinsb **Log** tab expect `[IntruderAlert] v1.1.3 armed; count 0 of 10`. No such line:
   stop, copy the `[JS izip.intruder-alert]` lines (they hold no URL).
2. Enter the webhook, turn **Test alert** on, close and reopen jinsb. Expect `EVENT test …` and
   `channels: discord queued (delivery is not confirmed here)`, **and a card in the channel**. No card: delivery is not working,
   whatever the log says. Turn the test switch off.
3. Lock the phone, enter one wrong passcode: `EVENT failed-attempt count 1` and a red card. Enter the right
   passcode: `EVENT counter-reset` and a green card.
4. Switch the tweak off in jinsb and enter a wrong passcode: nothing may happen. Switch it on again.
5. Effects, one per run, each from the lock screen; write down what you felt, saw or heard:
   haptic; torch (light ends off); dance; alarm with the ringer switch on **and** with it muted, at
   medium volume; location with Maps allowed to use location.
6. Alarm or torch running: switch the tweak off. Both stop at once and the ringer switch works as before.
7. A 4000-character template: the card arrives cut with `…`.

Record each result in this file under a dated heading, with the log lines, before calling a feature verified.

## Reading the log

jinsb's **Log** tab shows every line; the same text is appended to `jinsb_log.txt` in the app's
Documents folder (rotated to `jinsb_log_old.txt`). Tweak lines start with `[IntruderAlert]`;
jinsb's own problems with the script start with `[JS izip.intruder-alert]`.

| Line | Meaning |
|---|---|
| `v1.1.3 armed; count N of M` | Poll running; N wrong attempts now, lockout at M. |
| `detector unavailable …` / `poll cannot read the count …` | `SBFMobileKeyBag` could not be read; nothing will fire. |
| `EVENT <trigger> count N: <text>` | A wrong attempt (or reset, or test) was handled. It is logged even when only the local effects run. Triggers: `failed-attempt`, `device-blocked`, `counter-reset`, `test`. |
| `channels: discord queued …` | Request handed to `NSURLSession`. Not delivery confirmation. |
| `channels skipped: cooldown (N s)` | Attempt past `alertAfter` inside the cooldown; effects still ran. |
| `suppressed by cooldown (count N)` / `no threshold reached (count N)` | Nothing at all ran for this attempt. |
| `discord FAILED: not a Discord webhook URL`, `ntfy FAILED: needs an https URL` | URL rejected; nothing sent. |
| `effect <name>: …` / `effect <name> FAILED: …` / `effect <name> skipped: waits for attempt N` | Result of a reaction; the text says which step failed. |
| `location fix lat,lon …` / `location: no fix after 12s …` | Follow-up sent (coordinates in the log are rounded to 2 decimals; the channels get the exact ones) / gave up. |
| `disabled in settings; nothing armed` | `enabled` is off. |
