# Camera Pop (jinsb tweak `izip.camera-pop` 0.4.1)

Control a PullOver-style second app with **Camera Control**. Nothing is on screen until you call it.

## Use

1. **Double click** Camera Control: your recent apps (or favorites) pop out at the right edge. The app in front is left out.
2. **Single click**: the highlight moves one app on (it wraps around).
3. **Hold** a click for 0.7 s: the highlighted app opens over the one you are in, leaving 50 pt of it visible.
4. **Double click** again (second click within 0.3 s of the first): the menu closes and nothing opens. Clicking through the apps more slowly than that only moves the highlight.
5. One click with no menu open opens Camera as usual, after a short wait (0.45 s) for a possible second click. With an app open over another, a single click closes it.
6. The menu closes by itself after 20 s without a click, on a tap on the dimmed area, and on lock, Control Center or Cover Sheet.

Settings: apps shown (recent or favorites, how many, favorites by name), double click time to open, double click time to close, hold time, what a double click does with the menu open (`Close the menu` or `Open the highlighted app`), what a single click does (`Open Camera` or `Nothing`), haptic tick when the highlight moves, close when going Home.

It leaves Camera Control alone while Camera is in front, the phone is locked, it is sideways, or a call is coming in.

## Install

In jinsb: Sources, add `https://raw.githubusercontent.com/AplAddict/cyanide-tweaks/main/jinsb/repo.json`, install **Camera Pop**. After an update, close jinsb in the app switcher, open it and tap Inject. Turn off other tweaks that use Camera Control (PullOver Pro's handle is fine).

Needs an iPhone with Camera Control and a jinsb that supports your iOS (developed on an iPhone18,2, iOS 27.0.1).

## What is confirmed, what is not

Confirmed on the phone (0.2.0): the popup appears, an app opens as the overlay, and a double click is seen as two presses.

Not yet confirmed: the click-driven menu of 0.3.0 and 0.4.1, and the haptic tick.

**Slide and light press are not available.** A phone log (Camera Control Probe 0.3.0) showed SpringBoard's Camera Control recognizer (`SBCaptureHardwareButtonFullPressRecognizer`) reports full clicks only; light presses and slides reach the Camera app and not SpringBoard. The position read during a held click (`_position` y) did not give a usable slide on the phone. An attempt to watch the events from inside Camera failed too: jinsb refuses apps that come with iOS ("Apps that come with iOS are not supported"). That is why the menu runs on clicks.

Native Camera Control haptics: no call was found (`SBHardwareButtonService setHapticType:buttonKind:` exists, but nothing shows how to use it for this button). The tick is a standard impact feedback and is also unconfirmed.

## Credits and license

- **PullOver Pro 1.1.2** by **Jond_ie** ([Jond-ie/jinsb-repo](https://github.com/Jond-ie/jinsb-repo)), itself the iOS 15 to 27 port of **PullOver** by **c1d3r (Will Smillie)**. Camera Pop is adapted from it: the app hosting (scene, presenter, keyboard lock and scaling), the overlay window and slide-in panel, the recent/favorite app lookup, the close rules, and using `SBCaptureHardwareButton` with `_captureButtonGestureRecognizerAction:` as the target of our own recognizer.
- **Triggr Lite 1.0.6** by **Jond_ie**: the way a press is decided at its start and followed to its end, and left to iOS during a call or in Camera.
- **jinsb** by **34306** ([34306/jinsb](https://github.com/34306/jinsb)): the runtime the script runs on. `scripts/make_jinsb_source.py` is from jinsb.
- PullOver Pro and PullOver are **GPL-3.0**, so `jinsb/source/tweaks/CameraPop/` is GPL-3.0 (`LICENSE` sits beside `tweak.js`). The rest of this repository stays MIT.
- Camera Pop changes: the Camera Control click menu, the popup and its haptic tick, and removal of the handle, QuickSwitch drag and left-handed mode.

## Tests

`node test/camerapop.test.js` runs the script against a fake SpringBoard. It checks the logic only (click timing, menu, pass-through, closing). It does not prove what the phone does.
