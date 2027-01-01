# IZIP Cyanide Tweaks

Custom tweak source for [Cyanide Terminus](https://github.com/kolbicz/Cyanide-terminus). This is not a fork of the app. Cyanide's Sources tab fetches this JSON and downloads the scripts.

Add this source on the phone:

`https://raw.githubusercontent.com/AplAddict/cyanide-tweaks/main/repotweaks.json`

The only package right now is **Source Ping**. It writes a log line on Apply and does not call SpringBoard. Use it to prove the source works before adding tweaks that change the Home Screen.

## Add a tweak

1. Put a script in `tweaks/`.
2. Add an entry to `repotweaks.json`. `id`, `name`, and an HTTPS `scriptURL` are required.
3. Run `python3 scripts/validate_repo.py`.
4. Push `main`. Refresh the source in Cyanide, then install the package.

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
