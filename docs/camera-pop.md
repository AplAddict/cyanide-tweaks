# Camera Pop (jinsb tweak `izip.camera-pop`)

Control a PullOver-style second app with **Camera Control**. Nothing is on screen until you call it.

## Controls

With Camera Control:

1. **Double click**: your recent apps (or favorites) pop out at the right edge. The app in front is left out.
2. **Single click** with the menu out: the highlight moves one app on and wraps around.
3. **Tap an icon**, or **hold a click** (0.7 s by default) to open the highlighted app. It opens over the app you are in and leaves 50 pt of that app visible.
4. **Double click again** (second click within 0.3 s of the first): the menu closes and nothing opens. Clicking through the apps more slowly only moves the highlight. A setting can make this double click open the app that was highlighted before the pair.
5. **One click alone** with no menu out opens Camera as usual, after a short wait (0.45 s) for a possible second click. With an app open over another, one click closes it.

With a finger (off by default, setting "Hold at the screen edge"): hold one finger still on the edge of the screen (0.35 s), then pull inward about 36 pt. The same menu comes out on that side, at the height of your finger. Keep the finger down and slide it over the icons: the one under it grows, its name follows, and you feel a tick. Let go and tap an icon; letting go over one opens nothing. The edge is the outer 48 pt of the screen, from 5 % to 95 % of its height. Holding without pulling does nothing.

The menu closes by itself after 20 s without a click, on a tap on the dimmed area, when the front app changes, and on lock, Control Center, Cover Sheet and turning the phone sideways. An open app closes when you go Home or to the App Switcher (setting), when its app is opened for real, and when it quits.

Camera Control is left to iOS while Camera is in front, the phone is locked or sideways, or a call is coming in. The edge hold is off in the same cases.

### How the edge hold watches

- **In an app:** a recognizer in iOS's system gesture layer (`_UISystemGestureManager`). It sees touches in every app and takes none from them: it never cancels or delays a touch, and it acts only on a hold that has hardly moved and started at a chosen edge. If the layer is not there, the tweak logs one line and the edge hold works on the Home Screen only.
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

In jinsb: Sources, add `https://isaaczipperstein.com/jinsb/`, install **Camera Pop**. After an update, close jinsb in the app switcher, open it and tap Inject. Turn off other tweaks that use Camera Control (PullOver Pro's handle is fine).

Needs an iPhone with Camera Control and a jinsb that supports your iOS (developed on an iPhone18,2, iOS 27.0.1).

The tweak logs one line at start (`[CameraPop] ready <version>`), its errors, one line for each hold that starts at a chosen edge, and at most three lines for holds elsewhere with their position.

## What is confirmed, what is not

Confirmed on the phone (iPhone18,2, iOS 27.0.1, as reported):

- an app opens as the overlay, and a double click is seen as two presses (0.2.0);
- a double click opens the list, clicks move the highlight, and a held click opens the app (versions before 0.6);
- hold and pull at the edge in apps brings the menu out (0.6.0).

Not confirmed on the phone:

- **Sliding over the icons (0.6.1).** Reading the code showed that the system hold was switched off as the menu came out. UIKit cancels a recognizer that is switched off in the middle of a gesture, so the slide could not have worked. The build after 0.6.1 keeps the hold on until the finger is up. Only the mock shows this.
- tapping an icon, and the haptic tick;
- the edge strip on the Home Screen since 0.6.0;
- closing on lock, turning sideways, Control Center, Cover Sheet, a call, and a change of front app (mock only);
- the keyboard scaling and apps with several windows, which come from PullOver Pro and were not tested separately.

**Slide and light press are not available on Camera Control.** A phone log showed that SpringBoard's Camera Control recognizer (`SBCaptureHardwareButtonFullPressRecognizer`) reports full clicks only; light presses and slides reach the Camera app and not SpringBoard. The position read during a held click (`_position` y) did not give a usable slide. An attempt to watch the events from inside Camera failed too: jinsb refuses apps that come with iOS ("Apps that come with iOS are not supported"). That is why the menu runs on clicks.

No call was found for Camera Control's own haptics (`SBHardwareButtonService setHapticType:buttonKind:` exists, but nothing shows how to use it for this button). The tick is a standard impact feedback.

## Credits and license

- **PullOver Pro 1.1.2** by **Jond_ie** ([Jond-ie/jinsb-repo](https://github.com/Jond-ie/jinsb-repo)), itself the iOS 15 to 27 port of **PullOver** by **c1d3r (Will Smillie)**. Camera Pop is adapted from it: the app hosting (scene, presenter, keyboard lock and scaling), the overlay window and slide-in panel, the recent/favorite app lookup, the close rules, and using `SBCaptureHardwareButton` with `_captureButtonGestureRecognizerAction:` as the target of our own recognizers.
- **jinsb** by **34306** ([34306/jinsb](https://github.com/34306/jinsb)): `scripts/make_jinsb_source.py` is jinsb's `tools/make_source.py`, renamed.
- PullOver Pro and PullOver are **GPL-3.0**, so `jinsb/source/tweaks/CameraPop/` is GPL-3.0 (`LICENSE` sits beside `tweak.js`). The rest of this repository stays MIT.
- Camera Pop's own parts: the Camera Control click menu, the popup and its tick, the edge hold, and the removal of the handle, QuickSwitch drag and left-handed mode.

## Tests

`node test/camerapop.test.js` runs the script against a fake SpringBoard. It checks the logic only: click timing, the menu, pass-through, closing, the edge hold, the settings ranges, and that timers, hooks and recognizers behave as jinsb and UIKit document (a switched-off tweak's timers do not run and its hooks pass calls on; a recognizer switched off in the middle of a gesture is cancelled). It does not prove what the phone does.
