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
(`test/intruder_alert.test.js`, 19 checks): config validation, the cooldown,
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
- **On-device effects** (warning overlay, flash, haptic, icon dance). They use
  only main-thread calls and are time-capped, but no effect has been run on a
  phone yet. Try them one at a time.
- **HMAC signing.** CommonCrypto is C, not Objective-C, so it is unreachable.
  The signing hook is `IA.crypto.nativeHMAC`; until it exists, nothing is
  signed and the payload says so.

## Settings

The counter selectors default to the verified names. Change them only if a probe
shows different ones on another build.

Message template placeholders: `{deviceName}`, `{device}`, `{os}`, `{time}`,
`{failedAttemptCount}`, `{previousCount}`, `{maxAttempts}`, `{trigger}`.

Channels: Cyanide log, Universal Clipboard, Discord webhook, ntfy, generic
webhook (json, form or text body, optional header and signing secret), email
through an HTTPS relay, Pushover, Telegram bot, Slack webhook, Gotify.

Effects: full-screen warning, screen flash with haptic, icon dance, alert
haptic. Each stops itself; the longest any runs is 60 seconds.

## Layout

`src/intruder_alert/` holds one file per concern. `scripts/build_intruder_alert.py`
concatenates them, in order, into `tweaks/intruder_alert.js` with the
`// @param:` header taken from `params/`. Edit the source files, never the
generated script. `15_params_register.js` maps each setting to its config path;
add a line there when you add a param.

## Try it

1. Set **Log channel** on and **Send a test alert on Apply** on. Apply. The log
   should contain one `LOG { ... }` line and `detector ready`.
2. Turn the test switch off, Apply again, lock the phone and enter one wrong
   passcode. Expect `event #1 (failed-attempt, count 1)`.
3. Enable one effect, Apply, and test again before enabling another.
