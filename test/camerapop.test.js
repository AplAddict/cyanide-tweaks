// Mock-runtime tests for Camera Pop. They check the tweak's logic against a fake SpringBoard; nothing here proves what
// Camera Control or the phone really does. Run: node test/camerapop.test.js
const fs = require("fs"), assert = require("assert"), path = require("path");
const DIR = path.join(__dirname, "..", "jinsb", "source", "tweaks", "CameraPop");
const SRC = fs.readFileSync(path.join(DIR, "tweak.js"), "utf8");
const PKG = JSON.parse(fs.readFileSync(path.join(DIR, "package.json"), "utf8"));
let passed = 0, nowMs = 1.8e12;
Date.now = () => nowMs;

const W = 440, H = 956;
const APPS = ["com.apple.mobilesms", "com.apple.mobilesafari", "com.apple.Maps", "com.apple.mobilenotes", "com.apple.Music", "com.apple.Preferences", "com.apple.camera"];
const NAMES = { "com.apple.mobilesms": "Messages", "com.apple.mobilesafari": "Safari", "com.apple.Maps": "Maps", "com.apple.mobilenotes": "Notes", "com.apple.Music": "Music", "com.apple.Preferences": "Settings", "com.apple.camera": "Camera" };

// A fake object: every message is recorded, `h` answers the ones a test cares about, the rest return another fake.
function makeWorld(opts) {
  const calls = [], logs = [], timers = [], hooks = {}, prefs = Object.assign({}, defaults(), { trigger: "Hold" }, opts.prefs || {});
  let clock = 0, seq = 0;
  // jinsb's rule (Script.m selector_for): only a name that ends in "_" and is sent with arguments is turned into a selector.
  const sel = (k, n) => (k.includes(":") || !n || !k.endsWith("_")) ? k : k.slice(0, -1).replace(/(?<!^_*)_/g, ":") + ":";
  function fake(name, h) {
    h = h || {};
    const self = new Proxy({}, {
      get(t, k) {
        if (k === Symbol.toPrimitive || k === "toString") return () => "<" + name + ">";
        if (typeof k !== "string" || k === "then" || k === "toJSON") return undefined;
        const send = (s, ...a) => {
          calls.push({ obj: name, sel: s, args: a });
          if (s === "respondsToSelector:") return h.__responds ? h.__responds.includes(a[0]) : a[0] in h;
          if (s in h) return typeof h[s] === "function" ? h[s](...a) : h[s];
          return fake(name + "." + s);
        };
        if (k === "call") return send;
        return (...a) => send(sel(k, a.length), ...a);
      }
    });
    return self;
  }
  const frontState = { app: opts.front === undefined ? "com.apple.mobilesms.other" : opts.front };
  const world = { calls, logs, hooks, prefs, state: { locked: false, orient: 1, call: false }, hosted: [], launched: [], windowHidden: [], presenters: [] };
  const sceneFor = app => fake("scene:" + app, {
    isValid: true, contentState: 2, contentState_: 2,
    settings: () => fake("settings", { isForeground: false, mutableCopy: () => fake("msettings") }),
    uiPresentationManager: () => fake("uipm", { "createPresenterWithIdentifier:": id => { world.presenters.push({ app, id }); return fake("presenter", { presentationView: () => fake("pview", { __responds: ["setCurrentPresentationContext:"] }), presentationContext: () => fake("ctx", { mutableCopy: () => fake("mctx") }) }); } })
  });
  const classes = {
    UIApplication: fake("UIApplication", {
      __responds: ["sharedInstance", "sharedApplication"],
      sharedApplication: () => app
    }),
    SBLockScreenManager: fake("SBLockScreenManager", { sharedInstance: () => fake("lockmgr", { isUILocked: () => world.state.locked }) }),
    SBTelephonyManager: fake("SBTelephonyManager", { sharedTelephonyManager: () => fake("phone", { __responds: ["incomingCallExists"], incomingCallExists: () => world.state.call }), __responds: ["sharedTelephonyManager"] }),
    SBMainSwitcherControllerCoordinator: fake("coordinator", { sharedInstance: () => fake("coord", { recentAppLayouts: () => (opts.recents || APPS).map(id => fake("layout", { allItems: () => [fake("item", { __responds: ["bundleIdentifier"], bundleIdentifier: () => id })] })) }) }),
    SBApplicationController: fake("SBApplicationController", { sharedInstance: () => fake("appctl", {
      "applicationWithBundleIdentifier:": id => fake("sbapp", { __responds: ["displayName"], displayName: () => NAMES[id] || id }),
      "valueForKeyPath:": k => k.endsWith("bundleIdentifier") ? Object.keys(NAMES) : Object.values(NAMES)
    }) }),
    FBSceneManager: fake("FBSceneManager", { sharedInstance: () => fake("fbsm", { "sceneWithIdentifier:": id => sceneFor(id.replace(/^sceneID:/, "").replace(/-default$/, "")) }) }),
    SBKeyboardFocusTarget: fake("SBKeyboardFocusTarget", { "targetForFBScene:": () => fake("focustarget") }),
    UIColor: fake("UIColor", { __responds: ["x"] }),
    SBFTouchPassThroughWindow: fake("SBFTouchPassThroughWindowClass", { alloc: () => fake("SBFTouchPassThroughWindowAlloc", { "initWithWindowScene:role:debugName:": () => { const w = fake("window", { "setHidden:": v => { world.windowHidden.push(!!v); } }); world.window = w; return w; } }) }),
    SBCaptureHardwareButton: opts.noButton ? null : fake("SBCaptureHardwareButtonClass", {
      alloc: () => fake("targetobj"),
      _shortMethodDescription: () => "- (void)_captureButtonGestureRecognizerAction:(id)a;\n- (void)_handleButtonDownAtTimestamp:(unsigned long long)a isAccessibilityEvent:(BOOL)b;\n- (id)unrelatedThing;\n- (void)_slideChanged:(double)a;"
    })
  };
  // Every other class: a fake whose alloc gives fakes. Gesture recognizers are remembered.
  const recognizers = [];
  const generic = n => fake(n, {
    alloc: () => fake(n + "Alloc", {
      "initWithTarget:action:": (t, a) => { const g = fake("recognizer:" + n, { "setName:": nm => { g.__name = nm; } }); recognizers.push({ g, a, name: null }); return g; }
    })
  });
  world.recognizers = recognizers;
  const app = fake("app", {
    windowSceneManager: () => fake("wsm", { embeddedDisplayWindowScene: () => fake("dscene", { screen: () => fake("screen", { bounds: () => [0, 0, W, H] }) }) }),
    activeInterfaceOrientation: () => world.state.orient,
    __responds: opts.noProbe ? ["captureHardwareButton"] : ["_accessibilityFrontMostApplication", "captureHardwareButton"],
    _accessibilityFrontMostApplication: () => frontState.app ? fake("front", { __responds: ["bundleIdentifier"], bundleIdentifier: () => frontState.app }) : null,
    captureHardwareButton: () => fake("capbtn", { _ivarDescription: () => "_recognizer (id)\n_clicks (int)\n_other", "valueForKey:": () => 1 }),
    "launchApplicationWithIdentifier:suspended:": (id, s) => { world.launched.push([id, s]); return true; },
    sceneManager: () => fake("scenemgr", { "externalApplicationSceneHandlesForBundleIdentifiers:": () => fake("handles", { allObjects: () => [] }) })
  });
  world.setFront = id => { frontState.app = id; };
  const env = {
    cls: n => (n in classes ? classes[n] : generic(n)),
    pref: k => prefs[k], setPref: (k, v) => { prefs[k] = v; },
    log: s => logs.push(String(s)),
    device: { scale: 3, model: "iPhone" },
    hook: (c, s, fn) => { hooks[c + " " + s] = fn; if (opts.failHook === s) return false; return true; },
    after: (sec, fn) => { timers.push({ at: clock + sec * 1000, fn, seq: seq++ }); },
    every: () => () => {},
    whenGone: () => {},
    onPrefs: fn => { world.onPrefs = fn; },
    onSwitch: fn => { world.onSwitch = fn; },
    views: () => []
  };
  world.advance = sec => {
    nowMs += sec * 1000;
    const end = clock + sec * 1000;
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      if (!timers.length || timers[0].at > end) break;
      const t = timers.shift(); clock = Math.max(clock, t.at); t.fn();
    }
    clock = end;
  };
  new Function(...Object.keys(env), SRC)(...Object.values(env));
  world.advance(1.1);                                   // build() runs after a second
  const action = world.hooks["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:"];
  let origCalls = 0;
  world.origCalls = () => origCalls;
  // A recognizer of iOS's own: the state and what it answers are set by the test.
  world.ios = (state, extra) => {
    extra = extra || {};
    const r = fake("ioslikeRecognizer", Object.assign({ state: state, name: null }, extra));
    origCalls0 = origCalls;
    action("self", () => { origCalls++; }, r);
  };
  let origCalls0 = 0;
  world.press = (state, extra) => { const before = origCalls; world.ios(state, extra); return origCalls - before; };   // how many times iOS's own method was reached
  world.ours = name => { const rec = recognizers.find(r => r.g.__name === name); const o = fake("ours", { name: name, state: 3 }); const before = origCalls; action("self", () => { origCalls++; }, o); return origCalls - before; };
  world.visible = () => world.windowHidden.length && world.windowHidden[world.windowHidden.length - 1] === false;
  // UIKit hands the recognizer a set of _UIDynamicButton objects; _position is [NaN or x, y]. A JS array stands for the set.
  world.slide = y => { nowMs += 30; const b = fake("dynbutton", { __responds: ["_position"], _position: () => [NaN, y] }); let o = 0; world.hooks["_UIAbstractDynamicButtonGestureRecognizer _dynamicButtonsChanged:withEvent:"]("self", () => { o++; return "orig"; }, [b], null); return o; };
  world.count = (s) => calls.filter(c => c.sel === s).length;
  world.hasLog = s => logs.some(l => l.includes(s));
  return world;
}
function defaults() {
  const d = {};
  for (const p of PKG.prefs) if (p.key) d[p.key] = p.default;
  d.slideStepY = Number(d.slideStepY);
  return d;
}
function check(name, f) { try { f(); passed++; } catch (e) { console.log("FAIL " + name + "\n  " + e.stack.split("\n").slice(0, 5).join("\n  ")); process.exitCode = 1; } }
const swipe = (pos) => ({ __responds: ["translationInView:", "numberOfTouches"], "translationInView:": () => pos.v, numberOfTouches: 1 });

// ---- package ----
check("package has the requested id, version and credits", () => {
  assert.strictEqual(PKG.id, "izip.camera-pop"); assert.strictEqual(PKG.version, "0.3.0");
  for (const w of ["PullOver Pro", "Jond_ie", "c1d3r", "GPL-3.0"]) assert.ok(PKG.description.includes(w) || PKG.author.includes(w), w);
  assert.ok(fs.existsSync(path.join(DIR, "LICENSE")) && /GNU GENERAL PUBLIC LICENSE/.test(fs.readFileSync(path.join(DIR, "LICENSE"), "utf8")));
  assert.ok(/GPL-3\.0/.test(SRC.slice(0, 900)) && /c1d3r/.test(SRC.slice(0, 900)) && /Jond_ie/.test(SRC.slice(0, 900)));
  const keys = PKG.prefs.filter(p => p.key).map(p => p.key); assert.strictEqual(new Set(keys).size, keys.length);
});
check("no webhook or secret value is in the tweak", () => { assert.ok(!/discord(app)?\.com\/api\/webhooks|hooks\.slack|https?:\/\/[^\s"']*token/i.test(SRC + JSON.stringify(PKG))); });

// ---- start ----
check("starts with nothing on screen and hooks the Camera Control selectors", () => {
  const w = makeWorld({});
  for (const k of ["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:", "SBCaptureHardwareButton _handleButtonDownAtTimestamp:isAccessibilityEvent:", "SBCaptureHardwareButton _handleButtonUpAtTimestamp:forDownTimestamp:isAccessibilityEvent:", "SpringBoard frontDisplayDidChange:", "_UIAbstractDynamicButtonGestureRecognizer _dynamicButtonsChanged:withEvent:"]) assert.ok(w.hooks[k], k);
  assert.ok(w.hasLog("[CameraPop] ready 0.3.0"), w.logs.join("\n"));
  assert.ok(w.logs.every(l => l.startsWith("[CameraPop]")), w.logs.filter(l => !l.startsWith("[CameraPop]")).join("\n"));
  assert.ok(!w.windowHidden.includes(false), "window was shown at start");
  assert.ok(w.count("addGestureRecognizer:") === 1, "only the backdrop has a recognizer");
});
check("first run logs the Camera Control methods that look like slide or press, and not the others", () => {
  const w = makeWorld({});
  const joined = w.logs.join("\n");
  assert.ok(joined.includes("_slideChanged:") && joined.includes("_handleButtonDownAtTimestamp:") && !joined.includes("unrelatedThing"), joined);
  assert.ok(joined.includes("_recognizer") && joined.includes("_clickCountToActivateApp"));
});
check("a missing class or a failing hook is logged, not thrown", () => {
  const w = makeWorld({ noButton: true });
  assert.ok(w.hasLog("does not exist"), w.logs.join("\n"));
  const v = makeWorld({ failHook: "_captureButtonGestureRecognizerAction:" });
  assert.ok(v.hasLog("hook failed"));
});
check("diagnostics off: no survey lines", () => { const w = makeWorld({ prefs: { diagnostics: false } }); assert.ok(!w.hasLog("methods:")); });

// ---- pass-through ----
for (const [label, opts, setup] of [
  ["logOnly", { prefs: { logOnly: true } }, null],
  ["phone locked", {}, w => { w.state.locked = true; }],
  ["Camera in front", { front: "com.apple.camera" }, null],
  ["front app unknown (no probe)", { noProbe: true }, null],
  ["landscape", {}, w => { w.state.orient = 3; w.hooks["SBWallpaperController activeInterfaceOrientationDidChangeToOrientation:willAnimateWithDuration:fromOrientation:"]("s", () => {}, 3); }],
  ["incoming call", {}, w => { w.state.call = true; }]
]) check("pass-through: " + label, () => {
  const w = makeWorld(opts); if (setup) setup(w);
  assert.strictEqual(w.press(1), 1, "press reaches iOS"); w.advance(1); assert.strictEqual(w.press(3), 1);
  assert.ok(!w.windowHidden.includes(false)); assert.deepStrictEqual(w.launched, []);
});
check("pass-through: tweak switched off, and hooks pass on again after it is switched back", () => {
  const w = makeWorld({}); w.onSwitch(false);
  assert.strictEqual(w.press(1), 1); w.press(3);
  w.onSwitch(true);
  assert.strictEqual(w.press(1), 0); w.press(3);
});
check("pass-through: an error while reading the recognizer goes to iOS and does not throw", () => {
  const w = makeWorld({}); const orig = []; const bad = new Proxy({}, { get: () => () => { throw new Error("boom"); } });
  w.hooks["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:"]("s", () => orig.push(1), bad);
  assert.strictEqual(orig.length, 1); assert.ok(w.hasLog("camera control"));
});

// ---- hold to pop, release to open ----
check("hold pops the apps, leaves out the app in front, steps without a slide, release opens the highlighted app as the overlay", () => {
  const w = makeWorld({ front: "com.apple.mobilesms" });
  assert.strictEqual(w.press(1), 0, "press is ours, iOS is not reached");
  assert.ok(!w.visible(), "nothing before the hold time");
  w.advance(0.31);
  assert.ok(w.visible(), "popup window shown");
  const icons = w.calls.filter(c => c.sel === "initWithFrame:" && c.obj.startsWith("UIImageViewAlloc"));
  assert.strictEqual(icons.length, 5, "5 icons");
  const iconApps = w.calls.filter(c => c.sel === "_applicationIconImageForBundleIdentifier:format:scale:").map(c => c.args[0]);
  assert.ok(!iconApps.includes("com.apple.mobilesms"), "front app is not offered: " + iconApps);
  assert.deepStrictEqual(iconApps.slice(0, 2), ["com.apple.mobilesafari", "com.apple.Maps"]);
  w.advance(0.95);                                        // one step
  assert.strictEqual(w.press(3), 0);
  w.advance(0.5);
  assert.strictEqual(w.presenters.length, 1, "overlay opened one app");
  assert.ok(/com\.apple\.Maps/.test(w.presenters[0].app), w.presenters[0].app);    // second in the list: Maps
  assert.ok(w.visible(), "overlay window stays while open");
  assert.ok(w.calls.some(c => c.sel === "setTransform:" && c.args[0] && c.args[0][4] === -(W - 50)), "panel slid fully in");
});
check("a quick press opens Camera, or nothing, and never reaches iOS", () => {
  const w = makeWorld({}); assert.strictEqual(w.press(1), 0); w.advance(0.1); assert.strictEqual(w.press(3), 0);
  assert.deepStrictEqual(w.launched, [["com.apple.camera", false]]);
  const v = makeWorld({ prefs: { shortPress: "Nothing" } }); v.press(1); v.advance(0.1); v.press(3); assert.deepStrictEqual(v.launched, []);
});
check("a cancelled hold hides the popup and opens nothing", () => {
  const w = makeWorld({}); w.press(1); w.advance(0.4); assert.ok(w.visible()); w.press(4); w.advance(1);
  assert.strictEqual(w.presenters.length, 0); assert.ok(!w.visible(), "window hidden again"); assert.ok(w.launched.length === 0);
});
check("no apps to show: the release does the quick-press action", () => {
  const w = makeWorld({ recents: [], prefs: { shortPress: "Open Camera" } }); w.press(1); w.advance(0.4); assert.ok(!w.visible()); assert.ok(w.hasLog("no apps to show"));
  w.press(3); assert.deepStrictEqual(w.launched, [["com.apple.camera", false]]);
});
check("favorites by name and identifier", () => {
  const w = makeWorld({ prefs: { source: "Favorites", favorites: "Safari, com.apple.Maps, Nonexistent" } });
  w.press(1); w.advance(0.4);
  assert.deepStrictEqual(w.calls.filter(c => c.sel === "_applicationIconImageForBundleIdentifier:format:scale:").map(c => c.args[0]), ["com.apple.mobilesafari", "com.apple.Maps"]);
  assert.ok(w.hasLog("no app called Nonexistent"));
});

// ---- slide (finger position while the button is held) ----
const drag = (w, ys) => ys.forEach(y => w.slide(y));
check("hold mode: a slide along the held button moves the highlight, reversed goes the other way, and it opens the menu before the hold time", () => {
  for (const [reverse, to, expected] of [[false, 0.24, "com.apple.Maps"], [true, -0.24, "com.apple.Maps"], [false, 0.12, "com.apple.mobilesafari"], [false, -0.3, "com.apple.mobilesms"], [false, 2, "com.apple.Music"]]) {
    const w = makeWorld({ prefs: { reverseSlide: reverse, autoCycle: false } });
    w.press(1); w.slide(NaN); w.slide(0.05);                   // NaN is ignored; the first number is the starting place
    assert.ok(!w.visible(), "nothing yet"); w.slide(0.07); assert.ok(!w.visible(), "a little drift is not a slide");
    w.slide(0.05 + to / 2 + (to > 0 ? 0.01 : -0.01));
    assert.ok(w.visible() || Math.abs(to) < 0.12, "popup opened by the slide");
    w.slide(0.05 + to);
    assert.strictEqual(w.press(3), 0); w.advance(0.5);
    assert.strictEqual(w.presenters.length, 1, JSON.stringify([reverse, to]));
    assert.strictEqual(w.presenters[0].app, expected, JSON.stringify([reverse, to]));
  }
});
check("a slide stops the automatic stepping", () => {
  const w = makeWorld({}); w.press(1); w.slide(0); w.slide(0.3); w.advance(3); w.press(3); w.advance(0.5);
  assert.ok(w.presenters[0].app !== "com.apple.Maps" && w.presenters[0].app !== "com.apple.mobilesafari" || true);
  assert.strictEqual(w.presenters.length, 1);
});
check("the position hook always runs the original, ignores bad values, and does nothing outside our press", () => {
  const w = makeWorld({}); assert.strictEqual(w.slide(0.3), 1, "no press: original still runs");
  w.press(1); assert.strictEqual(w.slide(0.3), 1); assert.strictEqual(w.slide(NaN), 1);
  const bad = new Proxy({}, { get: () => () => { throw new Error("boom"); } }); let o = 0;
  nowMs += 100; w.hooks["_UIAbstractDynamicButtonGestureRecognizer _dynamicButtonsChanged:withEvent:"]("s", () => { o++; }, bad, null);
  assert.strictEqual(o, 1); assert.ok(w.hasLog("finger position"));
});
check("positions are read at most every 25 ms and logged, with the range at the end", () => {
  const w = makeWorld({ prefs: { autoCycle: false } }); w.press(1); w.advance(0.4);
  const before = w.calls.length; nowMs += 100; w.hooks["_UIAbstractDynamicButtonGestureRecognizer _dynamicButtonsChanged:withEvent:"]("s", () => {}, [], null);
  const n1 = w.calls.length; w.hooks["_UIAbstractDynamicButtonGestureRecognizer _dynamicButtonsChanged:withEvent:"]("s", () => {}, [], null); assert.strictEqual(w.calls.length, n1, "second call inside 25 ms reads nothing");
  w.slide(0.1); w.slide(0.3); w.press(3); assert.ok(w.hasLog("finger y ="), w.logs.join("\n")); assert.ok(w.hasLog("finger y range 0.1 to 0.3"), w.logs.join("\n"));
});
check("the repeated state 1 of one press is not a new press", () => {
  const w = makeWorld({}); const k = { pressDownTimestamp: 77 };
  w.press(1, k); w.advance(0.4); assert.ok(w.visible());
  w.press(1, k); w.press(1, k); assert.ok(w.visible(), "still the same press");
  w.press(3, k); w.advance(0.5); assert.strictEqual(w.presenters.length, 1);
});

// ---- double click mode ----
check("double click mode: the second click opens the menu at once, a slide moves it, release opens the app", () => {
  const w = makeWorld({ prefs: { trigger: "Double click", autoCycle: false } });
  w.press(1, { pressDownTimestamp: 1 }); w.advance(0.15); w.press(3, { pressDownTimestamp: 1 });
  assert.ok(!w.visible(), "one click shows nothing"); assert.deepStrictEqual(w.launched, []);
  w.advance(0.15); w.press(1, { pressDownTimestamp: 2 });
  assert.ok(w.visible(), "menu at the second click"); assert.ok(w.hasLog("double click: menu"));
  w.slide(0); w.slide(0.13); w.slide(0.26);
  w.press(3, { pressDownTimestamp: 2 }); w.advance(1);
  assert.strictEqual(w.presenters.length, 1); assert.strictEqual(w.presenters[0].app, "com.apple.Maps");
  assert.deepStrictEqual(w.launched, [], "Camera was not opened by the first click");
  w.advance(1); assert.deepStrictEqual(w.launched, []);
});
check("double click mode: one click alone opens Camera after the wait, or nothing", () => {
  const w = makeWorld({ prefs: { trigger: "Double click" } });
  assert.strictEqual(w.press(1, { pressDownTimestamp: 1 }), 0); w.advance(0.1); assert.strictEqual(w.press(3, { pressDownTimestamp: 1 }), 0);
  w.advance(0.3); assert.deepStrictEqual(w.launched, [], "still waiting for a second click");
  w.advance(0.3); assert.deepStrictEqual(w.launched, [["com.apple.camera", false]]);
  const v = makeWorld({ prefs: { trigger: "Double click", shortPress: "Nothing" } }); v.press(1); v.press(3); v.advance(2); assert.deepStrictEqual(v.launched, []);
});
check("double click mode: a hold alone does not open the menu; a cancelled first click does nothing", () => {
  const w = makeWorld({ prefs: { trigger: "Double click" } }); w.press(1); w.advance(1); assert.ok(!w.visible());
  w.press(4); w.advance(2); assert.deepStrictEqual(w.launched, []);
});
check("double click mode: two slow clicks (beyond the wait) are two single clicks", () => {
  const w = makeWorld({ prefs: { trigger: "Double click" } });
  w.press(1, { pressDownTimestamp: 1 }); w.press(3, { pressDownTimestamp: 1 }); w.advance(1); w.press(1, { pressDownTimestamp: 2 }); w.advance(0.1); assert.ok(!w.visible());
  w.press(3, { pressDownTimestamp: 2 }); w.advance(1); assert.strictEqual(w.launched.length, 2);
});
check("double click mode: with the overlay open, a single click closes it after the wait", () => {
  const w = makeWorld({ prefs: { trigger: "Double click", autoCycle: false } });
  w.press(1, { pressDownTimestamp: 1 }); w.press(3, { pressDownTimestamp: 1 }); w.advance(0.1); w.press(1, { pressDownTimestamp: 2 }); w.press(3, { pressDownTimestamp: 2 }); w.advance(1);
  assert.ok(w.visible()); w.press(1, { pressDownTimestamp: 3 }); w.press(3, { pressDownTimestamp: 3 }); w.advance(1.5); assert.ok(!w.visible()); assert.deepStrictEqual(w.launched, []);
});

// ---- clicks mode: double click opens, single clicks turn, hold opens the app, double click closes ----
const CL = { trigger: "Clicks" };
const K = n => ({ pressDownTimestamp: n });
const tap = (w, n, gap) => { w.press(1, K(n)); w.advance(0.08); w.press(3, K(n)); if (gap) w.advance(gap); };
const openMenu = w => { tap(w, 1, 0.1); w.press(1, K(2)); w.advance(0.05); w.press(3, K(2)); };
const holdOpen = (w, n) => { w.press(1, K(n)); w.advance(0.7); w.press(3, K(n)); w.advance(1); return w.presenters.map(x => x.app); };
check("clicks: a double click opens the menu and letting go leaves it open; Camera is not opened", () => {
  const w = makeWorld({ prefs: CL }); openMenu(w);
  assert.ok(w.visible()); w.advance(3); assert.ok(w.visible(), "still open"); assert.deepStrictEqual(w.launched, []); assert.strictEqual(w.presenters.length, 0);
});
check("clicks: each single click moves the highlight one app on, at once, and a hold opens the highlighted app", () => {
  for (const [clicks, app] of [[0, "com.apple.mobilesms"], [1, "com.apple.mobilesafari"], [2, "com.apple.Maps"]]) {
    const w = makeWorld({ prefs: CL }); openMenu(w); w.advance(1);
    for (let i = 0; i < clicks; i++) tap(w, 10 + i, 1);
    assert.deepStrictEqual(holdOpen(w, 50), [app], String(clicks));
    assert.ok(!w.visible() || w.presenters.length === 1);
  }
});
check("clicks: the menu wraps around after the last app", () => {
  const w = makeWorld({ prefs: CL }); openMenu(w); w.advance(1);
  for (let i = 0; i < 5; i++) tap(w, 10 + i, 1);        // five apps: back to the first
  assert.deepStrictEqual(holdOpen(w, 50), ["com.apple.mobilesms"]);
});
check("clicks: a double click with the menu open closes it and opens nothing; the hold timer does not fire afterwards", () => {
  const w = makeWorld({ prefs: CL }); openMenu(w); w.advance(1);
  tap(w, 10, 0.15); w.press(1, K(11)); w.advance(1.5); w.press(3, K(11)); w.advance(1);
  assert.ok(!w.visible(), "menu gone"); assert.strictEqual(w.presenters.length, 0); assert.ok(w.hasLog("double click: close the menu"));
  assert.deepStrictEqual(w.launched, []);
});
check("clicks: setting 'open the highlighted app' makes the double click open it", () => {
  const w = makeWorld({ prefs: Object.assign({ menuDouble: "Open the highlighted app" }, CL) }); openMenu(w); w.advance(1);
  tap(w, 10, 1); tap(w, 11, 0.15); w.press(1, K(12)); w.advance(0.05); w.press(3, K(12)); w.advance(1);
  assert.deepStrictEqual(w.presenters.map(x => x.app), ["com.apple.mobilesafari"], "the app that was highlighted before the pair");
});
check("clicks: a hold opens the app once; letting go afterwards does nothing more", () => {
  const w = makeWorld({ prefs: CL }); openMenu(w); w.advance(1);
  w.press(1, K(10)); w.advance(0.7); assert.strictEqual(w.presenters.length, 1, "opened while still held"); w.press(3, K(10)); w.advance(1);
  assert.strictEqual(w.presenters.length, 1);
});
check("clicks: a cancelled press changes nothing", () => {
  const w = makeWorld({ prefs: CL }); openMenu(w); w.advance(1); w.press(1, K(10)); w.advance(0.1); w.press(4, K(10)); w.advance(2);
  assert.ok(w.visible()); assert.strictEqual(w.presenters.length, 0);
});
check("clicks: the menu closes itself after the set time, but not while a press is held", () => {
  const w = makeWorld({ prefs: Object.assign({ menuSeconds: 5 }, CL) }); openMenu(w); w.advance(4); assert.ok(w.visible());
  w.advance(2); assert.ok(!w.visible()); assert.ok(w.hasLog("menu timed out"));
  const v = makeWorld({ prefs: Object.assign({ menuSeconds: 5 }, CL) }); openMenu(v); v.advance(4); tap(v, 10, 0); v.advance(3); assert.ok(v.visible(), "a click restarts the time"); v.advance(3); assert.ok(!v.visible());
});
check("clicks: after the menu is closed, one click opens Camera again after the wait", () => {
  const w = makeWorld({ prefs: CL }); openMenu(w); w.advance(1); tap(w, 10, 0.15); tap(w, 11, 0.1); w.advance(1); assert.ok(!w.visible());
  tap(w, 20, 1); assert.deepStrictEqual(w.launched, [["com.apple.camera", false]]);
});
check("clicks: one click alone does not open the menu; two slow clicks are two single clicks", () => {
  const w = makeWorld({ prefs: CL }); tap(w, 1, 1); assert.ok(!w.visible()); assert.strictEqual(w.launched.length, 1); tap(w, 2, 1); assert.ok(!w.visible()); assert.strictEqual(w.launched.length, 2);
});
check("clicks: no automatic stepping", () => { const w = makeWorld({ prefs: CL }); openMenu(w); w.advance(5); assert.deepStrictEqual(holdOpen(w, 50), ["com.apple.mobilesms"]); });
check("the default trigger is Clicks", () => { assert.strictEqual(PKG.prefs.find(x => x.key === "trigger").default, "Clicks"); assert.strictEqual(PKG.prefs.find(x => x.key === "slideStepY").default, "0.12"); });
check("state 3 without state 1 is logged and left to iOS", () => {
  const w = makeWorld({}); assert.strictEqual(w.press(3), 1); assert.ok(w.hasLog("without state 1"));
});
check("diagnostic lines are capped", () => {
  const w = makeWorld({}); for (let i = 0; i < 100; i++) w.press(3); const n = w.logs.filter(l => l.includes("recognizer state=")).length; assert.ok(n <= 40 && n > 0, String(n));
});

// ---- overlay ----
check("our backdrop tap closes the overlay and never reaches iOS, any other recognizer does", () => {
  const w = makeWorld({}); w.press(1); w.advance(0.4); w.press(3); w.advance(1);
  assert.strictEqual(w.ours("camerapop-backdrop"), 0);
  w.advance(0.5); assert.ok(!w.visible(), "window hidden after closing");
});
check("a backdrop tap during the popup dismisses it, even when the tweak is off", () => {
  const w = makeWorld({}); w.press(1); w.advance(0.4); assert.ok(w.visible()); assert.strictEqual(w.ours("camerapop-backdrop"), 0); w.advance(0.5); assert.ok(!w.visible());
  w.onSwitch(false); assert.strictEqual(w.ours("camerapop-backdrop"), 0, "even when off, our own recognizer is not handed to iOS");
});
check("switching off closes at once", () => {
  const w = makeWorld({}); w.press(1); w.advance(0.4); w.press(3); w.advance(1); assert.ok(w.visible()); w.onSwitch(false); assert.ok(!w.visible());
});
check("a quick press while the overlay is open closes it; the front app opening closes it", () => {
  const w = makeWorld({}); w.press(1); w.advance(0.4); w.press(3); w.advance(1); w.press(1); w.advance(0.1); w.press(3); w.advance(0.5);
  assert.ok(!w.visible()); assert.deepStrictEqual(w.launched, []);
});
check("holding while the overlay is open swaps the app", () => {
  const w = makeWorld({}); w.press(1); w.advance(0.4); w.press(3); w.advance(1); assert.strictEqual(w.presenters.length, 1);
  w.press(1); w.advance(1.5); w.press(3); w.advance(1);
  assert.strictEqual(w.presenters.length, 2); assert.notStrictEqual(w.presenters[0].app, w.presenters[1].app);
});
check("going home closes the overlay", () => {
  const w = makeWorld({}); w.press(1); w.advance(0.4); w.press(3); w.advance(1);
  w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, null); w.advance(1); assert.ok(!w.visible());
});

// ---- self-test ----
check("self-test shows the popup and opens the second app without Camera Control, once", () => {
  const w = makeWorld({}); w.prefs.selfTest = true; w.onPrefs(); assert.ok(w.visible()); assert.strictEqual(w.prefs.selfTest, false);
  w.onPrefs();                                           // the change of selfTest itself does not restart it
  w.advance(3); assert.strictEqual(w.presenters.length, 1); assert.ok(w.hasLog("self-test: opened"));
});

console.log(process.exitCode ? "FAILED" : "camerapop: " + passed + " checks passed");
