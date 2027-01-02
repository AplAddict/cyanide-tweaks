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
  const calls = [], logs = [], logTimes = [], timers = [], hooks = {}, prefs = Object.assign({}, defaults(), opts.prefs || {});
  let clock = 0, seq = 0, active = true;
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
  const world = { calls, logs, logTimes, hooks, prefs, strips: [], gone: [], state: { locked: false, orient: 1, call: false }, hosted: [], launched: [], systemAdded: [], windowHidden: [], presenters: [] };
  const sceneFor = app => fake("scene:" + app, {
    isValid: true, contentState: 2, contentState_: 2,
    settings: () => fake("settings", { isForeground: false, mutableCopy: () => fake("msettings") }),
    "updateSettings:withTransitionContext:": () => {
      const last = calls.filter(c => c.sel === "setForeground:").at(-1);
      if (last && last.args[0] === false && opts.failSceneBackground > 0) { opts.failSceneBackground--; throw new Error("background failed"); }
    },
    uiPresentationManager: () => fake("uipm", { "createPresenterWithIdentifier:": id => { world.presenters.push({ app, id }); return fake("presenter", Object.assign({
      presentationView: () => fake("pview", { __responds: ["setCurrentPresentationContext:"] }),
      presentationContext: () => fake("ctx", { mutableCopy: () => fake("mctx") }),
      invalidate: () => { if (opts.onInvalidate) opts.onInvalidate(world); if ((opts.presenterThrows || []).includes("invalidate")) throw new Error("boom invalidate"); }
    }, (opts.presenterThrows || []).filter(m => m !== "invalidate").reduce((o, m) => { o[m] = () => { throw new Error("boom " + m); }; return o; }, {}))); } })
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
    _UISystemGestureManager: opts.noSystem ? null : fake("_UISystemGestureManagerClass", { __responds: ["sharedInstance"], sharedInstance: () => fake("sysmgr", opts.noAdd ? {} : { "addGestureRecognizer:toDisplayWithIdentity:": (g, id) => { world.systemAdded.push(g); } }) }),
    UIScreen: fake("UIScreenClass", { mainScreen: () => fake("mainscreen", { displayIdentity: () => fake("displayid") }) }),
    SBCaptureHardwareButton: opts.noButton ? null : fake("SBCaptureHardwareButtonClass", {
      alloc: () => fake("targetobj"),
      _shortMethodDescription: () => "- (void)_captureButtonGestureRecognizerAction:(id)a;"
    })
  };
  // Every other class: a fake whose alloc gives fakes. Gesture recognizers are remembered; like UIKit, one that is switched off
  // gets no touches and is cancelled if it was in the middle of a gesture. The views of the edge strips remember if they are hidden.
  const recognizers = [];
  const generic = n => opts.missing && opts.missing.includes(n) ? null : fake(n, {
    alloc: () => fake(n + "Alloc", {
      "initWithTarget:action:": (t, a) => {
        const rec = { g: null, a, name: null, enabled: true, live: false };
        rec.g = fake("recognizer:" + n, { "setName:": nm => { rec.name = nm; }, "setEnabled:": v => { rec.enabled = !!v; if (!rec.enabled && rec.live) { rec.live = false; world.deliver(rec, 4); } } });
        recognizers.push(rec); return rec.g;
      },
      "initWithFrame:": f => { const st = Array.isArray(f) && f[2] === 48 ? { x: f[0], hidden: false } : null; if (st) world.strips.push(st); return fake(n + "View", { "setHidden:": v => { if (st) st.hidden = !!v; } }); }
    })
  });
  world.recognizers = recognizers;
  const app = fake("app", {
    windowSceneManager: () => fake("wsm", { embeddedDisplayWindowScene: () => fake("dscene", { screen: () => fake("screen", { bounds: () => [0, 0, W, H] }) }) }),
    activeInterfaceOrientation: () => { if (world.state.throwOrient) throw new Error("orientation unavailable"); return world.state.orient; },
    keyboardFocusController: () => opts.keyboard ? fake("kfc", { "deferFromSBWindowScene:toTarget:lockReason:": () => fake("lock", opts.keyboardLockThrows ? { invalidate: () => { throw new Error("focus release"); } } : {}), inputUISceneController: () => fake("isc", { hostingWindow: () => fake("kwin", { layer: () => fake("klayer") }) }) }) : fake("kfc0"),
    __responds: opts.noProbe ? ["captureHardwareButton"] : ["_accessibilityFrontMostApplication", "captureHardwareButton"],
    _accessibilityFrontMostApplication: () => frontState.app ? fake("front", opts.frontWeird ? {} : { __responds: ["bundleIdentifier"], bundleIdentifier: () => frontState.app }) : null,
    captureHardwareButton: () => fake("capbtn", { _ivarDescription: () => "_recognizer (id)\n_clicks (int)\n_other", "valueForKey:": () => 1 }),
    "launchApplicationWithIdentifier:suspended:": (id, s) => { world.launched.push([id, s]); return true; },
    sceneManager: () => fake("scenemgr", { "externalApplicationSceneHandlesForBundleIdentifiers:": () => fake("handles", { allObjects: () => [] }) })
  });
  world.setFront = id => { frontState.app = id; };
  const env = {
    cls: n => (n in classes ? classes[n] : generic(n)),
    pref: k => { if (opts.failDetailPref && k === "detailLog") throw new Error("bad verbose preference"); return prefs[k]; }, setPref: (k, v) => { prefs[k] = v; },
    log: s => { logs.push(String(s)); logTimes.push(nowMs); },
    device: { scale: 3, model: "iPhone" },
    newClass: opts.noResident ? undefined : () => fake("customClass"),
    hook: (c, s, fn) => { if (opts.throwHook === s) throw new Error("no such class"); if (opts.failHook === s) return false; hooks[c + " " + s] = (self, orig, ...a) => active ? fn(self, orig, ...a) : orig(); return true; },
    after: (sec, fn) => { timers.push({ at: clock + sec * 1000, fn, seq: seq++ }); },
    every: (sec, fn) => { let stopped = false; const repeat = () => { if (stopped) return; if (active) fn(); timers.push({ at: clock + sec * 1000, fn: repeat, seq: seq++, always: true }); }; timers.push({ at: clock + sec * 1000, fn: repeat, seq: seq++, always: true }); return () => { stopped = true; }; },
    whenGone: (o, sel, arg) => { world.gone.push({ o, sel, arg }); },
    onPrefs: fn => { world.onPrefs = fn; },
    onSwitch: fn => { world.onSwitch = v => { active = !!v; fn(v); }; },
    views: () => []
  };
  world.advance = sec => {
    nowMs += sec * 1000;
    const end = clock + sec * 1000;
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      if (!timers.length || timers[0].at > end) break;
      const t = timers.shift(); clock = Math.max(clock, t.at); if (active || t.always) t.fn();
    }
    clock = end;
  };
  new Function(...Object.keys(env), SRC)(...Object.values(env));
  if (opts.earlyOff) world.onSwitch(false);
  world.advance(1.1);                                   // build() runs after a second
  const action = world.hooks["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:"];
  const ownedAction = world.hooks["SBCaptureHardwareButton isEqual:"];
  let origCalls = 0;
  world.origCalls = () => origCalls;
  // A recognizer of iOS's own: the state and what it answers are set by the test.
  world.ios = (state, extra) => {
    extra = extra || {};
    const r = fake("ioslikeRecognizer", Object.assign({ state: state, name: null, "isKindOfClass:": () => !opts.missing || !opts.missing.includes("SBCaptureHardwareButtonFullPressRecognizer") }, extra));
    origCalls0 = origCalls;
    action("self", () => { origCalls++; }, r);
  };
  let origCalls0 = 0;
  world.press = (state, extra) => { const before = origCalls; world.ios(state, extra); return origCalls - before; };   // how many times iOS's own method was reached
  world.foreign = (name, state) => { const r = fake("foreignRecognizer", { state, name, "isKindOfClass:": () => false }); const before = origCalls; action("self", () => { origCalls++; }, r); return origCalls - before; };
  world.ours = name => { const rec = recognizers.find(r => r.name === name); const o = fake("ours", { name: name, state: 3 }); const before = origCalls; ownedAction("self", () => { origCalls++; return false; }, o); return origCalls - before; };
  world.deliver = (rec, state, x, y) => { const o = fake("ours", { name: rec.name, state: state, "locationInView:": () => [x === undefined ? 0 : x, y === undefined ? 400 : y] }); const before = origCalls; ownedAction("self", () => { origCalls++; return false; }, o); return origCalls - before; };
  world.touch = (name, state, x, y) => {
    const rec = recognizers.find(r => r.name === name);
    if (rec && !rec.enabled) return 0;                   // switched off: no touches
    if (rec) rec.live = state < 3;
    return world.deliver({ name }, state, x, y);
  };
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
  assert.strictEqual(PKG.id, "izip.camera-pop"); assert.strictEqual(new RegExp('const VERSION = "([^"]+)"').exec(SRC)[1], PKG.version);
  for (const w of ["PullOver Pro", "Jond_ie", "c1d3r", "GPL-3.0"]) assert.ok(PKG.description.includes(w) || PKG.author.includes(w), w);
  assert.ok(fs.existsSync(path.join(DIR, "LICENSE")) && /GNU GENERAL PUBLIC LICENSE/.test(fs.readFileSync(path.join(DIR, "LICENSE"), "utf8")));
  assert.ok(/GPL-3\.0/.test(SRC.slice(0, 1200)) && /c1d3r/.test(SRC.slice(0, 1200)) && /Jond_ie/.test(SRC.slice(0, 1200)));
  const keys = PKG.prefs.filter(p => p.key).map(p => p.key); assert.strictEqual(new Set(keys).size, keys.length);
});
check("no webhook or secret value is in the tweak", () => { assert.ok(!/discord(app)?\.com\/api\/webhooks|hooks\.slack|https?:\/\/[^\s"']*token/i.test(SRC + JSON.stringify(PKG))); });
check("no slide, diagnostics or self-test code or settings are left", () => {
  assert.ok(!/_dynamicButtons|translationInView|selfTest|diagnostics|logOnly|autoCycle|slideStep|reverseSlide|holdDelay|stepSeconds|"trigger"/.test(SRC + JSON.stringify(PKG)));
  assert.deepStrictEqual(PKG.prefs.filter(p => p.key).map(p => p.key), ["source", "count", "favorites", "doubleTime", "closeTime", "openHold", "menuDouble", "shortPress", "tapIcons", "edge", "edgeHold", "haptics", "closeOnHome", "detailLog"]);
});

// ---- start ----
check("starts with nothing on screen, hooks the Camera Control action and logs one line", () => {
  const w = makeWorld({});
  assert.ok(w.hooks["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:"] && w.hooks["SpringBoard frontDisplayDidChange:"]);
  assert.deepStrictEqual(w.logs, ["[CameraPop] ready " + PKG.version]);
  assert.ok(!w.windowHidden.includes(false), "window was shown at start");
  assert.deepStrictEqual(w.recognizers.map(r => r.name), ["camerapop-edge:L", "camerapop-edge:R", "camerapop-backdrop", "camerapop-edge:S"], "the backdrop, the two (hidden) edge strips and the system hold");
});
check("a missing class or a failing hook is logged, not thrown", () => {
  const w = makeWorld({ noButton: true });
  assert.ok(w.hasLog("does not exist"), w.logs.join("\n"));
  const v = makeWorld({ failHook: "_captureButtonGestureRecognizerAction:" });
  assert.ok(v.hasLog("hook failed"));
});
check("a failed Camera Control action hook builds nothing: no window, no recognizer that could reach iOS's own method", () => {
  const v = makeWorld({ failHook: "_captureButtonGestureRecognizerAction:" });
  assert.strictEqual(v.recognizers.length, 0, "recognizers made: " + v.recognizers.map(r => r.name)); assert.ok(!v.hooks["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:"], "no hook, so no interception");
  assert.ok(!v.windowHidden.length && !v.hasLog("ready"), v.logs.join(" | ")); assert.ok(v.hasLog("nothing was changed"));
});
check("a failed safe native action hook builds no own recognizer", () => {
  const w = makeWorld({ failHook: "isEqual:" }); assert.strictEqual(w.recognizers.length, 0); assert.ok(w.hasLog("hook failed"));
});
check("nonresident engine does not build native views or recognizers that could outlive it", () => {
  const w = makeWorld({ noResident: true }); assert.strictEqual(w.recognizers.length, 0); assert.ok(!w.windowHidden.length); assert.ok(w.hasLog("resident jinsb engine required"));
});
check("a failed front app or orientation tracking hook builds nothing", () => {
  for (const s of ["frontDisplayDidChange:", "activeInterfaceOrientationDidChangeToOrientation:willAnimateWithDuration:fromOrientation:"]) {
    const w = makeWorld({ failHook: s }); assert.strictEqual(w.recognizers.length, 0, s); assert.ok(w.hasLog("hook failed"));
  }
});
check("a failed lock hook builds nothing either: a lock would go unnoticed", () => {
  const v = makeWorld({ failHook: "_updateLockState" });
  assert.strictEqual(v.recognizers.length, 0); assert.ok(!v.hasLog("ready")); assert.ok(v.hasLog("hook failed"));
});
check("a hook that throws while being installed also counts as failed", () => {
  const v = makeWorld({ throwHook: "_updateLockState" });
  assert.strictEqual(v.recognizers.length, 0); assert.ok(v.hasLog("hook error"));
});
check("a normal session logs nothing beyond the start line", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1); tap(w, 10, 1); holdOpen(w, 50); w.advance(2);
  assert.deepStrictEqual(w.logs.filter(l => !l.includes("no keyboard for")), ["[CameraPop] ready " + PKG.version], w.logs.join(" || "));   // (the fake has no keyboard focus method)
});

// ---- log hygiene (logging only; nothing here changes behaviour) ----
const LOUD = { __responds: ["bundleIdentifier"], bundleIdentifier: () => { throw new Error("front went away"); }, call: () => true, respondsToSelector: () => true };
const FINE = { __responds: ["bundleIdentifier"], bundleIdentifier: () => "com.apple.mobilesafari", call: () => true, respondsToSelector: () => true };
function scriptedSession(w) {
  for (let i = 0; i < 8; i++) { openMenu(w); w.advance(0.4); tap(w, 100 + i, 0.2); w.advance(21); }                  // menus opened, turned, left to time out
  for (let i = 0; i < 100; i++) { w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, FINE); w.advance(0.5); }   // 100 polls / front changes
  for (let i = 0; i < 50; i++) { w.touch("camerapop-edge:S", 1, 430, 100 + i); w.touch("camerapop-edge:S", 2, 400, 100 + i); w.touch("camerapop-edge:S", 3, 400, 100 + i); }   // 50 gestures
  for (let i = 0; i < 60; i++) w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, LOUD);                     // the same error 60 times in a row
  w.advance(31); w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, LOUD);
}
check("Verbose log off: a long scripted session stays under 15 lines and still reports the error once, with a repeat count", () => {
  const w = makeWorld({ prefs: { edge: "Right", edgeHold: true } }); scriptedSession(w);
  const lines = w.logs.filter(l => !l.includes("no keyboard for"));
  assert.ok(lines.length < 15, lines.length + " lines:\n" + lines.join("\n"));
  assert.strictEqual(lines[0], "[CameraPop] ready " + PKG.version);
  const errs = lines.filter(l => l.includes("front display"));
  assert.ok(errs.length >= 1 && errs.length <= 4, "the error is reported, not repeated 61 times: " + errs.join(" | "));
  assert.ok(lines.some(l => /\(x\d+\)/.test(l)), "a repeat count is given");
});
check("distinct errors survive a saturated verbose tag; every rendered line is at most 160 characters", () => {
  const w = makeWorld({ prefs: { detailLog: true, edge: "Right" }, front: "com.apple.mobilesms" });
  for (let i = 0; i < 40; i++) { w.touch("camerapop-edge:S", 1, 430, 100 + i); w.touch("camerapop-edge:S", 3, 430, 100 + i); w.advance(1.01); }
  const verbose = w.logs.filter(l => l.includes("edge hold") && !l.includes("suppressed"));
  assert.strictEqual(verbose.length, 20, verbose.join(" | "));
  assert.strictEqual(w.logs.filter(l => /edge hold: suppressed 1\+ verbose lines/.test(l)).length, 1);
  w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, { __responds: ["bundleIdentifier"], bundleIdentifier: () => { throw new Error("NEW CRITICAL ERROR " + "x".repeat(300)); }, call: () => true, respondsToSelector: () => true });
  assert.ok(w.hasLog("NEW CRITICAL ERROR"), "distinct errors are never suppressed");
  assert.ok(w.logs.every(l => l.length <= 160), "the prefix and repeat marker count toward the 160-character limit");
});
check("Verbose log on: details come back at most once per second per tag", () => {
  const w = makeWorld({ prefs: { detailLog: true, edge: "Right" }, front: "com.apple.mobilesms" });
  for (let i = 0; i < 20; i++) { w.touch("camerapop-edge:S", 1, 430, 100 + i); w.touch("camerapop-edge:S", 3, 430, 100 + i); }
  assert.strictEqual(w.logs.filter(l => l.includes("edge hold")).length, 1, w.logs.join(" | "));
  w.advance(1.01); w.touch("camerapop-edge:S", 1, 430, 140);
  assert.ok(w.hasLog("suppressed 19 verbose lines"), w.logs.join(" | "));
  const tagged = w.logs.filter(l => l.includes("edge hold"));
  assert.strictEqual(tagged.length, 2, "the summary and next detail cannot appear in the same second");
  const times = w.logs.map((l, i) => l.includes("edge hold") ? w.logTimes[i] : null).filter(x => x !== null);
  assert.ok(times.every((t, i) => !i || t - times[i - 1] >= 1000), "whole emitted lines, including suppression notes, are limited to one per second");
});
check("a failing Verbose preference read cannot interrupt the edge-hold haptic", () => {
  const w = makeWorld({ failDetailPref: true, prefs: { edge: "Right" } });
  w.touch("camerapop-edge:S", 1, 430, 400);
  assert.strictEqual(w.calls.filter(c => c.sel === "impactOccurred").length, 1, "the tick still runs after a log preference error");
});
check("repeat count flushes after 30 seconds of silence, on switch off, and never replays a capped verbose line", () => {
  const w = makeWorld({});
  const fail = () => w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, LOUD);
  fail(); fail(); fail(); w.advance(30);
  assert.deepStrictEqual(w.logs.filter(l => l.includes("front display")), ["[CameraPop] front display Error: front went away", "[CameraPop] (x2) front display Error: front went away"]);
  fail(); fail(); w.onSwitch(false);
  assert.strictEqual(w.logs.filter(l => l.includes("(x2) front display")).length, 2);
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
  assert.strictEqual(orig.length, 1, "an unreadable recognizer is not identified as Camera Control: iOS gets it");
  const v = makeWorld({}); const orig2 = []; const half = new Proxy({}, { get: (t, k) => k === "call" ? () => true : k === "name" ? () => null : () => { throw new Error("boom"); } });      // says it is Camera Control, then fails
  v.hooks["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:"]("s", () => orig2.push(1), half);
  assert.strictEqual(orig2.length, 1); assert.ok(v.hasLog("camera control"));
});
check("pass-through: a recognizer of another tweak that ends in the same action (PullOver's tap, pan, hold, backdrop) is never treated as Camera Control", () => {
  const w = makeWorld({});
  for (const name of ["tap", "pan", "hold", "backdrop", null]) for (const st of [1, 2, 3]) assert.strictEqual(w.foreign(name, st), 1, name + " state " + st + " reaches the original once");
  w.advance(1); assert.ok(!w.visible() && w.presenters.length === 0 && w.launched.length === 0, "no menu, nothing launched");
  tap(w, 1, 0.1); w.press(1, K(2)); assert.ok(w.visible(), "the real Camera Control still works afterwards");
});
check("when the hardware recognizer class is missing, even a plausible hardware press stays with iOS", () => {
  const w = makeWorld({ missing: ["SBCaptureHardwareButtonFullPressRecognizer"] });
  assert.strictEqual(w.foreign("x", 1), 1);
  assert.strictEqual(w.press(1, K(9)), 1, "no class: no press is taken");
  const orig = []; w.hooks["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:"]("s", () => orig.push(1), new Proxy({}, { get: (t, k) => k === "toString" || k === Symbol.toPrimitive ? () => "<SBSomethingElse: 0x1>" : k === "name" ? () => null : () => 1 }));
  assert.strictEqual(orig.length, 1);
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
  assert.ok(w.hasLog("1 favorite(s) did not match an app") && !w.hasLog("Nonexistent"), "the typed name is not logged by default");
  const v = makeWorld({ prefs: { source: "Favorites", favorites: "Nonexistent", detailLog: true } }); openMenu(v); assert.ok(v.hasLog("no app called Nonexistent"));
});

// ---- overlay ----
const overlay = w => { openMenu(w); w.advance(1); holdOpen(w, 50); };
check("our backdrop tap closes the overlay and the menu and never reaches iOS", () => {
  const w = makeWorld({}); overlay(w); assert.strictEqual(w.ours("camerapop-backdrop"), 0); w.advance(0.5); assert.ok(!w.visible(), "window hidden after closing");
  const v = makeWorld({}); openMenu(v); assert.ok(v.visible()); assert.strictEqual(v.ours("camerapop-backdrop"), 0); v.advance(0.5); assert.ok(!v.visible());
  v.onSwitch(false); assert.ok(!v.visible(), "switched off: the window with our recognizers is gone, so none can reach iOS");
});
check("switching off closes at once", () => { const w = makeWorld({}); overlay(w); assert.ok(w.visible()); w.onSwitch(false); assert.ok(!w.visible()); });
check("a single click while the overlay is open closes it after the wait", () => {
  const w = makeWorld({}); overlay(w); tap(w, 60, 1); assert.ok(!w.visible()); assert.deepStrictEqual(w.launched, []);
});
check("going home closes the overlay when closeOnHome is enabled", () => {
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
check("the system hold is added once, is configured not to cancel or delay touches, and is off until enabled", () => {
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
  assert.deepStrictEqual(popupAt(v), []); assert.strictEqual(v.logs.filter(l => l.includes("not at a chosen edge")).length, 0, "nothing about an app or a position is logged unless asked for");
  const d = makeWorld({ prefs: { edge: "Left", detailLog: true } });
  for (const x of [220, 430, 200, 100, 215]) { d.touch("camerapop-edge:S", 1, x, 400); d.touch("camerapop-edge:S", 2, x - 200, 400); d.touch("camerapop-edge:S", 3, x, 400); }
  assert.strictEqual(d.logs.filter(l => l.includes("not at a chosen edge")).length, 1, "verbose details are limited to one line per second per tag");
  const f = makeWorld({ prefs: { edge: "Left", detailLog: true }, front: "com.example.secret" }); f.touch("camerapop-edge:S", 1, 8, 400); assert.ok(f.hasLog("com.example.secret"), "with Log details on, the app is named");
  const g = makeWorld({ prefs: { edge: "Left" }, front: "com.example.secret" }); g.touch("camerapop-edge:S", 1, 8, 400); g.touch("camerapop-edge:S", 2, 70, 400); assert.ok(!g.logs.join("|").includes("com.example.secret"), "off: no app name in the log");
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

check("after the finger is lifted, a new vertical drag on the open list moves the highlight again (Camera Control menu and edge menu)", () => {
  const label = w => { const c = w.calls.filter(x => x.sel === "setText:"); return c.length ? c[c.length - 1].args[0] : null; };
  const w = makeWorld({ front: "com.apple.mobilesms", prefs: { edge: "Right" } });
  w.touch("camerapop-edge:S", 1, 430, 500); w.touch("camerapop-edge:S", 2, 380, 500); const top = popupY(w)[0];
  w.touch("camerapop-edge:S", 3, 380, 500);                                   // finger up: the edge hold is over
  assert.ok(w.recognizers.some(r => r.name === "camerapop-slide"), "the list has its own drag recognizer");
  w.touch("camerapop-slide", 1, 400, top + 58 * 3 + 20); assert.strictEqual(label(w), "Music");
  w.touch("camerapop-slide", 2, 400, top + 58 * 1 + 20); assert.strictEqual(label(w), "Maps");
  w.touch("camerapop-slide", 3, 400, top + 58 * 1 + 20); w.advance(1); assert.strictEqual(w.presenters.length, 0, "letting go opens nothing"); assert.ok(w.visible());
  const v = makeWorld({ front: "com.apple.mobilesms" }); openMenu(v); v.advance(1); const vtop = popupY(v)[0];
  v.touch("camerapop-slide", 2, W - 30, vtop + 58 * 2 + 20); assert.strictEqual(label(v), "Notes", "Camera Control menu: drag works too");
  v.advance(19); assert.ok(v.visible(), "a drag restarts the idle time");
});

// ---- audit fixes ----
const CAMERA = "com.apple.camera";
const viewCalls = w => w.calls.filter(c => c.sel === "view").length;
const sysEnabledCalls = w => w.calls.filter(x => x.obj.startsWith("recognizer:UILongPress") && x.sel === "setEnabled:").map(x => x.args[0]);
check("the system hold stays on while the finger is still down after the pull, and the strip stays until it is lifted", () => {
  const w = makeWorld({ prefs: { edge: "Right" } });
  const before = sysEnabledCalls(w).length;
  w.touch("camerapop-edge:S", 1, 430, 500); w.touch("camerapop-edge:S", 2, 380, 500); assert.strictEqual(popupAt(w).length, 1);
  assert.deepStrictEqual(sysEnabledCalls(w).slice(before), [], "not switched off (that would cancel the hold) while the finger is down");
  w.touch("camerapop-edge:S", 3, 380, 500); w.advance(1); assert.ok(w.visible());
  const v = makeWorld({ front: null, prefs: { edge: "Right" } }); const strip = () => v.strips.find(x => x.x === W - 48);
  assert.strictEqual(strip().hidden, false, "strip there on the Home Screen");
  v.touch("camerapop-edge:R", 1, 430, 500); v.touch("camerapop-edge:R", 2, 380, 500); assert.strictEqual(popupAt(v).length, 1);
  assert.strictEqual(strip().hidden, false, "the strip holding the finger is not taken away under it");
  v.touch("camerapop-edge:R", 3, 380, 500); assert.strictEqual(strip().hidden, true, "taken away once the finger is up (the menu is out)");
});
check("the menu closing while the finger is still down on the edge ends that hold", () => {
  const w = makeWorld({ prefs: { edge: "Right" } });
  w.touch("camerapop-edge:S", 1, 430, 500); w.touch("camerapop-edge:S", 2, 380, 500); w.ours("camerapop-backdrop"); w.advance(1);
  assert.ok(!w.visible()); assert.strictEqual(sysOn(w), true, "on again for the next hold");
  w.touch("camerapop-edge:S", 2, 330, 500); assert.strictEqual(popupAt(w).length, 1, "the rest of the old hold shows nothing");
});
check("the edge hold reads the finger's view once and ignores movements under 3 points", () => {
  const w = makeWorld({ prefs: { edge: "Right" } });
  w.touch("camerapop-edge:S", 1, 430, 500); w.touch("camerapop-edge:S", 2, 380, 500);
  const texts = () => w.calls.filter(x => x.sel === "setText:").length, t0 = texts();
  const top = popupY(w)[0];
  for (let i = 0; i < 100; i++) w.touch("camerapop-edge:S", 2, 400 + (i % 2), top + 58 * 2 + 10 + (i % 2));
  assert.ok(viewCalls(w) <= 2, "view() calls: " + viewCalls(w));
  assert.strictEqual(texts() - t0, 1, "one highlight for a hundred jitters");
  const reads = () => w.calls.filter(c => c.sel === "locationInView:").length, r0 = reads();
  w.touch("camerapop-edge:S", 3, 400, top + 70); assert.ok(reads() - r0 === 0, "no read after the end");
});
check("a menu open when the front app changes goes away (it lists the apps of the one it was called in)", () => {
  const w = makeWorld({ front: "com.apple.mobilesms" }); openMenu(w); w.advance(1); assert.ok(w.visible());
  w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, { __responds: ["bundleIdentifier"], bundleIdentifier: () => "com.apple.mobilesafari", call: () => true, respondsToSelector: () => true });
  w.advance(1); assert.ok(!w.visible(), "menu gone"); assert.strictEqual(w.presenters.length, 0);
  const v = makeWorld({ front: "com.apple.mobilesms" }); overlay(v); v.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, { __responds: ["bundleIdentifier"], bundleIdentifier: () => "com.apple.Maps", call: () => true, respondsToSelector: () => true });
  v.advance(1); assert.ok(v.visible(), "an open overlay stays while another app comes to the front");
});
check("settings are clamped to their range, and a setting that is missing or odd falls back to its default", () => {
  const apps = w => w.frames().filter(f => f[2] === 72 && f[3] > 58).map(f => f[3] / 58);
  const big = makeWorld({ prefs: { count: 50 } }); openMenu(big); assert.deepStrictEqual(apps(big), [7]);
  const small = makeWorld({ prefs: { count: -3 } }); openMenu(small); assert.deepStrictEqual(apps(small), [2]);
  const odd = makeWorld({ prefs: { count: "many", doubleTime: null, openHold: "", edgeHold: {} } }); openMenu(odd); assert.deepStrictEqual(apps(odd), [5]);
  const slow = makeWorld({ prefs: { doubleTime: 99 } }); tap(slow, 1, 0.7); assert.deepStrictEqual(slow.launched, [], "waits at most 0.8 s"); slow.advance(0.2); assert.strictEqual(slow.launched.length, 1);
  const fast = makeWorld({ prefs: { doubleTime: 0 } }); tap(fast, 1, 0.2); assert.deepStrictEqual(fast.launched, [], "at least 0.25 s"); fast.advance(0.1); assert.strictEqual(fast.launched.length, 1);
  const hold = makeWorld({ prefs: { openHold: 99 } }); openMenu(hold); hold.advance(1); hold.press(1, K(9)); hold.advance(1.9); assert.strictEqual(hold.presenters.length, 0); hold.advance(0.2); assert.strictEqual(hold.presenters.length, 1, "at most 2 s");
  const edgeTimes = p => { const w = makeWorld({ prefs: { edge: "Right", edgeHold: p } }); return w.calls.filter(x => x.sel === "setMinimumPressDuration:").map(x => x.args[0]); };
  assert.ok(edgeTimes(99).every(v => v === 1) && edgeTimes(0).every(v => v === 0.2) && edgeTimes("x").every(v => v === 0.35));
});
check("a build that fails half way leaves the tweak off: Camera Control stays iOS's, and it says so once", () => {
  const w = makeWorld({ missing: ["SBFTouchPassThroughView"] });
  assert.ok(w.hasLog("build"), w.logs.join("|")); assert.ok(!w.hasLog("ready")); assert.ok(!w.visible(), "no strips from a half built window");
  const v = makeWorld({ front: null, prefs: { edge: "Both" }, missing: ["SBFTouchPassThroughView"] }); v.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, null); v.onPrefs(); assert.ok(!v.windowHidden.includes(false), "no strip takes touches");
  assert.strictEqual(w.press(1, K(1)), 1); w.advance(1); assert.strictEqual(w.press(3, K(1)), 1); assert.deepStrictEqual(w.launched, []);
  assert.strictEqual(w.press(1, K(2)), 1); w.press(3, K(2)); assert.ok(!w.windowHidden.includes(false));
});
check("a second click whose end never comes does not keep the menu open for ever", () => {
  const w = makeWorld({}); tap(w, 1, 0.1); w.press(1, K(2)); w.advance(0.3); assert.ok(w.visible()); w.advance(25); assert.ok(!w.visible());
});
check("switched off while a click waits for its second: switched on again, the next click is a first click", () => {
  const w = makeWorld({}); tap(w, 1, 0.1); w.onSwitch(false); w.advance(5); w.onSwitch(true);
  tap(w, 2, 0.1); assert.ok(!w.visible(), "no menu from a click that only looks like a second one"); w.advance(1); assert.deepStrictEqual(w.launched, [[CAMERA, false]]);
});
check("a first click waiting for a second does nothing once the phone is in a call or the second goes to iOS", () => {
  const w = makeWorld({}); tap(w, 1, 0.1); w.state.call = true; w.advance(1); assert.deepStrictEqual(w.launched, [], "not while a call comes in");
  const v = makeWorld({}); tap(v, 1, 0.1); v.state.call = true; assert.strictEqual(v.press(1, K(2)), 1, "second press is iOS's"); v.press(3, K(2)); v.advance(1); assert.deepStrictEqual(v.launched, [], "iOS does that click; not done twice");
});
check("switched off while the popup is fading out: its views are removed, not left for a timer that will not run", () => {
  const w = makeWorld({}); openMenu(w); w.advance(1); w.ours("camerapop-backdrop"); const before = w.count("removeFromSuperview"); w.onSwitch(false); w.advance(1);
  assert.ok(w.count("removeFromSuperview") - before >= 2, "removed: " + (w.count("removeFromSuperview") - before));
});
check("the fallback engine registers system-hold/window disposal; resident mode relies on onSwitch cleanup", () => {
  const w = makeWorld({}); assert.ok(w.gone.some(x => x.sel === "setEnabled:" && x.arg === 0), "system hold"); assert.ok(w.gone.some(x => x.sel === "setHidden:" && x.arg === 1), "window");
});
check("no method to add the system hold: one log line, it is never switched on, the Home Screen strip still works", () => {
  const w = makeWorld({ noAdd: true, prefs: { edge: "Right" } });
  assert.ok(w.hasLog("system gesture")); assert.ok(!sysEnabledCalls(w).includes(true)); assert.strictEqual(w.systemAdded.length, 0);
  const v = makeWorld({ noAdd: true, front: null, prefs: { edge: "Right" } }); v.touch("camerapop-edge:R", 1, 430, 400); v.touch("camerapop-edge:R", 2, 380, 400); assert.strictEqual(popupAt(v).length, 1);
});
check("the keyboard's animations are taken off when the tweak is switched off right after closing", () => {
  const w = makeWorld({ keyboard: true }); overlay(w); w.advance(1); assert.ok(w.calls.some(c => c.sel === "addAnimation:forKey:"), "keyboard fitted");
  tap(w, 90, 0.9); const off = () => w.calls.filter(c => c.sel === "removeAnimationForKey:").length; const b = off();
  w.onSwitch(false); w.advance(1); assert.ok(off() - b >= 2, "keyboard animations removed: " + (off() - b));
});
check("an error that starts a press leaves the whole press to iOS, not just its first message", () => {
  const gone = [], w = makeWorld({ missing: gone }); gone.push("UIImageView"); tap(w, 1, 0.1);        // built fine; the popup cannot be made
  assert.strictEqual(w.press(1, K(2)), 1, "the start reaches iOS"); w.advance(0.05); assert.strictEqual(w.press(3, K(2)), 1, "so does the end"); w.advance(1);
  assert.ok(w.hasLog("camera control")); assert.deepStrictEqual(w.launched, [], "the first click is not also answered here"); assert.ok(!w.visible());
});

// ---- fault injection, coming back on, calls, parity (0.6.2) ----
const presenterCalls = (w, sel) => w.calls.filter(c => c.obj === "presenter" && c.sel === sel).length;
check("clean-up goes on after a step fails: a presenter that cannot be deactivated is still invalidated, its view removed, the window hidden", () => {
  const w = makeWorld({ presenterThrows: ["deactivate"] }); overlay(w); assert.strictEqual(w.presenters.length, 1);
  const views = w.count("removeFromSuperview"); w.onSwitch(false); w.advance(1);
  assert.strictEqual(presenterCalls(w, "invalidate"), 1, "invalidate still reached"); assert.ok(w.count("removeFromSuperview") > views, "view removed"); assert.ok(w.hasLog("presenter"));
  assert.strictEqual(w.windowHidden[w.windowHidden.length - 1], true, "window hidden");
  assert.ok(w.calls.filter(c => c.sel === "setForeground:").some(c => c.args[0] === false), "the scene is sent back");
});
check("clean-up goes on after a step fails: the same when invalidate throws, and when the keyboard lock cannot be released", () => {
  const w = makeWorld({ presenterThrows: ["invalidate"], keyboard: true }); overlay(w); w.onSwitch(false); w.advance(1);
  assert.strictEqual(presenterCalls(w, "deactivate"), 1); assert.strictEqual(w.windowHidden[w.windowHidden.length - 1], true);
  assert.ok(w.calls.filter(c => c.sel === "setForeground:").some(c => c.args[0] === false));
});
check("hosting that fails half way is taken back: a presenter that cannot be activated leaves no scene in front, no view, no held state", () => {
  const w = makeWorld({ presenterThrows: ["activate"] }); overlay(w); w.advance(8);
  assert.ok(w.hasLog("hosting")); assert.ok(presenterCalls(w, "invalidate") >= 1, "the presenter that was made is given back");
  const fwd = w.calls.filter(c => c.sel === "setForeground:"); assert.strictEqual(fwd.filter(c => c.args[0] === true).length, fwd.filter(c => c.args[0] === false).length, "every scene brought forward is sent back");
});
check("closing after a failing step still empties the screen and clears the touch handlers", () => {
  const w = makeWorld({ presenterThrows: ["deactivate", "invalidate"], prefs: { edge: "Both" }, front: null }); overlay(w);
  w.onSwitch(false); assert.ok(!w.visible()); assert.ok(w.hooks["SBCaptureHardwareButton _captureButtonGestureRecognizerAction:"]);
  assert.strictEqual(w.press(1), 1, "iOS has the next press");
});
check("switched off and on again: the front app is read again (Camera in front while off), not the old value", () => {
  const w = makeWorld({}); w.onSwitch(false); w.setFront("com.apple.camera"); w.onSwitch(true);
  assert.strictEqual(w.press(1), 1, "Camera is in front now: iOS has the press"); w.press(3);
});
check("switched off and on again: a stale Camera-in-front is not kept (left Camera while off)", () => {
  const w = makeWorld({ front: "com.apple.camera" }); assert.strictEqual(w.press(1), 1); w.press(3); w.onSwitch(false); w.setFront("com.apple.mobilesms"); w.onSwitch(true);
  assert.strictEqual(w.press(1, K(5)), 0, "ours again"); w.press(3, K(5));
});
check("switched off and on again: turning sideways while off is noticed, and an unknown front app keeps Camera Control with iOS", () => {
  const w = makeWorld({}); w.onSwitch(false); w.state.orient = 3; w.onSwitch(true); assert.strictEqual(w.press(1), 1, "landscape"); w.press(3);
  const v = makeWorld({ noProbe: true }); v.onSwitch(false); v.onSwitch(true); assert.strictEqual(v.press(1), 1, "front app not known"); v.press(3);
});
check("an unavailable orientation or an unrecognized non-null front app never captures Camera Control", () => {
  const w = makeWorld({}); w.onSwitch(false); w.state.throwOrient = true; w.onSwitch(true); assert.strictEqual(w.press(1), 1, "orientation read failed");
  const v = makeWorld({ frontWeird: true }); assert.strictEqual(v.press(1), 1, "non-null front app with no bundle identifier is unknown");
});
check("switched off and on again: a click that was waiting for a second is forgotten", () => {
  const w = makeWorld({}); tap(w, 1, 0.1); w.onSwitch(false); w.onSwitch(true);
  w.press(1, K(2)); w.advance(0.05); w.press(3, K(2)); assert.ok(!w.visible(), "not read as the second click of a pair"); w.advance(1);
});
check("a call that comes in while the menu is out closes it on the next press, and the press is iOS's", () => {
  const w = makeWorld({}); openMenu(w); w.advance(0.5); assert.ok(w.visible()); w.state.call = true;
  assert.strictEqual(w.press(1, K(5)), 1); w.advance(1); assert.ok(!w.visible(), "menu gone");
});
check("a call that comes in during a held click opens nothing and closes the menu", () => {
  const w = makeWorld({}); openMenu(w); w.advance(0.5); w.press(1, K(5)); w.state.call = true; w.advance(0.9); w.press(3, K(5)); w.advance(1);
  assert.strictEqual(w.presenters.length, 0); assert.ok(!w.visible());
});
check("a call that comes in before a tap on an icon opens nothing and closes the menu", () => {
  const w = makeWorld({}); openMenu(w); w.advance(0.5); w.state.call = true; w.touch("camerapop-icon:0", 3); w.advance(1);
  assert.strictEqual(w.presenters.length, 0); assert.ok(!w.visible());
});
check("a call that comes in during an edge hold stops the pull: no menu comes out", () => {
  const w = makeWorld({ prefs: { edge: "Right" } }); w.touch("camerapop-edge:S", 1, 430, 520); w.state.call = true; w.touch("camerapop-edge:S", 2, 370, 540);
  assert.deepStrictEqual(popupAt(w), []);
});
check("the keyboard animations of an earlier keyboard window are taken off before the next one gets them", () => {
  const w = makeWorld({ keyboard: true }); overlay(w); w.advance(2);
  const added = w.calls.filter(c => c.sel === "addAnimation:forKey:").length, removed = w.calls.filter(c => c.sel === "removeAnimationForKey:").length;
  assert.ok(added >= 4 && removed >= 2, "added " + added + ", removed " + removed);
});
check("owned recognizers use harmless isEqual: rather than the native Camera Control action, even after hooks pass through when off", () => {
  const w = makeWorld({ prefs: { edge: "Right" } });
  assert.ok(w.recognizers.every(r => r.a === "isEqual:"), "native fallback selector: " + w.recognizers.map(r => r.a));
  w.touch("camerapop-edge:S", 1, 430, 400); w.onSwitch(false);
  const before = w.origCalls();
  w.touch("camerapop-backdrop", 3);
  assert.strictEqual(w.origCalls(), before + 1, "an owned action delivered while off calls only native isEqual:");
  assert.strictEqual(w.press(1), 1, "iOS hardware action remains untouched off");
});
check("a presenter release that fails remains tracked, so re-enable retries it and stays off when it still fails", () => {
  const w = makeWorld({ presenterThrows: ["invalidate"] }); overlay(w); w.onSwitch(false);
  const count = presenterCalls(w, "invalidate"); assert.ok(count > 1, "bounded retry on switch off");
  w.onSwitch(true); assert.ok(presenterCalls(w, "invalidate") > count, "still tracked and retried at next switch-on");
  assert.strictEqual(w.press(1), 1, "no press is captured until every release succeeds");
});
check("a failed keyboard focus release is retained and keeps the tweak inactive across switches", () => {
  const w = makeWorld({ keyboard: true, keyboardLockThrows: true }); overlay(w); w.onSwitch(false);
  const count = w.calls.filter(c => c.obj === "lock" && c.sel === "invalidate").length; assert.ok(count > 1);
  w.onSwitch(true); assert.ok(w.calls.filter(c => c.obj === "lock" && c.sel === "invalidate").length > count);
  assert.strictEqual(w.press(1), 1);
});
check("idle call hides an open overlay and a Home Screen edge strip without any touch", () => {
  const w = makeWorld({}); overlay(w); assert.ok(w.visible()); w.state.call = true; w.advance(1.1); assert.ok(!w.visible(), "overlay hidden");
  const v = makeWorld({ prefs: { edge: "Right" }, front: null }); assert.ok(v.visible()); v.state.call = true; v.advance(1.1); assert.ok(!v.visible(), "strip hidden");
});
check("a front-display read exception withdraws an overlay and returns hardware clicks to iOS", () => {
  const w = makeWorld({ keyboard: true, prefs: { edge: "Right" } }); overlay(w);
  const before = presenterCalls(w, "invalidate");
  w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, {
    call: sel => { if (sel === "respondsToSelector:") return true; throw new Error("front disappeared"); },
    bundleIdentifier: () => { throw new Error("front disappeared"); }
  });
  assert.strictEqual(w.press(1), 1, "unknown front: iOS handles the click");
  assert.ok(presenterCalls(w, "invalidate") > before, "host released");
  assert.ok(w.calls.some(c => c.obj === "lock" && c.sel === "invalidate"), "keyboard lock released");
  w.onPrefs(); assert.ok(!w.visible(), "settings cannot revive the overlay");
});
check("an unrecognized front display releases hosting and cannot be shown again by settings", () => {
  const w = makeWorld({ keyboard: true }); overlay(w);
  w.hooks["SpringBoard frontDisplayDidChange:"]("s", () => {}, { call: () => false });
  assert.strictEqual(w.press(1), 1);
  assert.ok(presenterCalls(w, "invalidate") >= 1);
  w.onPrefs(); assert.ok(!w.visible());
});
check("a failed old-presenter release prevents acquisition of a replacement", () => {
  const w = makeWorld({ presenterThrows: ["invalidate"], prefs: { menuDouble: "Open the highlighted app" } }); overlay(w);
  openMenu(w); w.advance(1); tap(w, 70, 0.15); w.press(1, K(71)); w.press(3, K(71)); w.advance(1);
  assert.strictEqual(w.presenters.length, 1, "no new presenter while the previous one cannot be released");
  assert.strictEqual(w.press(1), 1, "new hardware interaction remains with iOS");
  assert.ok(!w.visible(), "failed replacement withdraws the overlay");
});
check("a reentrant click and icon tap during failed native release cannot acquire a hidden replacement host", () => {
  const w = makeWorld({ keyboard: true, presenterThrows: ["invalidate"], onInvalidate: v => {
    if (!v.state.reentry || v.state.didReenter) return;
    v.state.didReenter = true;
    tap(v, 80, 0.1); v.press(1, K(81)); v.press(3, K(81));
    v.touch("camerapop-icon:0", 3);
  } });
  overlay(w); w.onSwitch(false);
  const focusBefore = w.calls.filter(c => c.sel === "deferFromSBWindowScene:toTarget:lockReason:").length;
  w.state.reentry = true; w.onSwitch(true); w.advance(3);
  assert.strictEqual(w.state.didReenter, true, "the native callback reentered the tweak");
  assert.strictEqual(w.presenters.length, 1, "no new presenter during any release retry");
  assert.strictEqual(w.calls.filter(c => c.sel === "deferFromSBWindowScene:toTarget:lockReason:").length, focusBefore,
    "no replacement keyboard lock");
  assert.strictEqual(w.press(1), 1, "Camera Control remains with iOS");
  assert.ok(!w.visible(), "UI remains withdrawn");
});
check("failed hosting rollback stops scene retries instead of accumulating presenters", () => {
  const w = makeWorld({ presenterThrows: ["activate", "invalidate"] }); overlay(w); w.advance(8);
  assert.strictEqual(w.presenters.length, 1, "failed rollback must not be retried with a second presenter");
  assert.strictEqual(w.press(1), 1);
  assert.ok(!w.visible());
});
check("a deferred scene release never backgrounds an app that became the real foreground app", () => {
  const w = makeWorld({ failSceneBackground: 4 }); overlay(w);
  const app = w.presenters[0].app;
  w.onSwitch(false);
  const attempts = w.calls.filter(c => c.sel === "setForeground:" && c.args[0] === false).length;
  assert.ok(attempts >= 4, "release was retried but still pending");
  w.setFront(app);
  w.onSwitch(true);
  assert.strictEqual(w.calls.filter(c => c.sel === "setForeground:" && c.args[0] === false).length, attempts,
    "do not background the actual foreground app during recovery");
});
check("an idle call's end restores an eligible Home Screen edge strip", () => {
  const w = makeWorld({ prefs: { edge: "Right" }, front: null });
  w.state.call = true; w.advance(1.1); assert.ok(!w.visible());
  w.state.call = false; w.advance(1.1); assert.ok(w.visible());
  assert.strictEqual(w.strips.find(x => x.x === W - 48).hidden, false);
});
check("an idle call's end restores the eligible in-app system hold", () => {
  const w = makeWorld({ prefs: { edge: "Right" } });
  assert.strictEqual(sysOn(w), true);
  w.state.call = true; w.advance(1.1); assert.strictEqual(sysOn(w), false);
  w.state.call = false; w.advance(1.1); assert.strictEqual(sysOn(w), true);
});
check("re-enabling after the inactive initialization timer expired still initializes", () => {
  const w = makeWorld({ earlyOff: true });
  assert.ok(!w.hasLog("ready") && !w.windowHidden.includes(false));
  w.onSwitch(true); w.advance(0.2);
  assert.ok(w.hasLog("ready"), "initialized on re-enable");
  assert.strictEqual(w.press(1), 0, "Camera Control is active again");
});
check("Nothing suppresses our Camera launch but does not pass a hardware click through to iOS", () => {
  const w = makeWorld({ prefs: { shortPress: "Nothing" } }); tap(w, 1, 1); assert.strictEqual(w.origCalls(), 0); assert.deepStrictEqual(w.launched, []);
});
check("the published package is exactly this source (not an older build), with the same settings, and its hash is the one in the index", () => {
  const root = path.join(__dirname, "..", "jinsb"), pk = JSON.parse(fs.readFileSync(path.join(root, "packages", "izip.camera-pop-" + PKG.version + ".json"), "utf8"));
  assert.strictEqual(pk.script, SRC, "the embedded script differs from tweak.js: rebuild with scripts/make_jinsb_source.py");      // so every check above also holds for what is installed
  assert.strictEqual(pk.version, PKG.version); assert.strictEqual(pk.id, PKG.id); assert.deepStrictEqual(pk.prefs, PKG.prefs);
  const repo = JSON.parse(fs.readFileSync(path.join(root, "repo.json"), "utf8")), entry = repo.packages.find(p => p.id === PKG.id);
  assert.ok(entry && entry.version === PKG.version && entry.file === "packages/izip.camera-pop-" + PKG.version + ".json", JSON.stringify(entry));
  assert.strictEqual(require("crypto").createHash("sha256").update(fs.readFileSync(path.join(root, entry.file))).digest("hex"), entry.sha256);
  assert.deepStrictEqual(fs.readdirSync(path.join(root, "packages")).filter(f => f.startsWith("izip.camera-pop-")), ["izip.camera-pop-" + PKG.version + ".json"], "an older package file is left behind");
});

console.log(process.exitCode ? "FAILED" : "camerapop: " + passed + " checks passed");

