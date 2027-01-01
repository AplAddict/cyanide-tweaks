# IZIP Cyanide Tweaks

Custom tweak source for [Cyanide Terminus](https://github.com/kolbicz/Cyanide-terminus). This is not a fork of the app. Cyanide's Sources tab fetches this JSON and downloads the scripts.

Add this source on the phone:

`https://raw.githubusercontent.com/AplAddict/cyanide-tweaks/main/repotweaks.json`

Package:

- **Intruder Alert** watches that counter and notifies you. See `docs/intruder-alert.md` for what is verified on device and what is not.

## Add a tweak

1. Put a script in `tweaks/`.
2. Add an entry to `repotweaks.json`. `id`, `name`, and an HTTPS `scriptURL` are required.
3. Run `python3 scripts/validate_repo.py`.
4. For Intruder Alert, edit `src/intruder_alert/` and run `python3 scripts/build_intruder_alert.py`. Do not edit `tweaks/intruder_alert.js` directly.
5. Run `node test/intruder_alert.test.js`.
6. Push `main`. Refresh the source in Cyanide, then install the package.

Settings rows come from comment lines in the script:

```js
// @param: switch | enabled | Enabled | true
// @param: slider | amount | Amount | 12.0 | 0.0-30.0
// @param: text | label | Label | hello
// @param: color | tint | Tint | #ffffff
// @param: number | count | Count | 4
```

Pipe fields are type, variable name, label, default. Cyanide injects the variable before the script runs. Types it accepts: `switch`, `slider`, `number`, `text`, `color`.

Scripts can call `log`, `setTimeout`, `setInterval`, `r_class`, `r_sel`, `r_responds`, `r_msg2`, `r_msg2_main`, and `r_nsstr`. `dz_zero_system_file_page` is not available on iOS 27.

Only add a SpringBoard tweak after its selectors are taken from a script that already runs on Cyanide Terminus, or after an on-device check. A bad `r_msg2` call can respring the phone. Tweaks last for the current boot.

Upstream: https://github.com/kolbicz/Cyanide-terminus

## jinsb source

Intruder Alert is also ported to [jinsb](https://github.com/34306/jinsb). Add this address in jinsb's Sources tab:

`https://isaaczipperstein.com/jinsb/`

Settings, Discord card limits, what is verified and what is not, the on-device test protocol and how to read the log are in `docs/jinsb-intruder-alert.md`. The jinsb build has only been tested against a mock runtime and jinsb's loader rules so far; on-device results are not recorded yet. Webhook URLs are entered in the app only, never in this repo.

Edit `jinsb/source/tweaks/IntruderAlert/`, then run `python3 scripts/make_jinsb_source.py jinsb/source -o jinsb` (the script is from jinsb) and `scripts/check_all.sh`. `scripts/publish_site.sh` does both and puts the source and its page on isaaczipperstein.com/jinsb/ (the page is written by `scripts/make_repo_page.py`). The old address `https://raw.githubusercontent.com/AplAddict/cyanide-tweaks/main/jinsb/repo.json` keeps working. `check_all.sh` builds both feeds, runs `test/intruder_alert.test.js` and `test/jinsb.test.js`, runs `scripts/validate_repo.py` and `scripts/validate_jinsb.py` (which mirrors jinsb's `Sources.m` loader), and checks the feed's sha256. Bump `version` in `package.json` and `VERSION` in `tweak.js` together: jinsb only offers an update when the version number rises.

The same source has **Camera Pop** (`izip.camera-pop`): double click Camera Control to pop out your recent apps, click to move the highlight, hold a click to open the highlighted app as a PullOver-style overlay, double click again to close. Adapted from PullOver Pro by Jond_ie and PullOver by c1d3r (GPL-3.0, so `jinsb/source/tweaks/CameraPop/` is GPL-3.0); credits, install steps and what is and is not confirmed: `docs/camera-pop.md`. Test: `node test/camerapop.test.js`. **Camera Control Probe** (`izip.camera-control-probe`) only logs Camera Control events; see `jinsb/PROBE-NOTES.md`.
