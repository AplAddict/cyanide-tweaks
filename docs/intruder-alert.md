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

36 rows in one flat list. Cyanide's `@param` format has no section headers, so the
emoji prefix is the grouping, in this order: 🔧 General, 🚨 Reaction, 📋 Clipboard,
🌐 network channels, 🧪 Advanced. Labels are short because Cyanide truncates long
ones (sliders at about 10 characters); the build rejects longer labels.

- **Channels turn on by themselves.** Fill in a channel's URL, topic or token and
  it is active; leave it blank and it is off. A half-filled channel is reported
  in the log instead of being ignored. The Cyanide log channel is always on.
- **Reactions** are the only on-device effects: haptic buzz (up to 10 pulses),
  flashlight blink (1-10 s) and a loud alarm (1-60 s).
- **Thresholds.** Three sliders choose the wrong-attempt number that triggers
  each part: *Alert at* (log and network channels), *React at* (haptic, flashlight)
  and *Alarm at* (the alarm, default 3). The attempt that reaches a reaction or
  alarm threshold always gets through the alert cooldown. Reactions never fire
  on a correct unlock, and the test alert ignores thresholds.
- **Loud alarm.** Plays a sound file through AVAudioPlayer with a playback audio
  session, looped and stopped after the chosen seconds. It uses *Alarm file path*
  if set, otherwise the first of three system sounds that exists. `r_msg2` cannot
  pass a float, so it cannot set the volume; *Alarm max vol* instead steps the
  hardware volume; the option was removed. The alarm leaves SpringBoard audio
  session and system volume unchanged. It may not play through the silent switch.
  None of this has run on a phone yet.
- **Sliders** have explicit ranges and are rounded to whole numbers. `number`
  params are not used: Cyanide renders them as a 0-1 slider.
- **Advanced** holds the check interval, the alert cooldown, and the two selector
  names. Their defaults are the ones confirmed on iPhone18,2 / 27.0.1.

Message template placeholders: `{deviceName}`, `{device}`, `{os}`, `{time}`,
`{failedAttemptCount}`, `{previousCount}`, `{maxAttempts}`, `{trigger}`.

Network channels: Discord, ntfy, Pushover, Telegram, Slack, Gotify, email through
an HTTPS relay, and a generic webhook (json, form or text body, optional
`Name: value` header). None can send on Cyanide 2.0.12 (see above).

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
