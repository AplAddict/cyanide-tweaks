# Intruder Alert for jinsb

Port of Intruder Alert to [jinsb](https://github.com/34306/jinsb) (checked against jinsb 2.6.0).
It polls `SBFMobileKeyBag.state.failedAttemptCount` once a second (every 0.4 s while the keypad dance
is on) and reacts to each new wrong passcode. Version 1.3.1 public beta. Source: `jinsb/source/tweaks/IntruderAlert/`. Published feed: `jinsb/repo.json` and
`jinsb/packages/`.

### 1.3.1 public beta changelog

Removed the wrong-passcode pop-up and its two settings after Isaac reported it did not appear on his phone. Previously stored pop-up preferences are ignored. Channel alerts and the other effects are unchanged. Isaac reports alarm, flashlight, dance, and the other effects working on his phone; this was not an independently witnessed supervised test. Channel delivery was not independently verified.

### 1.3.0 development changelog

The private development repository already contains a different 1.2.0 build, so the logging release advances to 1.3.0 rather than replacing those bytes.
Added the default-off **Verbose log** switch; repeated re-arms and per-poll/skip diagnostics are quiet by default.
Added bounded, redacted, deduplicated ordinary logs and uncapped error/state lines. Alert decisions and effects are unchanged;
this remains mock-tested, not phone-verified.

For device testing add `https://isaaczipperstein.com/jinsb-dev-ae6a8fb42186/repo.json` in jinsb's
Sources tab, open **Intruder Alert**, install, then open its settings.

## Settings

All rows are in the package's `prefs`. A channel is on when its URL is filled in. Every slider is
clamped to the range in the table, whatever value is stored. [mock-tested]

| Key | Kind | Default | What it does |
|---|---|---|---|
| `enabled` | switch | on | Master switch. Off disarms the poll and undoes every effect (see *Switching off*). |
| `template` | text | `{deviceName}: {failedAttemptCount} wrong passcode attempt(s) at {time}` | Message. Placeholders: `{deviceName}` `{device}` `{os}` `{time}` `{failedAttemptCount}` `{maxAttempts}` `{trigger}` `{version}`. Unknown placeholders stay as written. |
| `alertAfter` | slider 1-10 | 1 | Wrong-attempt number from which channels fire. |
| `resetAlert` | switch | on | Alert when the counter drops back to 0, only after an attempt number that was itself at or above `alertAfter`. |
| `cooldown` | slider 0-600 s | 30 | Rate limit for network channel alerts. See *Cooldown*. |
| `reactAfter` | slider 1-10 | 1 | Attempt number for haptic, flashlight and keypad dance. |
| `haptic` | switch | off | Three error pulses, 0.4 s apart. |
| `torch` / `torchSeconds` | switch / slider 1-10 | off / 3 | Flashlight blink, read back after every change. Timer failure attempts immediate shutdown; runtime loss can still leave it on. |
| `dance` / `danceSeconds` | switch / slider 1-6 | off / 2 | Core Animation shake on the keypad digits. Polls every 0.4 s while on. |
| `alarm` / `alarmAfter` / `alarmSeconds` | switch / slider 1-10 / slider 1-60 | off / 3 / 10 | Bounded-loop sound file plus timer stop after `alarmSeconds`; a file longer than the requested duration is refused, and loops are rounded down so native playback never exceeds it. If the stop callback is lost the audio category is not restored after natural end. Repeats on every wrong attempt from `alarmAfter` on. |
| `override` | switch | on | Switch the audio session to Playback so the ringer switch does not mute the alarm; the old category is put back when the alarm ends. |
| `alarmSound` | choice | System alarm | Select one of System alarm, Low power tone, or Text tone. The chosen file must exist on this phone; no silent fallback. |
| `testAlarm` | switch | off | Turn on to preview the selected alarm without a wrong attempt or any network alert. Turn off to stop; off/on replays. Selecting another sound while on previews the new selection. This switch does not auto-reset in the resident engine. [mock-tested; unverified on device] |
| `verbose` | switch | off | Verbose log. Off (default): one armed line per state change, real EVENT/channels/effect lines, and every newly detected error. On: also bounded re-apply diagnostics, skipped effect, cooldown skip, and count change. Ordinary diagnostics retain the 20-line per-category session cap and one-line-per-second tag limit in both modes. |
| `clipboard` | switch | off | Copies the message to the pasteboard (Universal Clipboard can carry it to your other devices). |
| `discord` | text | empty | Discord webhook URL. Hosts: `discord.com`, `discordapp.com`, `ptb.` and `canary.` variants, path `/api/[vN/]webhooks/`, https only. |
| `ntfy` | text | empty | Full ntfy topic URL (`https://ntfy.sh/<topic>`), https only. The message is cut to 1000 characters. |
| `webhook` | text | empty | Generic JSON webhook URL, https only. Body: `{"text": …, …event fields}`. |

Plain `http://` URLs, URLs without a host and URLs with spaces are refused and nothing is sent; the
log says `FAILED: needs an https URL`. The alert carries the device name, so it does not go out unencrypted.

Never paste a real webhook URL into a file in this repo. Enter it only in the app's settings.

### Cooldown

- It limits only what is sent: the three channels. Haptic, flashlight, keypad
  and alarm are not held back; they run on every wrong attempt from their own threshold.
- The attempt whose number equals `alertAfter` bypasses cooldown. The first observed count of at least
  `max(3, alertAfter)` also bypasses it once per observed streak, including when counts jump. Only a
  network task queued by a configured channel consumes the crossing; queueing does not prove delivery.
- The counter-reset alert ignores the cooldown, and the reset alert restarts it. A reset alert is sent only if an alert was queued during that streak.
- If two attempts arrive within one poll, they count as one event.
- If the phone clock is set backwards, the elapsed time counts as passed rather than blocking alerts until the clock catches up.
- On synchronous queue failure for a critical crossing, two additional attempts are made at 10-second
  intervals while the same count remains observed. There is no retry for asynchronous HTTP failures.

### Switching off

`enabled` off, or the tweak switched off in jinsb, runs one routine: poll stopped, torch off (read
back), alarm stopped and the audio category restored, keypad animations removed, queued haptic pulses dropped. [mock-tested]
A respring or jinsb ending also ends the tweak (jinsb's own Log tab says so).

### Network

- Every request is asynchronous (`NSURLSession`, request timeout 20 s), so the main thread is not blocked.
  The poll itself is three Objective-C messages per second.
- **No completion handler can be passed from a script**, so the log says `queued (delivery is not
  confirmed here)`. Only a message in the channel proves delivery.
- No retry for asynchronous failures (a critical 3+ crossing is retried only when the request could not be created or resumed, twice at 10 s). HTTP 4xx/5xx, 429 rate limits, DNS failures and the 20 s timeout are invisible to the tweak.
  A request made while the phone has no network is lost.
- Redirects are followed by `NSURLSession`.

## Secrets and the log

- Tweak log lines do not include the message template or raw exception text: only the event type/count, fixed diagnostic
  context and (for a thrown bridge exception) its safe error class. Full hostnames, URLs and configured URL parts are
  removed; arbitrary exception details are hidden because they can include short tokens. [mock-tested]
- This protects the tweak's own lines, not jinsb core lines or the stored preference dump.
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
jinsb version on the phone behaves as read above. If the next phone log shows `discord FAILED: …`, it records a failure;
raw bridge-exception details are hidden because they may contain credentials. The fixed failure prefix identifies the channel,
not necessarily the exact bridge step.

## Verification status

Labels: **[mock-tested]** a fake SpringBoard in `test/jinsb.test.js` (127 checks), which proves the logic
and the call sequence only; **[read in source]** read in jinsb 2.6.0's `resident.js`/`Prefs.m`;
**[unverified on device]** no independent phone log confirming that specific behavior. **[user-reported]** Isaac's observation, without a supervised run or log attached to this repository.

**User-reported phone behavior:** Isaac says the alarm, flash, dance and other effects work; the pop-up did not and was removed. This is not an independently witnessed test and no phone log of this package running is recorded in this repo. (The same keybag chain was confirmed on the Cyanide build, iPhone18,2, iOS 27.0.1.) The
1.1.0 code comments mention a device log that showed the keypad class `SBGlassPasscodeNumberPadButton` and
a failed location authorization attempt in SpringBoard; location has since been removed. That log is not in this repo.

| Area | Status |
|---|---|
| Install, arming, `failedAttemptCount` through `cls()` | [unverified on device] |
| Threshold, cooldown, reset alert, settings clamping, switch-off | [mock-tested] |
| Discord delivery (body as NSData from base64, card shape and limits) | [mock-tested] + [read in source]; [unverified on device]: the 1.1.2 repair has no confirming phone evidence |
| ntfy, generic webhook | same as Discord |
| Haptic, flashlight, keypad dance | [mock-tested]; [user-reported] for the effects, not independently witnessed |
| Alarm playback | [mock-tested]; [user-reported] for playback, not independently witnessed. The selected system sound file is checked for existence; selected-file availability across iOS builds is not established. Volume is the media volume. |
| Playing through the silent switch | [mock-tested] that the category is set to Playback and put back; [unverified on device]: whether SpringBoard's audio session obeys that, or whether the sound is heard with the switch muted, is not known. The session is not deactivated afterwards. |
| Alarm preview | [mock-tested] for call sequence; [unverified on device] preview audibility and selected file availability |
| Behaviour after respring / jinsb closed | [read in source]: the tweak ends with jinsb or SpringBoard |

One risk that mocks cannot show: an Objective-C exception raised by a message can be caught by
`try`/`catch` only where the script runs inside SpringBoard; where jinsb runs the script itself, it
ends SpringBoard (jinsb README). The torch is guarded (the camera is locked before `setTorchMode:`).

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

Off device, before any release: `scripts/check_all.sh`. It rebuilds the jinsb feed, runs the tests,
validators and site checks, and checks the `sha256`.

On device, with a private Discord channel. Use a **new** webhook, and do not share the jinsb log afterwards
(see *Secrets and the log*). Each step only after the previous one passes; one reaction per run.

1. Install. In the jinsb **Log** tab expect `[IntruderAlert] v1.3.1 armed; count 0 of 10`. No such line:
   stop, copy the `[JS izip.intruder-alert]` lines (they hold no URL).
2. First try **Alarm sound** and **Play selected alarm now** at moderate volume. Check that the correct tone plays, turn the preview off, and confirm it stops. This is a local preview only: it does not test Discord delivery.
3. Lock the phone, enter one wrong passcode: `EVENT failed-attempt count 1` and a red card. Enter the right
   passcode: `EVENT counter-reset` and a green card.
4. Switch the tweak off in jinsb and enter a wrong passcode: nothing may happen. Switch it on again.
5. Effects, one per run, each from the lock screen; write down what you felt, saw or heard:
   haptic; torch (light ends off); dance; alarm with the ringer switch on **and** with it muted, at medium volume.
6. Alarm or torch running: switch the tweak off. Both stop at once and the ringer switch works as before.
7. A 4000-character template: the card arrives cut with `…`.

Record each result in this file under a dated heading, with the log lines, before calling a feature verified.

## Log volume

Quiet by default (1.3.1). Identical consecutive ordinary lines fold into one `(last line repeated xN)` note, one line
per second per kind (EVENT, channels, each effect), 20 ordinary lines per kind per session, then a `suppressed further ... lines`
note and a `suppressed N ... lines` summary after 30 seconds of armed polling or when the tweak stops. State transitions bypass rate/category caps;
newly detected errors bypass dedupe, rate and category caps. Every complete `[IntruderAlert]` line is capped at 160 characters; user message templates and
exception details are excluded from tweak logs. A failed Verbose-setting read falls back to quiet logging and emits one warning per failure episode; a failed channel-preference read retains last-known redaction masks and reports its own warning. A below-threshold count change is logged even when no effect fires. jinsb starts a script once per injection, so each injection still prints
its own armed line; a tweak cannot keep state across injections. [mock-tested: the same scripted session with 100+ idle
polls, 45 settings re-applies and three wrong attempts logs 20 lines on 1.1.7, 12 lines on 1.3.1 with Verbose off; a
separate mock injects an error into that quiet session and still stays under 15 lines. No phone log comparison yet.]

## Reading the log

jinsb's **Log** tab shows every line; the same text is appended to `jinsb_log.txt` in the app's
Documents folder (rotated to `jinsb_log_old.txt`). Tweak lines start with `[IntruderAlert]`;
jinsb's own problems with the script start with `[JS izip.intruder-alert]`.

| Line | Meaning |
|---|---|
| `v1.3.1 armed; count N of M` | Poll running; N wrong attempts now, lockout at M. Logged again only when the count, version or armed state changed (Verbose reports unchanged re-applies as bounded diagnostics). |
| `detector unavailable …` / `poll cannot read the count …` | `SBFMobileKeyBag` could not be read; nothing will fire. |
| `EVENT <trigger> count N` | A wrong attempt (or reset) was handled; message-template text is not logged. Triggers: `failed-attempt`, `device-blocked`, `counter-reset`. |
| `channels: discord queued …` | Request handed to `NSURLSession`. Not delivery confirmation. |
| `channels skipped: cooldown (N s)` | Attempt past `alertAfter` inside the cooldown; effects still ran. |
| `suppressed by cooldown (count N)` / `no threshold reached (count N)` | No network alert, haptic, torch, dance, or alarm ran. |
| `discord FAILED: not a Discord webhook URL`, `ntfy FAILED: needs an https URL` | URL rejected; nothing sent. |
| `effect <name>: …` / `effect <name> FAILED: …` / `effect <name> skipped: waits for attempt N` | Result of a reaction; thrown bridge-exception details are hidden to avoid logging secrets. |
| `disabled in settings; nothing armed` | `enabled` is off. |
