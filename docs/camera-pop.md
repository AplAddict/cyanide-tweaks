# Camera Pop (Beta) 0.6.5 (jinsb tweak `izip.camera-pop`)

Control a PullOver-style second app with **Camera Control**. Nothing is on screen until you call it.

## Controls

With Camera Control:

1. **Double click**: your recent apps (or favorites) pop out at the right edge. The app in front is left out.
2. **Single click** with the menu out: the highlight moves one app on and wraps around.
3. **Tap an icon**, or **hold a click** (0.7 s by default) to open the highlighted app. It opens over the app you are in and leaves 50 pt of that app visible.
4. **Double click again** (second click within 0.3 s of the first): the menu closes and nothing opens. Clicking through the apps more slowly only moves the highlight. A setting can make this double click open the app that was highlighted before the pair.
5. **One click alone** with no menu out opens the Camera app (`com.apple.camera`), after a short wait (0.45 s) for a possible second click. With an app open over another, one click closes it.

With a finger (off by default, setting "Hold at the screen edge"): hold one finger still on the edge of the screen (0.35 s), then pull inward about 36 pt. The same menu comes out on that side, at the height of your finger. Keep the finger down and slide it over the icons: the one under it grows, its name follows, and you feel a tick. Let go and tap an icon; letting go over one opens nothing. With the menu out you can also put a finger down on the list again and slide along it (since 0.6.3): the icon under the finger grows and its name follows, whether the menu came from Camera Control or the edge. Letting go still opens nothing; tap. This needs "Tap an icon in the menu to open it" on. The edge is the outer 48 pt of the screen, from 5 % to 95 % of its height. Holding without pulling does nothing.

The menu closes by itself after 20 s without a click, on a tap on the dimmed area, when the front app changes, and on lock, Control Center, Cover Sheet and turning the phone sideways. An open app closes when you go Home or to the App Switcher (setting), when its app is opened for real, and when it quits.

**This replaces what iOS does with a click.** A click this tweak takes does not reach iOS, and a lone click always opens the Camera app: it does not follow a different Camera Control destination, activation or long-press choice you made in Settings, and a third-party camera app is not exempted (only Apple's Camera is). Turn the tweak off to restore native behavior. "One click alone: Nothing" suppresses Camera Pop's single-click launch but still consumes the click.

Camera Control is left to iOS while Camera is in front, the phone is locked or sideways, or a call is coming in. The edge hold is off in the same cases. No verified call-state hook was found; a once-a-second check withdraws the menu, overlay and Home Screen edge strips during a call even with no touch. This is mock-tested, not verified on a phone.

### How the edge hold watches

- **In an app:** a recognizer in iOS's system gesture layer (`_UISystemGestureManager`). It is configured not to cancel or delay an app's touch and acts only after a hold with little movement at a chosen edge; native gesture arbitration has not been tested. If the layer is not there, the tweak logs one line and the edge hold works on the Home Screen only.
- **On the Home Screen:** a thin invisible strip of our own along each chosen edge. It takes the touches that land on it: a tap or swipe starting in the outer 48 pt does not reach the page or the icons under it. It is removed in apps, when locked, sideways, in a call, and while the menu is out (except under the finger that brought the menu out).
- The finger's position is read on each touch event of a hold; movements under 3 pt are ignored.

## Settings

| Setting | Default | Range or values |
|---|---|---|
| Apps shown | Recent apps | Recent apps, Favorites |
| Number of apps | 5 | 2 to 7 |
| Favorites | Messages, Safari | names as on the Home Screen, or bundle identifiers, separated by commas |
| Double click time to open the menu | 0.45 s | 0.25 to 0.8 |
| Double click time to close the menu | 0.3 s | 0.15 to 0.8 |
| Hold time to open the highlighted app | 0.7 s | 0.4 to 2 |
| Double click with the menu open | Close the menu | Close the menu, Open the highlighted app |
| A quick press | Open Camera | Open Camera, Nothing |
| Tap an icon in the menu to open it | on | |
| Hold at the screen edge | Off | Off, Right, Left, Both |
| Edge hold time | 0.35 s | 0.2 to 1 |
| Haptics (a tick when the highlight moves) | on | |
| Close when going home or to the App Switcher | on | |

A value outside its range, or one that is missing or not a number, is brought into the range or falls back to the default.

## Install

In jinsb: Sources, add the public feed `https://isaaczipperstein.com/jinsb/repo.json`, install **Camera Pop (Beta) 0.6.5**. This remains experimental; no supervised phone confirmation of this release. After an update, close jinsb in the app switcher, open it and tap Inject. Turn off other tweaks that use Camera Control. Camera Pop only reacts to iOS's own Camera Control recognizer (`SBCaptureHardwareButtonFullPressRecognizer`) and to its own; the recognizers of another tweak that uses the same hook (PullOver's handle, for one) go on to that hook untouched. How the two behave together on a phone is not tested.

Needs an iPhone with Camera Control and a jinsb that supports your iOS (developed on an iPhone18,2, iOS 27.0.1).
Camera Pop requires jinsb's resident SpringBoard script engine. If jinsb falls back to its non-resident engine, the tweak logs that it cannot run and creates no windows or recognizers. If a native resource fails to release, it retries a bounded number of times; the tweak leaves Camera Control with iOS until a later switch-on successfully releases that resource.

The tweak logs one line at start (`[CameraPop] ready <version>`) and its errors. Consecutive identical errors are summarized as `(xN)` duplicate occurrences when the message changes, when the tweak switches off, or after 30 s. Opt-in verbose detail is limited to one emitted line per second per tag and 20 emitted lines per tag per script session, followed by one suppression note (`N+` is the count so far); distinct errors are not capped. Each rendered line, including its prefix, is cut at 160 characters. The logger does not deliberately dump native objects. (Builds before 0.4.0 wrote one line for every recognizer state and dumped the recognizer; those lines in old phone logs are not from this build.) With the setting **Verbose log** on (off by default) it also samples holds that start at a chosen edge and elsewhere, with the position and the bundle identifier of the app in front, and the names of favorites that matched no app. With it off, explicit detail messages do not log app names or typed names; exception messages are still printed and may contain sensitive text. Re-injection creates a new script instance and repeats the single startup line.

## What is confirmed, what is not

Confirmed on the phone (iPhone18,2, iOS 27.0.1, as reported):

- an app opens as the overlay, and a double click is seen as two presses (0.2.0);
- a double click opens the list, clicks move the highlight, and a held click opens the app (versions before 0.6);
- hold and pull at the edge in apps brings the menu out (0.6.0).

Not confirmed on the phone:

- **Sliding over the icons (0.6.1).** Reading the code showed that the system hold was switched off as the menu came out. UIKit cancels a recognizer that is switched off in the middle of a gesture, so the slide could not have worked. 0.6.2 and later keep the hold on until the finger is up. Only the mock shows this.
- **Sliding again on the open list after the first finger was lifted (since 0.6.3).** An earlier build only followed the finger that brought the menu out; 0.6.3 added a drag recognizer on the list. Mock only;
- tapping an icon, and the haptic tick;
- handling our gesture recognizers through a safe native `isEqual:` fallback (instead of Camera Control's own action) if the tweak is switched off mid-gesture;
- the edge strip on the Home Screen since 0.6.0;
- closing on lock, turning sideways, Control Center, Cover Sheet, a call, and a change of front app (mock only);
- that a failed hook, a failed step of clean-up, or switching the tweak off and on again leaves nothing behind (mock only; a mock does not fail the way SpringBoard does);
- the keyboard scaling and apps with several windows, which come from PullOver Pro and were not tested separately.

**Slide and light press are not available on Camera Control.** A phone log showed that SpringBoard's Camera Control recognizer (`SBCaptureHardwareButtonFullPressRecognizer`) reports full clicks only; light presses and slides reach the Camera app and not SpringBoard. The position read during a held click (`_position` y) did not give a usable slide. An attempt to watch the events from inside Camera failed too: jinsb refuses apps that come with iOS ("Apps that come with iOS are not supported"). That is why the menu runs on clicks.

No call was found for Camera Control's own haptics (`SBHardwareButtonService setHapticType:buttonKind:` exists, but nothing shows how to use it for this button). The tick is a standard impact feedback.

## Credits and license

- **PullOver Pro 1.1.2** by **Jond_ie** ([Jond-ie/jinsb-repo](https://github.com/Jond-ie/jinsb-repo)), itself the iOS 15 to 27 port of **PullOver** by **c1d3r (Will Smillie)**. Camera Pop is adapted from its app hosting (scene, presenter, keyboard lock and scaling), overlay window, slide-in panel, app lookup and close rules. Camera Pop hooks `SBCaptureHardwareButton`'s `_captureButtonGestureRecognizerAction:` only for iOS's hardware recognizer; its own recognizers use the harmless inherited `isEqual:` action.
- **jinsb** by **34306** ([34306/jinsb](https://github.com/34306/jinsb)): `scripts/make_jinsb_source.py` is jinsb's `tools/make_source.py`, renamed.
- PullOver Pro and PullOver are **GPL-3.0**, so `jinsb/source/tweaks/CameraPop/` is GPL-3.0 (`LICENSE` sits beside `tweak.js`). The rest of this repository stays MIT.
- Camera Pop's own parts: the Camera Control click menu, the popup and its tick, the edge hold, and the removal of the handle, QuickSwitch drag and left-handed mode.

## Changelog

- **0.6.5:** Public experimental build of the logging-only patch (from dev 0.6.4): deduplicate repeated errors, rate-limit and cap opt-in verbose details, truncate lines, and label the detail switch "Verbose log". Mock-tested, not phone-verified.

## Tests

`node test/camerapop.test.js` runs the script against a fake SpringBoard. It checks the logic only: click timing, the menu, pass-through, closing, the edge hold, settings ranges and injected native failures. Its timer mock models resident repeating timers continuing to schedule while inactive, and one-shot callbacks expiring without execution; its native objects are still permissive fakes. It does not prove SpringBoard survival, UIKit gesture arbitration, scene ownership or what the phone does.
