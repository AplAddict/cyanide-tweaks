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
  const calls = [], logs = [], timers = [], hooks = {}, prefs = Object.assign({}, defaults(), opts.prefs || {});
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
  const world = { calls, logs, hooks, prefs, state: { locked: false, orient: 1, call: false }, hosted: [], launched: [], systemAdded: [], windowHidden: [], presenters: [] };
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
    _UISystemGestureManager: opts.noSystem ? null : fake("_UISystemGestureManagerClass", { __responds: ["sharedInstance"], sharedInstance: () => fake("sysmgr", { "addGestureRecognizer:toDisplayWithIdentity:": (g, id) => { world.systemAdded.push(g); } }) }),
    SBCaptureHardwareButton: opts.noButton ? null : fake("SBCaptureHardwareButtonClass", {
      alloc: () => fake("targetobj"),
      _shortMethodDescription: () => "- (void)_captureButtonGestureRecognizerAction:(id)a;"
    })
  };
  // Every other class: a fake whose alloc gives fakes. Gesture recognizers are remembered.
  const recognizers = [];
  const generic = n => fake(n, {
    alloc: () => fake(n + "Alloc", {
      "initWithTarget:action:": (t, a) => { const rec = { g: null, a, name: null }; rec.g = fake("recognizer:" + n, { "setName:": nm => { rec.name = nm; } }); recognizers.push(rec); return rec.g; }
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
  world.ours = name => { const rec = recognizers.find(r => r.name === name); const o = fake("ours", { name: name, state: 3 }); const before = origCalls; action("self", () => { origCalls++; }, o); return origCalls - before; };
  world.touch = (name, state, x, y) => { const o = fake("ours", { name: name, state: state, "locationInView:": () => [x === undefined ? 0 : x, y === undefined ? 400 : y] }); const before = origCalls; action("self", () => { origCalls++; }, o); return origCalls - before; };
  world.frames = () => calls.filter(c => c.sel === "initWithFrame:" && Array.isArray(c.args[0])).map(c => c.args[0]);
  world.visible = () => world.windowHidden.length && world.windowHidden[world.windowHidden.length - 1] === false;
  world.count = (s) => calls.filter(c => c.sel === s).length;
  world.hasLog = s => logs.some(l => l.includes(s));
  return world;
}
function defaults() {
  const d = {};
  for (const p of PKG.prefs) if (p.key) d[p.key] = p.default;
  return d;
}
function check(name, f) { try { f(); passed++; } catch (e) { console.log("FAIL " + name + "\n  " + e.stack.split("\n").slice(0, 5).join("\n  ")); process.exitCode = 1; } }


const K = n => ({ pressDownTimestamp: n });
const tap = (w, n, gap) => { w.press(1, K(n)); w.advance(0.08); w.press(3, K(n)); if (gap) w.advance(gap); };
const openMenu = w => { tap(w, 1, 0.1); w.press(1, K(2)); w.advance(0.05); w.press(3, K(2)); };
const holdOpen = (w, n) => { w.press(1, K(n)); w.advance(0.9); w.press(3, K(n)); w.advance(1); return w.presenters.map(x => x.app); };

// ---- package ----
check("package has the requested id, version and credits", () => {
  assert.strictEqual(PKG.id, "izip.camera-pop"); assert.strictEqual(PKG.version, "0.6.1");
  for (const w of ["PullOver Pro", "Jond_ie", "c1d3r", "GPL-3.0"]) assert.ok(PKG.description.includes(w) || PKG.author.includes(w), w);
  assert.ok(fs.existsSync(path.join(DIR, "LICENSE")) && /GNU GENERAL PUBLIC LICENSE/.test(fs.readFileSync(path.join(DIR, "LICENSE"), "utf8")));
  assert.ok(/GPL-3\.0/.test(SRC.slice(0, 1200)) && /c1d3r/.test(SRC.slice(0, 1200)) && /Jond_ie/.test(SRC.slice(0, 1200)));
  const keys = PKG.prefs.filter(p => p.key).map(p => p.key); assert.strictEqual(new Set(keys).size, keys.length);
});
check("no webhook or secret value is in the tweak", () => { assert.ok(!/discord(app)?\.com\/api\/webhooks|hooks\.slack|https?:\/\/[^\s"']*token/i.test(SRC + JSON.stringify(PKG))); });
check("no slide, diagnostics or self-test code or settings are left", () => {
  assert.ok(!/_dynamicButtons|translationInView|selfTest|diagnostics|logOnly|autoCycle|slideStep|reverseSlide|holdDelay|stepSeconds|"trigger"/.test(SRC + JSON.stringify(PKG)));
  assert.deepStrictEqual(PKG.prefs.filter(p => p.key).map(p => p.key), ["source", "count", "favorites", "doubleTime", "closeTime", "openHold", "menuDouble", "shortPress", "tapIcons", "edge", "edgeHold", "haptics", "closeOnHome"]);
});

// ---- start ----
check("starts with nothing on screen, hooks the Camera Control action and logs one line", () => {
  const w = makeWorld({});
  assert.ok(w.hooks["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:"] && w.hooks["SpringBoard frontDisplayDidChange:"]);
  assert.deepStrictEqual(w.logs, ["[CameraPop] ready 0.6.1"]);
  assert.ok(!w.windowHidden.includes(false), "window was shown at start");
  assert.deepStrictEqual(w.recognizers.map(r => r.name), ["camerapop-edge:L", "camerapop-edge:R", "camerapop-backdrop", "camerapop-edge:S"], "the backdrop, the two (hidden) edge strips and the system hold");
});
check("a missing class or a failing hook is logged, not thrown", () => {
  const w = makeWorld({ noButton: true });
  assert.ok(w.hasLog("does not exist"), w.logs.join("\n"));
  const v = makeWorld({ failHook: "_captureButtonGestureRecognizerAction:" });
  assert.ok(v.hasLog("hook failed"));
});
check("a normal session logs nothing beyond the start line", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1); tap(w, 10, 1); holdOpen(w, 50); w.advance(2);
  assert.deepStrictEqual(w.logs.filter(l => !l.includes("no keyboard for")), ["[CameraPop] ready 0.6.1"], w.logs.join(" || "));   // (the fake has no keyboard focus method)
});

// ---- pass-through ----
for (const [label, opts, setup] of [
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
check("pass-through: tweak switched off, and ours again after it is switched back", () => {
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

// ---- clicks: double click opens, single clicks turn, hold opens the app, double click closes ----
check("a double click pops the apps (not the app in front); letting go leaves the menu open and Camera is not opened", () => {
  const w = makeWorld({ front: "com.apple.mobilesms" }); openMenu(w);
  assert.ok(w.visible()); w.advance(3); assert.ok(w.visible(), "still open"); assert.deepStrictEqual(w.launched, []); assert.strictEqual(w.presenters.length, 0);
  const iconApps = w.calls.filter(c => c.sel === "_applicationIconImageForBundleIdentifier:format:scale:").map(c => c.args[0]);
  assert.strictEqual(iconApps.length, 5); assert.ok(!iconApps.includes("com.apple.mobilesms"), String(iconApps));
  assert.deepStrictEqual(iconApps.slice(0, 2), ["com.apple.mobilesafari", "com.apple.Maps"]);
});
check("each single click moves the highlight one app on at once, and a hold opens the highlighted app as the overlay", () => {
  for (const [clicks, app] of [[0, "com.apple.mobilesafari"], [1, "com.apple.Maps"], [2, "com.apple.mobilenotes"]]) {
    const w = makeWorld({ front: "com.apple.mobilesms" }); openMenu(w); w.advance(1);
    for (let i = 0; i < clicks; i++) tap(w, 10 + i, 1);
    assert.deepStrictEqual(holdOpen(w, 50), [app], String(clicks));
    assert.ok(w.visible(), "overlay window stays while open");
    assert.ok(w.calls.some(c => c.sel === "setTransform:" && c.args[0] && c.args[0][4] === -(W - 50)), "panel slid fully in");
  }
});
check("the menu wraps around after the last app", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1);
  for (let i = 0; i < 5; i++) tap(w, 10 + i, 1);        // five apps: back to the first
  assert.deepStrictEqual(holdOpen(w, 50), ["com.apple.mobilesms"]);
});
check("a double click with the menu open closes it and opens nothing; the hold timer does not fire afterwards", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1);
  tap(w, 10, 0.15); w.press(1, K(11)); w.advance(1.5); w.press(3, K(11)); w.advance(1);
  assert.ok(!w.visible(), "menu gone"); assert.strictEqual(w.presenters.length, 0); assert.deepStrictEqual(w.launched, []);
});
check("clicking through the apps quickly (0.4 s between clicks) moves the highlight and does not close the menu", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1);
  tap(w, 10, 0.4); tap(w, 11, 0.4); tap(w, 12, 0.4); assert.ok(w.visible(), "still open");
  assert.deepStrictEqual(holdOpen(w, 50), ["com.apple.mobilenotes"]);
});
check("a click held for 0.6 s moves on and does not open an app", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1); w.press(1, K(10)); w.advance(0.6); w.press(3, K(10)); w.advance(1); assert.strictEqual(w.presenters.length, 0); assert.ok(w.visible());
});
check("setting 'open the highlighted app': the double click opens the app that was highlighted before the pair", () => {
  const w = makeWorld({ prefs: { menuDouble: "Open the highlighted app" } }); openMenu(w); w.advance(1);
  tap(w, 10, 1); tap(w, 11, 0.15); w.press(1, K(12)); w.advance(0.05); w.press(3, K(12)); w.advance(1);
  assert.deepStrictEqual(w.presenters.map(x => x.app), ["com.apple.mobilesafari"]);
});
check("a hold opens the app once; letting go afterwards does nothing more", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1);
  w.press(1, K(10)); w.advance(0.5); assert.strictEqual(w.presenters.length, 0, "not yet"); w.advance(0.3); assert.strictEqual(w.presenters.length, 1, "opened while still held"); w.press(3, K(10)); w.advance(1);
  assert.strictEqual(w.presenters.length, 1);
});
check("a cancelled press changes nothing", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1); w.press(1, K(10)); w.advance(0.1); w.press(4, K(10)); w.advance(2);
  assert.ok(w.visible()); assert.strictEqual(w.presenters.length, 0);
});
check("the repeated state 1 of one press is not a new press", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1);
  w.press(1, K(10)); w.press(1, K(10)); w.press(1, K(10)); w.advance(0.9); w.press(3, K(10)); w.advance(1);
  assert.strictEqual(w.presenters.length, 1);
});
check("the menu closes itself after 20 seconds, and a click restarts the time", () => {
  const w = makeWorld({}); openMenu(w); w.advance(19); assert.ok(w.visible()); w.advance(2); assert.ok(!w.visible());
  const v = makeWorld({}); openMenu(v); v.advance(15); tap(v, 10, 0); v.advance(15); assert.ok(v.visible(), "a click restarts the time"); v.advance(6); assert.ok(!v.visible());
});
check("after the menu is closed, one click opens Camera again after the wait", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1); tap(w, 10, 0.15); tap(w, 11, 0.1); w.advance(1); assert.ok(!w.visible());
  tap(w, 20, 1); assert.deepStrictEqual(w.launched, [["com.apple.camera", false]]);
});
check("one click alone opens Camera after the wait (never the menu), or nothing by setting; two slow clicks are two single clicks", () => {
  const w = makeWorld({}); assert.strictEqual(w.press(1, K(1)), 0); w.advance(0.1); assert.strictEqual(w.press(3, K(1)), 0);
  w.advance(0.3); assert.deepStrictEqual(w.launched, [], "still waiting for a second click"); w.advance(0.3); assert.deepStrictEqual(w.launched, [["com.apple.camera", false]]);
  assert.ok(!w.visible()); tap(w, 2, 1); assert.strictEqual(w.launched.length, 2); assert.ok(!w.visible());
  const v = makeWorld({ prefs: { shortPress: "Nothing" } }); tap(v, 1, 2); assert.deepStrictEqual(v.launched, []);
});
check("a hold alone, or a cancelled first click, does not open the menu", () => {
  const w = makeWorld({}); w.press(1); w.advance(1); assert.ok(!w.visible()); w.press(3); w.advance(1);
  const v = makeWorld({}); v.press(1); v.press(4); v.advance(2); assert.deepStrictEqual(v.launched, []); assert.ok(!v.visible());
});
check("no apps to show: the second click does the single-click action", () => {
  const w = makeWorld({ recents: [] }); tap(w, 1, 0.1); w.press(1, K(2)); w.advance(0.05); w.press(3, K(2)); assert.ok(!w.visible()); assert.ok(w.hasLog("no apps to show"));
  assert.deepStrictEqual(w.launched, [["com.apple.camera", false]]);
});
check("favorites by name and identifier", () => {
  const w = makeWorld({ prefs: { source: "Favorites", favorites: "Safari, com.apple.Maps, Nonexistent" } }); openMenu(w);
  assert.deepStrictEqual(w.calls.filter(c => c.sel === "_applicationIconImageForBundleIdentifier:format:scale:").map(c => c.args[0]), ["com.apple.mobilesafari", "com.apple.Maps"]);
  assert.ok(w.hasLog("no app called Nonexistent"));
});

// ---- overlay ----
const overlay = w => { openMenu(w); w.advance(1); holdOpen(w, 50); };
check("our backdrop tap closes the overlay and the menu and never reaches iOS", () => {
  const w = makeWorld({}); overlay(w); assert.strictEqual(w.ours("camerapop-backdrop"), 0); w.advance(0.5); assert.ok(!w.visible(), "window hidden after closing");
  const v = makeWorld({}); openMenu(v); assert.ok(v.visible()); assert.strictEqual(v.ours("camerapop-backdrop"), 0); v.advance(0.5); assert.ok(!v.visible());
  v.onSwitch(false); assert.strictEqual(v.ours("camerapop-backdrop"), 0, "even when off, our own recognizer is not handed to iOS");
});
check("switching off closes at once", () => { const w = makeWorld({}); overlay(w); assert.ok(w.visible()); w.onSwitch(false); assert.ok(!w.visible()); });
check("a single click while the overlay is open closes it after the wait", () => {
  const w = makeWorld({}); overlay(w); tap(w, 60, 1); assert.ok(!w.visible()); assert.deepStrictEqual(w.launched, []);
});
check("the front app opening, or going home, closes the overlay", () => {
  const w = makeWorld({}); overlay(w); w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, null); w.advance(1); assert.ok(!w.visible());
});
check("opening the menu over the overlay and holding swaps the app", () => {
  const w = makeWorld({}); overlay(w); assert.strictEqual(w.presenters.length, 1);
  openMenu(w); w.advance(1); tap(w, 70, 1); holdOpen(w, 80); assert.strictEqual(w.presenters.length, 2); assert.notStrictEqual(w.presenters[0].app, w.presenters[1].app);
});

// ---- tapping an icon, and the edge hold ----
const popupAt = w => w.frames().filter(f => f[2] === 72 && f[3] === 5 * 58).map(f => f[0]);
const popupY = w => w.frames().filter(f => f[2] === 72 && f[3] === 5 * 58).map(f => f[1]);
check("tapping an icon in the menu opens that app; the hold of a Camera Control click does not open a second", () => {
  const w = makeWorld({ front: "com.apple.mobilesms" }); openMenu(w); w.advance(1);
  assert.ok(w.recognizers.some(r => r.name === "camerapop-icon:4"), "one tap recognizer per app");
  w.press(1, K(9)); w.advance(0.2); assert.strictEqual(w.touch("camerapop-icon:2", 3), 0, "never reaches iOS"); w.advance(1); w.press(3, K(9)); w.advance(1);
  assert.deepStrictEqual(w.presenters.map(x => x.app), ["com.apple.mobilenotes"]); assert.ok(w.visible());
});
check("a tap that did not end, or after the menu went, opens nothing", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1); w.touch("camerapop-icon:1", 2); assert.strictEqual(w.presenters.length, 0);
  w.touch("camerapop-backdrop", 3); w.advance(1); w.touch("camerapop-icon:1", 3); w.advance(1); assert.strictEqual(w.presenters.length, 0);
});
check("setting tapIcons off: the icons take no taps", () => {
  const w = makeWorld({ prefs: { tapIcons: false } }); openMenu(w); w.advance(1);
  assert.ok(!w.recognizers.some(r => String(r.name).startsWith("camerapop-icon:"))); w.touch("camerapop-icon:1", 3); assert.strictEqual(w.presenters.length, 0);
});
check("edge hold is off by default: nothing is on screen, no strip takes touches", () => {
  const w = makeWorld({}); w.advance(2); assert.ok(!w.windowHidden.includes(false));
  assert.strictEqual(w.touch("camerapop-edge:R", 1, 430), 0); w.touch("camerapop-edge:R", 2, 380); assert.ok(!w.visible());
});
check("edge hold on the right: a hold does nothing, a pull inward brings the menu out at the right, letting go leaves it", () => {
  const w = makeWorld({ front: null, prefs: { edge: "Right" } }); assert.ok(w.visible(), "the window is there for the strip");
  w.touch("camerapop-edge:R", 1, 432); w.touch("camerapop-edge:R", 2, 425); assert.deepStrictEqual(popupAt(w), []);
  w.touch("camerapop-edge:R", 2, 390); assert.deepStrictEqual(popupAt(w), [W - 72]);
  w.touch("camerapop-edge:R", 2, 300); w.touch("camerapop-edge:R", 3, 300); w.advance(2); assert.strictEqual(popupAt(w).length, 1, "shown once"); assert.ok(w.visible());
  w.touch("camerapop-icon:1", 3); w.advance(1); assert.strictEqual(w.presenters.length, 1); assert.ok(w.presenters[0].app !== "com.apple.camera");
});
check("the edge strips run along both sides, nearly the whole height, and the menu comes out at the height of the finger", () => {
  const w = makeWorld({ front: null, prefs: { edge: "Both" } });
  const strips = w.frames().filter(f => f[2] === 48).sort((a, b) => a[0] - b[0]);
  assert.deepStrictEqual(strips.map(f => f[0]), [0, W - 48]); assert.ok(strips.every(f => f[1] <= H * 0.06 && f[1] + f[3] >= H * 0.94), JSON.stringify(strips));
  for (const [y, want] of [[150, 70], [500, 500 - 145], [900, H - 70 - 290]]) {
    const v = makeWorld({ front: null, prefs: { edge: "Right" } }); v.touch("camerapop-edge:R", 1, 430, y); v.touch("camerapop-edge:R", 2, 380, y);
    assert.deepStrictEqual(popupY(v), [want], "finger at " + y);
  }
  const c = makeWorld({}); openMenu(c); assert.ok(Math.abs(popupY(c)[0] - (H * 0.66 - 145)) < 0.01, "Camera Control keeps its place");
});
check("edge hold on the left brings the same menu out at the left", () => {
  const w = makeWorld({ front: null, prefs: { edge: "Left" } });
  w.touch("camerapop-edge:L", 1, 6); w.touch("camerapop-edge:L", 2, 60); assert.deepStrictEqual(popupAt(w), [0]);
});
check("edge hold: let go before the pull, or cancelled, shows nothing; the menu is one at a time", () => {
  const w = makeWorld({ front: null, prefs: { edge: "Both" } });
  w.touch("camerapop-edge:R", 1, 432); w.touch("camerapop-edge:R", 2, 410); w.touch("camerapop-edge:R", 3, 410); w.touch("camerapop-edge:R", 2, 300); assert.deepStrictEqual(popupAt(w), []);
  w.touch("camerapop-edge:L", 1, 6); w.touch("camerapop-edge:L", 4, 90); w.touch("camerapop-edge:L", 2, 90); assert.deepStrictEqual(popupAt(w), []);
  w.touch("camerapop-edge:R", 1, 432); w.touch("camerapop-edge:R", 2, 380); w.touch("camerapop-edge:R", 3, 380);
  w.touch("camerapop-edge:L", 1, 6); w.touch("camerapop-edge:L", 2, 90); assert.strictEqual(popupAt(w).length, 1);
});
check("edge hold is left alone when locked, landscape, in a call or with Camera in front", () => {
  for (const [label, opts, setup] of [["locked", {}, w => { w.state.locked = true; }], ["call", {}, w => { w.state.call = true; }], ["camera", { front: "com.apple.camera" }, null]]) {
    const w = makeWorld(Object.assign({ prefs: { edge: "Right" } }, opts)); if (setup) setup(w);
    w.touch("camerapop-edge:S", 1, 432); w.touch("camerapop-edge:S", 2, 380); assert.deepStrictEqual(popupAt(w), [], label);
  }
  const w = makeWorld({ front: null, prefs: { edge: "Right" } }); w.state.orient = 3; w.hooks["SBWallpaperController activeInterfaceOrientationDidChangeToOrientation:willAnimateWithDuration:fromOrientation:"]("s", () => {}, 3);
  assert.ok(!w.visible(), "no strip in landscape"); w.touch("camerapop-edge:R", 1, 432); w.touch("camerapop-edge:R", 2, 380); assert.deepStrictEqual(popupAt(w), []);
});
check("turning the edge setting on and off, or the tweak off, takes the strips away", () => {
  const w = makeWorld({ front: null }); assert.ok(!w.visible());
  w.prefs.edge = "Right"; w.onPrefs(); assert.ok(w.visible());
  w.prefs.edge = "Off"; w.onPrefs(); assert.ok(!w.visible());
  w.prefs.edge = "Right"; w.onPrefs(); w.onSwitch(false); assert.ok(!w.visible());
});

// ---- the edge hold inside an app (the system gesture layer) ----
const sysOn = w => { const c = w.calls.filter(x => x.obj.startsWith("recognizer:UILongPress") && x.sel === "setEnabled:"); return c.length ? c[c.length - 1].args[0] : null; };
check("the system hold is added once, takes nothing from the app, and is off until the setting is on", () => {
  const w = makeWorld({}); assert.strictEqual(w.systemAdded.length, 1);
  const c = w.calls.filter(x => x.obj.startsWith("recognizer:UILongPress"));
  for (const sel of ["setCancelsTouchesInView:", "setDelaysTouchesBegan:", "setDelaysTouchesEnded:"]) assert.ok(c.some(x => x.sel === sel && x.args[0] === false), sel);
  assert.ok(c.some(x => x.sel === "setAllowableMovement:" && x.args[0] <= 20), "a still hold only");
  assert.strictEqual(sysOn(w), false); assert.ok(!w.visible(), "no window of ours");
  w.prefs.edge = "Right"; w.onPrefs(); assert.strictEqual(sysOn(w), true); assert.ok(!w.visible(), "still no window: nothing of ours takes touches in an app");
  w.prefs.edge = "Off"; w.onPrefs(); assert.strictEqual(sysOn(w), false);
});
check("in an app: a hold at the right edge, then a pull inward, brings the menu out there at the height of the finger", () => {
  const w = makeWorld({ prefs: { edge: "Right" } });
  assert.strictEqual(w.touch("camerapop-edge:S", 1, 430, 520), 0, "never reaches iOS"); w.touch("camerapop-edge:S", 2, 420, 520); assert.deepStrictEqual(popupAt(w), []);
  w.touch("camerapop-edge:S", 2, 370, 540); assert.deepStrictEqual(popupAt(w), [W - 72]); assert.deepStrictEqual(popupY(w), [540 - 145]);
  w.touch("camerapop-edge:S", 2, 300, 540); w.touch("camerapop-edge:S", 3, 300, 540); assert.strictEqual(popupAt(w).length, 1, "once"); assert.ok(w.visible());
  w.touch("camerapop-icon:0", 3); w.advance(1); assert.strictEqual(w.presenters.length, 1);
});
check("in an app: the left edge brings it out on the left; a hold elsewhere, or at an edge not chosen, does nothing and logs at most three lines", () => {
  const w = makeWorld({ prefs: { edge: "Left" } });
  w.touch("camerapop-edge:S", 1, 8, 400); w.touch("camerapop-edge:S", 2, 70, 400); assert.deepStrictEqual(popupAt(w), [0]);
  const v = makeWorld({ prefs: { edge: "Left" } });
  for (const x of [220, 430, 200, 100, 215]) { v.touch("camerapop-edge:S", 1, x, 400); v.touch("camerapop-edge:S", 2, x - 200, 400); v.touch("camerapop-edge:S", 3, x, 400); }
  assert.deepStrictEqual(popupAt(v), []); assert.strictEqual(v.logs.filter(l => l.includes("not at a chosen edge")).length, 3);
  const u = makeWorld({ prefs: { edge: "Right" } }); u.touch("camerapop-edge:S", 1, 430, 20); u.touch("camerapop-edge:S", 2, 330, 20); assert.deepStrictEqual(popupAt(u), [], "too high on the screen");
});
check("in an app: pulling before the hold is recognized, a cancelled hold and a hold that stays still show nothing", () => {
  const w = makeWorld({ prefs: { edge: "Right" } });
  w.touch("camerapop-edge:S", 2, 300, 400); assert.deepStrictEqual(popupAt(w), []);
  w.touch("camerapop-edge:S", 1, 430, 400); w.touch("camerapop-edge:S", 4, 430, 400); w.touch("camerapop-edge:S", 2, 300, 400); assert.deepStrictEqual(popupAt(w), []);
  w.touch("camerapop-edge:S", 1, 430, 400); w.touch("camerapop-edge:S", 2, 428, 400); w.touch("camerapop-edge:S", 3, 428, 400); assert.deepStrictEqual(popupAt(w), []);
});
check("on the Home Screen the system hold stands down (the strip takes it); switching between them follows the front app", () => {
  const w = makeWorld({ front: null, prefs: { edge: "Right" } });
  assert.strictEqual(sysOn(w), false); assert.ok(w.visible(), "strip on the Home Screen");
  w.touch("camerapop-edge:S", 1, 430, 400); w.touch("camerapop-edge:S", 2, 330, 400); assert.deepStrictEqual(popupAt(w), []);
  w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, { __responds: ["bundleIdentifier"], bundleIdentifier: () => "com.apple.mobilesafari", call: () => true, respondsToSelector: () => true });
  assert.strictEqual(sysOn(w), true); assert.ok(!w.visible(), "no strip in an app");
});
check("no system gesture manager: one log line, the Home Screen strip still works", () => {
  const w = makeWorld({ noSystem: true, front: null, prefs: { edge: "Right" } });
  assert.ok(w.hasLog("no system gesture manager")); assert.ok(w.visible());
  w.touch("camerapop-edge:R", 1, 430, 400); w.touch("camerapop-edge:R", 2, 380, 400); assert.strictEqual(popupAt(w).length, 1);
});

check("sliding the finger over the icons after the pull: the icon under it grows and its name follows; away from the menu nothing changes", () => {
  const w = makeWorld({ front: "com.apple.mobilesms", prefs: { edge: "Right" } });
  const label = () => { const c = w.calls.filter(x => x.sel === "setText:"); return c.length ? c[c.length - 1].args[0] : null; };
  const grown = () => w.calls.filter(x => x.sel === "setTransform:" && x.args[0] && x.args[0][0] === 1.3).length;
  w.touch("camerapop-edge:S", 1, 430, 500); w.touch("camerapop-edge:S", 2, 380, 500);
  const top = popupY(w)[0]; assert.strictEqual(label(), "Safari"); const g0 = grown();
  w.touch("camerapop-edge:S", 2, 400, top + 58 * 3 + 20); assert.strictEqual(label(), "Music"); assert.strictEqual(grown(), g0 + 1, "one icon grows");
  w.touch("camerapop-edge:S", 2, 400, top + 58 * 3 + 40); assert.strictEqual(grown(), g0 + 1, "same icon: nothing more");
  w.touch("camerapop-edge:S", 2, 150, top + 58 * 1 + 20); assert.strictEqual(label(), "Music", "finger away from the menu");
  w.touch("camerapop-edge:S", 2, 400, top + 58 * 1 + 20); assert.strictEqual(label(), "Maps");
  w.touch("camerapop-edge:S", 2, 400, top - 30); w.touch("camerapop-edge:S", 2, 400, top + 58 * 5 + 5); assert.strictEqual(label(), "Maps", "above and below the list");
  w.touch("camerapop-edge:S", 3, 400, top + 58 * 1 + 20); w.advance(1); assert.strictEqual(w.presenters.length, 0, "letting go opens nothing"); assert.ok(w.visible());
  w.touch("camerapop-icon:1", 3); w.advance(1); assert.strictEqual(w.presenters.length, 1);
});
check("the strip on the Home Screen slides over the icons the same way", () => {
  const w = makeWorld({ front: null, prefs: { edge: "Left" } });
  const label = () => { const c = w.calls.filter(x => x.sel === "setText:"); return c.length ? c[c.length - 1].args[0] : null; };
  w.touch("camerapop-edge:L", 1, 6, 500); w.touch("camerapop-edge:L", 2, 60, 500); const top = popupY(w)[0];
  w.touch("camerapop-edge:L", 2, 40, top + 58 * 2 + 10); assert.strictEqual(label(), "Maps");
});

console.log(process.exitCode ? "FAILED" : "camerapop: " + passed + " checks passed");

