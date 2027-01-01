# Camera Control Probe: findings and test plan

Branch `jinsb/probe`. Tweak: `jinsb/source/tweaks/CameraControlProbe/` (`izip.camera-control-probe` 0.1.0).
Test: `node test/cameracontrolprobe.test.js` (mock runtime only; it proves the tweak's logic, not what the phone does).

Labels: **[ref]** = read in a working third-party script or in jinsb source, in this checkout. **[web]** = public web, *unverified* for iOS 27.
**[device: none yet]** = nothing here has been seen on the phone. Every device fact must come from logs.

## 1. How existing scripts reach Camera Control

PullOver Pro 1.1.2 (`refs/jond/pulloverpro-1.1.2.js`, ~l.472, 488, 554-562):
- `hook("SBCaptureHardwareButton", "_captureButtonGestureRecognizerAction:", (self, orig, recognizer) => ...)` [ref].
- It does not use the physical button. It builds its own `UITapGestureRecognizer` / `UIPanGestureRecognizer` /
  `UILongPressGestureRecognizer` with `initWithTarget:action:` where the target is a bare `cls("SBCaptureHardwareButton").alloc()` and
  the action is that selector, and tells them apart with `recognizer.setName_("tap"|"pan"|"hold"|"backdrop")` / `recognizer.name()` [ref].
- Its comment says "iOS's own Camera Control passes through" (names not in its set go to `orig()`). That implies iOS's real recognizer(s)
  also end in this selector, with a name that is not PullOver's. [ref: inference from a comment; device: none yet]
- It reads `recognizer.state()` (1 began, 2 changed, 3 ended) and catches errors because an error makes jinsb pass the recognizer to iOS's
  own method, "which takes SpringBoard down" [ref, its comment].
- If PullOver Pro is also running, its own recognizers (names tap/pan/hold/backdrop) will show up in this probe's log. Switch it off for the test.

Triggr Lite 1.0.6 (`refs/jond/triggrlite-1.0.6.js`):
- `pressCameraControl()` (l.74): `UIApplication.sharedApplication().captureHardwareButton()` gives the button object (null if the
  iPhone has none) [ref]. `button.valueForKey("_clickCountToActivateApp")` is 1 or 2 (Settings: single or double click) [ref].
- It fakes a press with `_handleButtonDownAtTimestamp:isAccessibilityEvent:` (mach time = `systemUptime * 24e6`), then 0.08 s later
  `_handleButtonUpAtTimestamp:forDownTimestamp:isAccessibilityEvent:` [ref]. So those two selectors exist on the button on iOS 27.
- l.186: recognizer states used: 1 began, 3 ended, 4 cancelled, 5 (also handled); the volume/lock buttons are hooked by
  `hook(class, selector, (self, orig, recognizer) => ...)` and pass through with `orig()` [ref].
- `SpringBoard frontDisplayDidChange:` (l.325) gives the frontmost bundle id (`display.bundleIdentifier()`); null = Home Screen or not seen yet [ref].

Public web (all **unverified** for iOS 27, class names only):
- blacktop/ipsw-diffs, iOS 18.0 22A5350a vs 22A3354 `SpringBoard.md` and developer.limneos.net iOS 18.1 header index list:
  `SBCaptureHardwareButton`, `SBCaptureHardwareButtonFullPressRecognizer` (its name suggests it only recognises the full click),
  `SBCaptureHardwareButtonAppActivator`, `SBCaptureButtonDispatchingDeferrer`, `SBCaptureButtonSuppressionManager`, `SBCaptureButtonSession`,
  `SBCaptureButtonInteraction`, `SBCaptureButtonCoachingController` and HUD views (`...CoachingHUDGlyphView`, `...LabelWrapperView`,
  `...ButtonHighlight`), `SBCaptureButtonScanningModeResource`, `SBCaptureButtonLowLatencyPose`, `SBCaptureApplicationCenter`.
  A superclass `_UIAbstractDynamicButtonGestureRecognizer` is referenced next to the recognizer (inference).
  Strings in the same diff: `_captureButtonGestureRecognizerAction:` (agrees with PullOver), `_captureButtonRecognizer`,
  `_isCaptureButtonFullyPressed`, `captureButtonClickCount`, `_captureButtonFullFidelityEventRequestingScenes`,
  `_deferCaptureButtonEventsToSceneWithIdentityToken:PID:`, `_sendCameraCaptureButtonDownToSceneOverride`.
- **Hypothesis to test (web-derived):** the "full fidelity" / "defer events to scene" strings suggest that light press, touch and slide may be
  delivered straight to the camera app's scene and never become a SpringBoard recognizer event. If so, SpringBoard only sees the full
  click, and the slide is unreachable from a SpringBoard hook. The probe is built to show whether that is true.
- Not found anywhere: `CAMCaptureCameraControl`, `SBCameraControl`, `CSCameraControl`. The probe only reports whether they exist.
- The public API (`AVCaptureEventInteraction`, `AVCaptureSlider`, `AVCaptureSystemZoomSlider`) is for apps, not SpringBoard.
- limneos iOS 27.0 header pages exist but were blocked by a bot check; no iOS 27 header was read.

## 2. jinsb semantics that matter (read in `jinsb/resident.js`, `Script.m`, `source_template/README.md`)

- `cls("Name")`: class handle or `null`. Messages: `obj.call("sel:", a, b)` or `obj.sel_(a)`; struct = flat array; NSString, NSNumber, NSArray, NSDictionary are
  copied into JS values; other objects are handles (Proxy). `String(handle)` is its `description`. `_shortMethodDescription()` / `_ivarDescription()` are ordinary messages.
- `hook(cls, sel, (self, orig, ...args) => ...)`: returns true/false. false (and a log line "does not exist") if the class or selector is missing.
  The selector may be inherited: jinsb then puts an override on that class only (`resident.js` `inherited`/`parent`), so hooking
  `SBCaptureHardwareButton` on an inherited selector does not touch the other buttons.
- It runs only on the main thread (other threads get the original). It costs up to about 1 ms per call and each message from JS costs about 1 ms (PullOver's comment).
  The tweak therefore limits reads per line and backs off after slow probes.
- A void hook that does not call `orig()` **does not run the original** (`runHook`: `if (!called && (failed || ret[0] !== 'v')) below()`).
  A non-void hook that returns `undefined` falls through to the original. A hook that throws is caught by jinsb, logged, and the original is
  called if it has not been yet (resident mode). `orig()` after the hook returned throws. This probe always calls `orig()` once and returns its value.
- `try/catch` around an ObjC message that raises works only where the script lives in SpringBoard (resident mode). Otherwise an exception ends SpringBoard.
  The probe therefore only sends messages the object responds to (`respondsToSelector:` first) and only reads KVC keys that the dump found as ivars.
- `views("Name")`: walks `UIWindow allWindowsIncludingInternalWindows`, up to 60 levels and 512 views, and returns UIViews that are kind-of that class; `[]` if the class
  does not exist. It cannot return recognizers, controllers or plain objects. The probe uses it only for the web-named HUD views, after a press.
- Never hookable: `dealloc`, `retain`, `release`, `class`, `isKindOfClass:`, `respondsToSelector:`, `forwardInvocation:` and similar (`NEVER` set).
- With the tweak switched off its hooks stay but pass the call on. `log(...)` lines appear as `[JS izip.camera-control-probe] ...`.

## 3. What the tweak does

Hooks (each: read, then `orig()` once, return its value; never throws):
- Always: `SBCaptureHardwareButton` `_captureButtonGestureRecognizerAction:`, `_handleButtonDownAtTimestamp:isAccessibilityEvent:`,
  `_handleButtonUpAtTimestamp:forDownTimestamp:isAccessibilityEvent:` [ref: exist]. Guessed and hooked only if the class answers
  `instancesRespondToSelector:`: `buttonDown:`, `buttonUp:`, `_buttonDown:`, `_buttonUp:`, `_handleButtonDown:`, `_handleButtonUp:`.
- `SpringBoard frontDisplayDidChange:` (frontmost app tracking).
- From the dump ("Watch the button's own methods", default on): every instance method declared by `SBCaptureHardwareButton` itself
  (not its superclasses), up to 60, with at most 6 arguments, skipping `init*`, `dealloc`, `description`, `hash`, KVC/KVO, retain/release and similar.
- "Round two" (default off): the same for the classes the button owns and for the related classes found present (cap 25 each).

Dump at start (lines start `CCP`, long text is chunked `(1/3)`, everything is ASCII on one line):
`start`, `hooks always`, `classes present/absent` (button + 25 related candidate names), `button` (class + description), `class SBCaptureHardwareButton`
(chain, all own selectors as `ret selector`, its parents' interesting selectors), `method text head (format check)` (raw first 500 chars of
`_shortMethodDescription`, so the parser can be fixed if the format differs), `ivars raw head`/`ivars parsed`, `kvc _clickCountToActivateApp`,
`hooks known+guessed`, `hooks from dump`, `front`. 1.5 s later: `ivar <name>` (each object ivar read with `valueForKey:`; arrays expanded),
`recognizer <name>` (class, state, name, values and the recognizer's `description`, which shows its target/action), `first sight`,
`class <Related>` (chain and interesting selectors of every present related class), `dump: done`.

Event line:
`CCP #n t=<s since start> +<ms since last line> app=<bundle>(ax|hook) scr=on|off | [Class.selector] (+k skipped) self=Class{values} a0=...`
- `recognizer` args show `state=N(began|changed|ended|...)`, `name`, and the getters found: fixed names (force, pressure, position, progress, delta, translation,
  velocity, stage, phase, intensity, slideValue, isSliding, isCaptureButtonFullyPressed, captureButtonClickCount ...), `translationInView`/`velocityInView`/`locationInView`,
  and any no-argument getter of the class whose name looks like a value (from its method list).
- A number argument of a `...Timestamp...` selector is shown as `(ts Nms ago)` (24 MHz mach ticks, as Triggr Lite assumes).
- `#n <- [Class.selector] ret=... took=Nms` only for methods that return something or take 8 ms or more.
- `front app -> <bundle>`, `overlay views: <names>=<count>` (0.35 s after a press, only when it changes), `calls so far: selector=count ...` every 5 s when changed.
- `app=` uses `UIApplication._accessibilityFrontMostApplication` if it exists (`(ax)`), else the last `frontDisplayDidChange:` (`(hook)`; `none` is Home Screen or not seen yet).

Limits: max lines per second (default 25), min gap per method (40 ms) except began/ended/cancelled and down/up selectors, a total cap (1500, then one
notice), and a cost back-off (a slow probe delays the next non-press line by 3x its cost). "changed" lines read only 8 values. `Logging` off: hooks pass calls straight through.

Known weak points: the output format of `_shortMethodDescription` / `_ivarDescription` is assumed (methods as `- (type)name:(type)arg ...`, sections as `in Class:`); the
format-check lines show whether that was right. Getters derived from method names are read-only by naming convention only. If SpringBoard resprings
about 2 s after start, turn off "Dump: read the button's variables" (it reads ivars by KVC) and send what was logged.

## 4. What to do on the phone

Before: switch off PullOver Pro and Triggr Lite (they hook the same selectors). Clear jinsb's log. Switch the probe on (defaults are right).
Wait until a line `CCP dump: done (start)` appears (about 3 s). Leave the phone unlocked on the Home Screen. Do each step, then wait 4 seconds (the `t=` stamps tell the steps apart):

1. Rest a finger on the Camera Control button without pressing, 2 s, lift.
2. Light press (half press, the haptic "tick" but not a click), hold 2 s, release.
3. Swipe/slide a finger slowly up along the button, then slowly down, three times each, without clicking.
4. Quick flick up, quick flick down.
5. Full click once (this opens Camera). Note: what happened on screen.
6. In Camera: touch only; light press; double light press (settings overlay); slide left/right (zoom/settings); full click (shutter); click and hold 1 s (video). Then go Home.
7. In any other app (Notes, Safari): slide up/down on the button; light press; full click.
8. Lock the phone; press the button once on the Lock Screen; then once more with the screen off.
9. Finally say in a message which steps you actually did, and what you saw on screen for each (overlay appeared, camera opened, haptic felt).

Send back (copy from jinsb's log; everything is prefixed `CCP`, plus any line containing `izip.camera-control-probe` that does not start with `CCP`):
- A. Every line from `CCP start` to `CCP dump: done` (the dump). Most important: `classes present`, `class SBCaptureHardwareButton`, `method text head`, `ivars parsed`, `recognizer ...`, `hooks ...`.
- B. Every `CCP #` event line, `front app`, `overlay views`, `calls so far`, `skipped`, `line limit`, `internal error`.
- C. Any engine line such as `hook: ... does not exist` or `Class.selector: <error>`, and any message about a respring.
- D. If step 3/4 produced no `CCP #` lines at all, say so explicitly: that is itself the answer (slide not visible to SpringBoard hooks), and `calls so far` still shows what ran.

Round two (after A comes back): switch on "Round two: also watch methods of owned and related classes", switch on "Dump again now", wait for `dump: done (again)`, repeat steps 2-4 and 6-7, and send B again.
If a log is too long, turn "Max log lines per second" down to 10 and repeat.

## 5. Build and verify

    python3 scripts/make_jinsb_source.py jinsb/source -o jinsb    # regenerates jinsb/repo.json and jinsb/packages/
    node test/jinsb.test.js && node test/cameracontrolprobe.test.js

Not pushed, not installed anywhere, nothing run on a device.

## Camera App Probe 0.1.0 (runs inside the Camera app)

Why: in the Camera Control Probe 0.3.0 log SpringBoard saw full clicks only; light press and slide went to Camera. This probe has `"app": "com.apple.camera"`, so jinsb injects it into the Camera app (Log tab: Inject; Apps tab: Camera, Inject). It logs UIKit events that reach the app (`UIApplication sendEvent:` other than touches), the UIKit dynamic-button recognizer calls with the values they carry, and a scan of the views for interactions and recognizers (AVCaptureEventInteraction and the like). Classes found are dumped and their relevant methods hooked (pass-through). Gestures are separated by `---- gap N s ----` lines. Not yet run on a device; running inside a system app is unproven.
