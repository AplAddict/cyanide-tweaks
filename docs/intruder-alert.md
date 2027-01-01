# IZIP Intruder Alert

Watches SpringBoard's failed-passcode counter and, on each new wrong attempt,
notifies you and optionally reacts on the phone. Built for Cyanide Terminus on
iOS 27. The counter it reads was confirmed on an iPhone 17 Pro Max
(iPhone18,2) running iOS 27.0.1 (24A446): `failedAttemptCount` went 0 → 1 → 2
on wrong passcodes and back to 0 on the right one, including while Cyanide was
backgrounded.

## What is verified and what is not

Verified on device:

- `[[SBFMobileKeyBag sharedInstance] state]` returns an object with
  `failedAttemptCount`, `backOffTime` and `permanentlyBlocked`.
- `maxUnlockAttempts` on that keybag reads 10.
- A `setInterval` watcher keeps running while Cyanide is backgrounded, until the
  next respring or reboot.

Verified off device, against a mock of the Cyanide JS runtime
(`test/intruder_alert.test.js`): config validation, the cooldown,
counter-reset and lockout alerts, every channel's input checks, JSON and query
encoding, and that secrets are never written to the log.

Not verified on device, and why:

- **Any channel that sends over the network.** Cyanide 2.0.12's script API is
  `r_msg2` / `r_msg2_main`, which cannot pass blocks, and
  `dataTaskWithRequest:completionHandler:` needs one. Those channels validate
  and build their requests, then report that delivery is unavailable instead of
  pretending to send. A Cyanide build that exposes a block-capable call can fill
  in `IA.http.blockCall` and they start working without other changes.
- **Location.** `CLLocationManager.location` returns a cached fix, but reading
  the coordinate struct through `r_msg2` is unconfirmed. Included off by
  default; the log says exactly what failed.
- **On-device reactions** (haptic buzz, flashlight blink). Run on a phone in
  0.2.3, the old overlay, flash and icon-dance effects returned success and drew
  nothing: they needed a view frame, and `r_msg2` cannot pass a `CGRect` or a
  `CGFloat`. They were removed. The two that remain use only object pointers,
  integers and BOOLs, check each selector before calling it, and return failure
  when a step fails. Neither has been confirmed to work on a phone yet.
- **HMAC signing.** CommonCrypto is C, not Objective-C, so it is unreachable.
  The signing hook is `IA.crypto.nativeHMAC`; until it exists, nothing is
  signed and the payload says so.

## Settings

19 rows in one flat list. Cyanide's `@param` format has no section headers, so the
emoji prefix is the grouping: 🔧 General, 🚨 Reaction, 📋 Clipboard, 🌐 Network.
Labels are short because Cyanide truncates long ones; the build rejects longer labels.

- **Channels turn on by themselves.** Fill in a URL or topic and the channel is
  active; leave it blank and it is off. Channels: Discord webhook, ntfy, and a
  generic JSON webhook. The Cyanide log is always on.
- **Reactions:** haptic buzz (up to 10 pulses), flashlight blink (1-10 s) and a
  loud alarm (1-60 s). Three sliders choose the wrong-attempt number for each
  part: *Alert at* (log and network), *React at* (haptic, flashlight) and *Alarm
  at* (alarm, default 3). The attempt that reaches a threshold always gets through
  the cooldown. Reactions never fire on a correct unlock; the test alert ignores
  thresholds.
- **Loud alarm.** AVAudioPlayer loops a sound file, then stops. It uses *Alarm file
  path* if set, otherwise the first of three system sounds that exists.
  *Override silent* (on by default) switches SpringBoard's shared audio session to
  the Playback category, which the ringer switch does not mute, and puts the old
  category back when the alarm ends. The log says whether the category really
  changed. Device volume is never changed (`r_msg2` cannot pass a float), so a
  low media volume still makes a quiet alarm.
- **Removed in 0.5.0:** Pushover, Telegram, Slack, Gotify, email relay, ntfy
  server/token, webhook body/header, include location (it always returned null),
  lockout toggle (always on), poll interval, and the two selector names. Their
  defaults are unchanged: poll 1000 ms and the confirmed `SBFMobileKeyBag` chain.

Message template placeholders: `{deviceName}`, `{device}`, `{os}`, `{time}`,
`{failedAttemptCount}`, `{previousCount}`, `{maxAttempts}`, `{trigger}`.

## Layout

`src/intruder_alert/` holds one file per concern. `scripts/build_intruder_alert.py`
concatenates them, in order, into `tweaks/intruder_alert.js` with the
`// @param:` header taken from `params/`. Edit the source files, never the
generated script. `params/settings.params` is the ordered settings list and `params/paths.txt`
maps each one to its config path; the build fails if the two disagree, if a
label is in the wrong group, or if a slider has no range.

## Try it

1. Turn **Send a test alert on Apply** on. Apply. The log
   should contain one `LOG { ... }` line and `detector ready`.
2. Turn the test switch off, Apply again, lock the phone and enter one wrong
   passcode. Expect `event #1 (failed-attempt, count 1)`.
3. Enable one reaction, Apply, and test again before enabling another.


## Network channels (0.4.2)

Cyanide 2.0.12 cannot pass blocks, so NSURLSession handlers are out. Network
channels now use `NSURLConnection sendSynchronousRequest:returningResponse:error:`,
which needs no block. Until 0.4.1 every network channel logged `ok` while sending
nothing; a channel now reports `ok` only when the server sent a body back, and
Discord additionally must answer with a message object (`?wait=true`).

Limits: the API is deprecated (the log says so if it is missing), the HTTP status
code is not readable, and the request timeout cannot be set, so an unreachable
host can stall the alert for up to the system default of 60 s. It has not been
run on a phone yet.

## Flashlight (0.4.3)

The flashlight was switched off in 0.4.1 on a code review, not because it failed on
a phone. It is back with the review's fixes: every on/off is read back from
`torchMode` and a mismatch is reported as a failure, a newer run or disarming cancels
older blink callbacks so they cannot relight it, the final off is retried, and the log
says so if the light cannot be confirmed off.

## Device findings (0.5.0 log)

- Discord delivery works: the webhook posted and replied with a message object
  (`{"type":0,"content":...}`). 0.5.0 wrongly marked it FAIL because it expected
  `{"id"` first; 0.5.1 accepts the real reply.
- Flashlight: `torchMode` read back as on. Haptic and alarm returned ok.
- Override silent: the log said `no AVAudioSession`; 0.5.1 reads the session on the
  main thread and names exactly which step is missing.

## Discord card (0.5.2)

The Discord channel posts an embed instead of plain text: a colored card (red wrong
attempt, amber lockout, green unlock, blue test) with the message as its description,
fields for device, wrong attempts ("2 of 10") and a Discord-rendered time plus relative
time, a map link when a location exists, and a footer with version and trigger. The
payload is written as pure ASCII (`\uXXXX` escapes) so emoji survive the runtime's text
handling. The exact payload was also posted to a real webhook and Discord accepted it.

### Discord limits

Every text in the card is cut to Discord's embed limits before sending (title 256, description 4096,
field name 256, field value 1024, footer 2048, username 80, 25 fields, 6000 in total), because one
breach makes Discord reject the whole message. Empty field names/values become `-`, and a timestamp
that does not parse is dropped. Thread webhooks (`?thread_id=…`) get `&wait=true` so the reply can
still be checked. The table is in `docs/jinsb-intruder-alert.md`.
