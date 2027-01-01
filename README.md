# IZIP tweaks

JavaScript tweaks for SpringBoard on iOS 27, published as two sources. jinsb has Intruder Alert and Camera Pop; Cyanide Terminus has Intruder Alert only.

| Source | For | Address |
|---|---|---|
| IZIP Repo | [jinsb](https://github.com/34306/jinsb) | `https://isaaczipperstein.com/jinsb/` |
| IZIP Cyanide Tweaks | [Cyanide Terminus](https://github.com/kolbicz/Cyanide-terminus) | `https://raw.githubusercontent.com/AplAddict/cyanide-tweaks/main/repotweaks.json` |

Add the address in the app's Sources tab, then install the tweak. The old jinsb address `https://raw.githubusercontent.com/AplAddict/cyanide-tweaks/main/jinsb/repo.json` still works.

## Tweaks

Both jinsb tweaks are **betas**. Their names end in "(Beta)". Each is tested against a mock of SpringBoard; what the phone has and has not confirmed is listed in the doc for each tweak.

- **Intruder Alert**: alerts you (Discord, ntfy, generic webhook, alarm, flashlight, haptic, dancing keypad, location) when someone enters a wrong passcode. It reads `failedAttemptCount` from `SBFMobileKeyBag`. Webhook URLs are typed into the app, never into this repo. Docs: `docs/jinsb-intruder-alert.md` (jinsb), `docs/intruder-alert.md` (Cyanide).
- **Camera Pop**: double click Camera Control, or hold at the screen edge and pull inward, to pop out your recent apps; open one as a PullOver-style overlay. Needs an iPhone with Camera Control. Docs: `docs/camera-pop.md`.

Target: iPhone18,2, iOS 27.0.1. Nothing here is tested on other devices or versions.

## License

- Everything is MIT (`LICENSE`) except `jinsb/source/tweaks/CameraPop/`, which is GPL-3.0 (`jinsb/source/tweaks/CameraPop/LICENSE`) because it is adapted from GPL-3.0 code.
- The built package for Camera Pop under `jinsb/packages/` contains that GPL-3.0 script.

## Credits

Only for code used here:

- **PullOver Pro 1.1.2** by Jond_ie ([Jond-ie/jinsb-repo](https://github.com/Jond-ie/jinsb-repo)), the port of **PullOver** by c1d3r (Will Smillie): Camera Pop adapts its app hosting, overlay window, app lookup and close rules. Details in `docs/camera-pop.md`.
- **jinsb** by 34306 ([34306/jinsb](https://github.com/34306/jinsb)): `scripts/make_jinsb_source.py` is its `tools/make_source.py`, renamed.

## Build, test, publish

Needs `python3` and `node`.

```sh
python3 scripts/make_jinsb_source.py jinsb/source -o jinsb   # jinsb source -> jinsb/repo.json, jinsb/packages/
python3 scripts/build_intruder_alert.py                      # src/intruder_alert/ -> tweaks/intruder_alert.js
node test/intruder_alert.test.js
node test/jinsb.test.js
node test/camerapop.test.js
scripts/check_all.sh                                         # builds both feeds, runs all tests and validators
```

- jinsb tweaks live in `jinsb/source/tweaks/<Name>/{package.json,tweak.js}`. Bump `version` in `package.json` and `VERSION` in `tweak.js` together; jinsb offers an update only when the number rises.
- Beta convention: `name` ends in ` (Beta)`, `description` starts with `Beta. `, `author` is `IZIP (AplAddict)`. `scripts/validate_jinsb.py` checks it.
- Do not edit `tweaks/intruder_alert.js` or `jinsb/repo.json` and `jinsb/packages/` by hand; they are build output.
- `scripts/publish_site.sh` builds, runs `check_all.sh`, writes the page with `scripts/make_repo_page.py` and copies the source to isaaczipperstein.com/jinsb/. It writes to the site checkout (`SITE`, default `/srv/appdata/portfolio/repo`), so it only works on the host that serves the site.
- Cyanide source: add an entry to `repotweaks.json` (`id`, `name`, HTTPS `scriptURL`), run `python3 scripts/validate_repo.py`, push `main`, refresh the source in Cyanide.
