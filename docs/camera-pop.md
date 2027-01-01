# Camera Pop (jinsb tweak `izip.camera-pop` 0.1.0)

Camera Control replaces PullOver's always-visible handle. Nothing is on screen until the gesture.

1. Press and hold Camera Control. After the hold time (0.3 s) your recent apps (or favorites) pop out at the right edge.
2. Slide on Camera Control to move the highlight. If no slide is seen, holding steps through the apps (0.7 s each).
3. Let go: the highlighted app opens as a PullOver-style overlay (panel slides in from the right, 50 pt of the screen stays visible).
4. Quick press (shorter than the hold time): opens Camera as before (setting: Open Camera / Nothing). With the overlay open, a quick press closes it; a hold swaps the app. Tapping the dimmed area also closes.

Nothing in this tweak has been run on a device. Everything below is a reading of source.

## Source and license

Adapted from PullOver Pro 1.1.2 by Jond_ie (https://github.com/Jond-ie/jinsb-repo), which is PullOver by c1d3r (Will Smillie). That repo is GPL-3.0, so `jinsb/source/tweaks/CameraPop/` is GPL-3.0 too (`LICENSE` sits beside `tweak.js`); the rest of this repo stays MIT.

Reused from PullOver Pro with changes: app hosting (scene foreground, presenter, presentation view, keyboard lock and scaling), the overlay window and slide-in panel, recent/favorite lookup, the close rules (lock, rotation, Control Center, Cover Sheet, going home, app exit), and the trick of using `SBCaptureHardwareButton` + `_captureButtonGestureRecognizerAction:` as the target of our own recognizer (the tap on the dimmed area). Dropped: the handle, its drag and nub, QuickSwitch drag-to-open, the drop box picture, left-handed mode. New: the Camera Control state machine, the popup, the self-test, the diagnostics.

## Verified from source (reference scripts and jinsb, not on a device)

- `SBCaptureHardwareButton` has `_captureButtonGestureRecognizerAction:`; PullOver Pro hooks it, passes recognizers of other names to the original, and says iOS's own Camera Control passes through it (pulloverpro-1.1.2.js lines 553-561).
- `UIApplication.sharedApplication().captureHardwareButton` exists, has ivar `_clickCountToActivateApp`, and has `_handleButtonDownAtTimestamp:isAccessibilityEvent:` and `_handleButtonUpAtTimestamp:forDownTimestamp:isAccessibilityEvent:` (triggrlite-1.0.6.js `pressCameraControl`). Camera Pop only observes these two and logs; it never changes them.
- Gesture recognizer states 1 began, 2 changed, 3 ended, 4 cancelled (Triggr Lite, for the volume buttons; PullOver Pro, for its own recognizers).
- Triggr Lite's pattern: decide at state 1 whether a press is ours and keep the decision to state 3/4; Camera Pop does the same. Triggr also leaves presses alone while Camera is in front or a call is ringing; so does Camera Pop.
- jinsb: hooking a missing class or selector logs and returns `false`; a void hook that does not call `orig` skips the original; a selector sent with the wrong number of arguments fails (`Script.m`, `resident.js`).
- PullOver Pro's hosting calls (FBSceneManager, `uiPresentationManager`, `SBKeyboardFocusTarget`, `launchApplicationWithIdentifier:suspended:`, `recentAppLayouts`) are copied as they are there.

## Guessed (each is logged on the first run so it can be replaced by what was seen)

- That a real Camera Control press calls `_captureButtonGestureRecognizerAction:` with state 1 at the start and 3 at the end, and that nothing else launches Camera. If Camera still opens on a press, the launch goes through the button down/up path; the log lines `button down` / `button up` with `our press: true` show it.
- That a hold exists as "state 1 without state 3 yet". If the recognizer is discrete (state 3 only), the log says `saw state 3 without state 1` and the tweak leaves Camera Control to iOS.
- How a slide is reported. Camera Pop reads `translationInView:` (nil view), else `locationInView:`, whichever the recognizer answers to, and logs the values. Units (points, 0-1, or other), axis (assumed the long edge, y in portrait) and direction (assumed: positive y moves down the list) are unknown. `Slide distance per app` (default 30) and `Reverse the slide direction` are the knobs.
- Camera Control's height on the screen (`popY`, default 0.66 of the height from the top).
- `_accessibilityFrontMostApplication` for the front app at start. If it is missing, Camera Control is left to iOS until the first app change.
- Portrait only: in landscape the tweak leaves Camera Control alone and closes anything open.
- That the keyboard and hosting code of PullOver Pro behaves the same when opened without its handle.

## What the first run logs (jinsb log, prefix `[CameraPop]`)

`ready`, then the methods of `SBCaptureHardwareButton` and the ivars of the button that look related to slide, press, touch or recognizer, then up to 60 lines for the first recognizer calls (state, name, description, answers to `numberOfTouches`, `translationInView:`, `locationInView:`, `velocityInView:`), the source the slide is read from, the first 40 button down/up calls, and `Camera Control left to iOS: <reason>` once per reason.

## Tests

`node test/camerapop.test.js` runs the tweak against a fake SpringBoard. It checks logic only: pass-through, popup contents, stepping, slide mapping, open/close, self-test.
