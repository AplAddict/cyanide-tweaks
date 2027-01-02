# IZIP tweaks

JavaScript tweaks for SpringBoard on iOS 27, published as a [jinsb](https://github.com/34306/jinsb) source: Intruder Alert, Camera Pop and Home Bar Status.

| Source | For | Address |
|---|---|---|
| IZIP Repo | [jinsb](https://github.com/34306/jinsb) | `https://isaaczipperstein.com/jinsb/` |

Add the address in the app's Sources tab, then install the tweak. The old address `https://raw.githubusercontent.com/AplAddict/cyanide-tweaks/main/jinsb/repo.json` still works.

## Tweaks

Intruder Alert and Camera Pop are **betas** (their names end in "(Beta)"). Camera Pop is experimental. Each is tested against a mock of SpringBoard; what the phone has and has not confirmed is listed in the doc for each tweak.

- **Intruder Alert 1.3.1 (Beta)**: alerts you (Discord, ntfy, generic webhook, alarm, flashlight, haptic, dancing keypad) when someone enters a wrong passcode. The nonworking pop-up and location option have been removed. It reads `failedAttemptCount` from `SBFMobileKeyBag`. Webhook URLs are typed into the app, never into this repo. Docs: `docs/jinsb-intruder-alert.md`.
- **Camera Pop 0.6.5**: double click Camera Control, or hold at the screen edge and pull inward, to pop out your recent apps; open one as a PullOver-style overlay. Needs an iPhone with Camera Control. Docs: `docs/camera-pop.md`.

- **Home Bar Status 0.6.1**: colors the Home Bar with manual styles or a State / 0-100 Value read from an HTTPS feed you host (not tied to any AI service), with customizable colors. Quiet-by-default logs and a default-off Verbose log switch; this build is mock-tested, not phone-verified. Setup guide: <https://isaaczipperstein.com/jinsb/home-bar-status.html>. Docs: `docs/homebar-status.md`.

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
node test/jinsb.test.js
node test/camerapop.test.js
scripts/check_all.sh                                         # builds the feed, runs all tests and validators
```

- jinsb tweaks live in `jinsb/source/tweaks/<Name>/{package.json,tweak.js}`. Bump `version` in `package.json` and `VERSION` in `tweak.js` together; jinsb offers an update only when the number rises.
- Beta convention: `name` ends in ` (Beta)`, `description` starts with `Beta. `, `author` is `IZIP (AplAddict)`. `scripts/validate_jinsb.py` checks it.
- Do not edit `jinsb/repo.json` or `jinsb/packages/` by hand; they are build output.
- `scripts/publish_site.sh` builds, runs `check_all.sh`, writes the page with `scripts/make_repo_page.py` and copies the source to isaaczipperstein.com/jinsb/. It writes to the site checkout (`SITE`, default `/srv/appdata/portfolio/repo`), so it only works on the host that serves the site.
