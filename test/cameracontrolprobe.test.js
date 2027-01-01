// Mock-runtime tests for the Camera Control Probe jinsb tweak. They check logic only. Nothing here proves what the phone does:
// the class names, selectors and description formats below are invented stand-ins for what the real device would answer.
const fs = require("fs"), assert = require("assert");
const SRC = fs.readFileSync(__dirname + "/../jinsb/source/tweaks/CameraControlProbe/tweak.js", "utf8");
const PKG = JSON.parse(fs.readFileSync(__dirname + "/../jinsb/source/tweaks/CameraControlProbe/package.json", "utf8"));
const realNow = Date.now;
let passed = 0, now = 1798823000000, tick = 0;
Date.now = () => now;

const KNOWN = ["_captureButtonGestureRecognizerAction:", "_handleButtonDownAtTimestamp:isAccessibilityEvent:", "_handleButtonUpAtTimestamp:forDownTimestamp:isAccessibilityEvent:"];
const BUTTON_TEXT = [
  "<SBCaptureHardwareButton: 0x100>:",
  "in SBCaptureHardwareButton:",
  "\tInstance Methods:",
  "\t\t- (void)_captureButtonGestureRecognizerAction:(id)arg1; (0x1)",
  "\t\t- (void)_handleButtonDownAtTimestamp:(unsigned long long)arg1 isAccessibilityEvent:(bool)arg2; (0x2)",
  "\t\t- (void)_handleButtonUpAtTimestamp:(unsigned long long)arg1 forDownTimestamp:(unsigned long long)arg2 isAccessibilityEvent:(bool)arg3; (0x3)",
  "\t\t- (void)_slideUpdated:(double)arg1; (0x4)",
  "\t\t- (void)_withBlock:(void (^)(id, long long))arg1 other:(id)arg2; (0x5)",
  "\t\t- (double)slideProgress; (0x6)",
  "\t\t- (BOOL)isPressedDown; (0x7)",
  "\t\t- (id)description; (0x8)",
  "\t\t- (id)initWithFoo:(id)arg1; (0x9)",
  "\t\t- (void)plainNoArgs;",
  "\t\t- (void)_a:(id)a _b:(id)b _c:(id)c _d:(id)d _e:(id)e _f:(id)f _g:(id)g;",
  "in SBHardwareButton:",
  "\t\t- (void)_inheritedThing:(id)arg1; (0x10)",
  "in NSObject:",
  "\t\t- (id)self; (0x11)"].join("\n");
const IVARS = ["in SBCaptureHardwareButton:", "\t_recognizers (@\"NSArray\"): <__NSArrayM 0x1>", "\t_fullPress (@\"SBCaptureHardwareButtonFullPressRecognizer\"): <x>",
  "\t_clickCountToActivateApp (Q): 1", "\t_pressed (B): 0", "\t_boom (@\"SBBoom\"): <x>"].join("\n");

// A jinsb-like object: every message goes through call(); unknown selectors raise like an ObjC exception would.
function mk(sent, cname, table) {
  table = table || {};
  const dispatch = (sel, args) => {
    sent.push({ cls: cname, sel, args }); now += tick;       // tick: pretend every message costs time
    if (table.explode) throw new Error("boom " + sel);
    if (sel === "respondsToSelector:") return (table.responds || Object.keys(table.methods || {})).includes(args[0]) || ["class", "description"].includes(args[0]);
    if (sel === "class") return table.classHandle || mkClass(sent, cname, {});
    const m = (table.methods || {})[sel];
    if (m === undefined) throw new Error("unrecognized selector " + sel);
    return typeof m === "function" ? m(...args) : m;
  };
  return new Proxy({}, { get: (t, k) => k === "call" ? (sel, ...a) => dispatch(sel, a) : (k === "toString" || k === Symbol.toPrimitive) ? () => table.description || "<" + cname + ": 0x1>" : undefined });
}
function mkClass(sent, name, table) {
  table.description = name;
  return mk(sent, "Class " + name, table);
}

function world(opts) {
  opts = opts || {};
  const sent = [], logs = [], afters = [], everys = [], hooks = {}, prefCbs = [], switchCbs = [];
  const prefs = Object.assign({ logging: true, dump: true, dumpAgain: false, dumpRelated: true, probeIvars: true, autoHook: true, autoHookOwned: false, values: true, events: false, viewProbe: true, maxPerSec: 25, minGapMs: 40, maxLines: 1500 }, opts.prefs);
  const state = { rec: 1 };
  const recTable = { methods: { state: () => state.rec, name: null, numberOfTouches: 1, isEnabled: true, currentForce: 0.75, "translationInView:": [0, state.slide || 0], "velocityInView:": [0, 0], "locationInView:": [12, 34], force: 0.5 }, description: "<SBCaptureHardwareButtonFullPressRecognizer: 0x2; state = Began; target= <(action=_captureButtonGestureRecognizerAction:, target=<SBCaptureHardwareButton: 0x100>)>>" };
  if (opts.badRecognizer) recTable.explode = true;
  const rec = mk(sent, "SBCaptureHardwareButtonFullPressRecognizer", recTable);
  const unknownBrief = mk(sent, "SBBoom", { description: "<SBBoom>", methods: {} });
  const button = mk(sent, "SBCaptureHardwareButton", { description: "<SBCaptureHardwareButton: 0x100>", responds: KNOWN.concat(["_slideUpdated:", "captureHardwareButton"]), methods: Object.assign({
    "_shortMethodDescription": BUTTON_TEXT, "_ivarDescription": IVARS,
    "valueForKey:": key => ({ _recognizers: [rec], _fullPress: rec, _clickCountToActivateApp: 1, _boom: unknownBrief })[key],
    "slideProgress": 0.25, "isPressedDown": false }, opts.buttonMethods) });
  const classes = {
    SBCaptureHardwareButton: mkClass(sent, "SBCaptureHardwareButton", { methods: { _shortMethodDescription: "in SBCaptureHardwareButton:\n\tClass Methods:\n\t\t+ (id)sharedThing;", superclass: mkClass(sent, "SBHardwareButton", { methods: { superclass: null } }), "instancesRespondToSelector:": sel => KNOWN.concat(["_slideUpdated:", "_withBlock:other:", "slideProgress", "isPressedDown", "plainNoArgs", "description", "initWithFoo:"]).includes(sel) } }),
    SBCaptureHardwareButtonFullPressRecognizer: mkClass(sent, "SBCaptureHardwareButtonFullPressRecognizer", { methods: { _shortMethodDescription: "in SBCaptureHardwareButtonFullPressRecognizer:\n\t\t- (void)touchesBegan:(id)a withEvent:(id)b;\n\t\t- (double)currentForce;", superclass: null } }),
    _UIAbstractDynamicButtonGestureRecognizer: mkClass(sent, "_UIAbstractDynamicButtonGestureRecognizer", { methods: { "instancesRespondToSelector:": () => true, _shortMethodDescription: "in _UIAbstractDynamicButtonGestureRecognizer:\n\t\t- (void)_dynamicButtonsChanged:(id)a withEvent:(id)b;", superclass: null } }),
    UIApplication: mkClass(sent, "UIApplication", { methods: { sharedApplication: () => app } }),
    NSProcessInfo: mkClass(sent, "NSProcessInfo", { methods: { processInfo: () => mk(sent, "NSProcessInfo i", { methods: { systemUptime: 1000 } }) } })
  };
  const app = mk(sent, "SpringBoard", { methods: { captureHardwareButton: button }, responds: ["captureHardwareButton"].concat(opts.ax ? ["_accessibilityFrontMostApplication"] : []) });
  if (opts.ax) app.call; // (the table is fixed below)
  if (opts.ax) { const t = { methods: { captureHardwareButton: button, _accessibilityFrontMostApplication: mk(sent, "SBApplication", { methods: { bundleIdentifier: "com.apple.camera" } }) }, responds: ["captureHardwareButton", "_accessibilityFrontMostApplication"] }; classes.UIApplication = mkClass(sent, "UIApplication", { methods: { sharedApplication: () => mk(sent, "SpringBoard", t) } }); }
  const env = {
    cls: n => classes[n] || null, pref: k => prefs[k] === undefined ? null : prefs[k], setPref: (k, v) => { prefs[k] = v; prefCbs.forEach(f => f()); },
    log: s => logs.push(String(s)), device: { model: "iPhone", system: "iOS 27.0.1" },
    hook: (c, sel, fn) => { if (!classes[c] && c !== "SpringBoard") return false; if (c === "SBCaptureHardwareButton" && !classes[c].call("instancesRespondToSelector:", sel)) return false; hooks[c + "." + sel] = fn; return true; },
    after: (s, f) => { afters.push({ s, f }); }, every: (s, f) => { everys.push({ s, f }); return () => { }; },
    onPrefs: f => prefCbs.push(f), onSwitch: f => switchCbs.push(f), views: n => (opts.views || {})[n] || []
  };
  new Function(...Object.keys(env), SRC)(...Object.values(env));
  const w = { sent, logs, hooks, prefs, state, rec, button, afters, everys, prefCbs, switchCbs,
    flush() { let n = 0; while (afters.length && n++ < 100) afters.shift().f(); },
    // what the engine does: the hook gets (self, orig, ...args) and its return value is what the caller sees
    fire(key, ret, ...args) { const origCalls = []; const orig = () => { origCalls.push(1); if (opts.origThrows) throw new Error("orig raised"); return ret; }; const fn = hooks[key]; assert.ok(fn, "no hook " + key); const value = fn(button, orig, ...args); return { value, calls: origCalls.length }; },
    ccp: () => logs.filter(l => l.startsWith("CCP")), text: () => logs.join("\n"), events: () => logs.filter(l => /^CCP #\d+ t=/.test(l) && l.includes(" | [")) };
  return w;
}
const ACTION = "SBCaptureHardwareButton._captureButtonGestureRecognizerAction:";
function check(name, f) { try { f(); passed++; } catch (e) { console.log("FAIL " + name + "\n  " + e.stack.split("\n").slice(0, 5).join("\n  ")); process.exitCode = 1; } }

check("package.json: id, version, settings incl. a logging switch that defaults on", () => {
  assert.strictEqual(PKG.id, "izip.camera-control-probe"); assert.strictEqual(PKG.version, "0.3.0");
  const p = PKG.prefs.find(x => x.key === "logging"); assert.ok(p && p.kind === "switch" && p.default === true);
  for (const r of PKG.prefs) assert.ok(["switch", "slider", "text", "choice", "note"].includes(r.kind));
});

check("0.2.0 safe defaults: curated hooks on, auto-hook and value reads off", () => {
  assert.strictEqual(PKG.prefs.find(x => x.key === "autoHook").default, false); assert.strictEqual(PKG.prefs.find(x => x.key === "values").default, false);
});

check("start: known selectors are hooked, absent guesses are not, front tracker is in", () => {
  const w = world();
  for (const k of KNOWN) assert.ok(w.hooks["SBCaptureHardwareButton." + k], k);
  assert.ok(!w.hooks["SBCaptureHardwareButton.buttonDown:"]);
  assert.ok(w.hooks["SpringBoard.frontDisplayDidChange:"]);
  assert.ok(w.text().includes("CCP start:"));
});

check("dump: classes, method text, ivars, owned objects and recognizers are listed; the right methods become hooks", () => {
  const w = world(); w.flush(); const t = w.text();
  assert.ok(/classes present: .*SBCaptureHardwareButton/.test(t), t);
  assert.ok(/classes absent[^:]*: /.test(t) && t.slice(t.indexOf("classes absent")).includes("CAMCaptureCameraControl"));
  assert.ok(t.includes("_slideUpdated:") && t.includes("slideProgress"));
  assert.ok(t.includes("method text head"));
  assert.ok(/ivars parsed: .*_fullPress:@"SBCaptureHardwareButtonFullPressRecognizer"/.test(t), t);
  assert.ok(/ivar _fullPress: .*SBCaptureHardwareButtonFullPressRecognizer/.test(t), t);
  assert.ok(/recognizer _fullPress: SBCaptureHardwareButtonFullPressRecognizer\{state=1\(began\)/.test(t), t);
  assert.ok(t.includes("target= <(action=_captureButtonGestureRecognizerAction:"));
  assert.ok(t.includes("_clickCountToActivateApp=1"));
  const h = k => !!w.hooks["SBCaptureHardwareButton." + k];
  assert.ok(h("_slideUpdated:") && h("slideProgress") && h("isPressedDown") && h("plainNoArgs") && h("_withBlock:other:"), Object.keys(w.hooks).join());
  assert.ok(!h("description") && !h("initWithFoo:"), "denied selectors");
  assert.ok(!h("_inheritedThing:"), "a parent's own methods are not hooked");
  assert.ok(!Object.keys(w.hooks).some(k => k.includes("_a:_b:")), "more than 6 arguments is skipped");
});

check("observational: original called exactly once with the return value passed through, in every state", () => {
  const w = world(); w.flush();
  for (const [ret, st] of [[undefined, 1], [42, 2], [false, 2], [null, 3], ["s", 4], [{ o: 1 }, 2]]) {
    w.state.rec = st; now += 200; const r = w.fire(ACTION, ret, w.rec);
    assert.strictEqual(r.calls, 1); assert.strictEqual(r.value, ret);
  }
  const d = w.fire("SBCaptureHardwareButton._handleButtonDownAtTimestamp:isAccessibilityEvent:", undefined, 24000 * 990000, true);
  assert.strictEqual(d.calls, 1);
});

check("a probe that fails everywhere never throws and never skips the original", () => {
  const w = world({ badRecognizer: true }); w.flush();
  const r = w.fire(ACTION, 7, w.rec); assert.strictEqual(r.calls, 1); assert.strictEqual(r.value, 7);
  const r2 = w.fire("SBCaptureHardwareButton._slideUpdated:", 0.5, 0.25); assert.strictEqual(r2.calls, 1);
});

check("a hook whose own reads all fail (button explodes) still calls the original", () => {
  const w = world({ buttonMethods: {} }); w.flush();
  let n = 0; const v = w.hooks[ACTION](mk([], "X", { explode: true }), () => { n++; return 5; }, mk([], "Y", { explode: true }));
  assert.strictEqual(n, 1); assert.strictEqual(v, 5);
});

check("the original raising is contained; the hook returns without throwing", () => {
  const w = world({ origThrows: true }); w.flush(); now += 500;
  const r = w.fire(ACTION, 1, w.rec); assert.strictEqual(r.calls, 1); assert.strictEqual(r.value, undefined);
  assert.ok(w.text().includes("original raised"));
});

check("events carry class, name, state, values, selector, timing and the app in front", () => {
  const w = world({ ax: true }); w.flush(); w.logs.length = 0; now += 1000; w.state.rec = 1; w.state.slide = 0;
  w.fire(ACTION, undefined, w.rec);
  const e = w.events()[0]; assert.ok(e, w.text());
  assert.ok(/#\d+ t=\d+\.\d{3} \+\d+ms/.test(e), e);
  assert.ok(e.includes("app=com.apple.camera(ax)") && e.includes("scr="), e);
  assert.ok(e.includes("[" + ACTION + "]") && e.includes("self=SBCaptureHardwareButton"), e);
  assert.ok(e.includes("a0=SBCaptureHardwareButtonFullPressRecognizer{state=1(began) name=nil"), e);
  assert.ok(e.includes("numberOfTouches=1") && e.includes("force=0.5") && e.includes("currentForce=0.75") && e.includes("translationInView=[0,0]"), e);
});

check("frontmost app falls back to the frontDisplayDidChange hook when the AX query does not exist", () => {
  const w = world(); w.flush(); const disp = mk(w.sent, "SBApplication", { methods: { bundleIdentifier: "com.example.game" } });
  w.logs.length = 0; now += 1000;
  w.hooks["SpringBoard.frontDisplayDidChange:"](w.button, () => undefined, disp);
  assert.ok(w.text().includes("front app -> com.example.game"), w.text());
  now += 1000; w.logs.length = 0; w.fire(ACTION, undefined, w.rec);
  assert.ok(w.events()[0].includes("app=com.example.game(hook)"), w.text());
});

check("mach timestamps are shown as 'ms ago'", () => {
  const w = world(); w.flush(); w.logs.length = 0; now += 1000;
  w.fire("SBCaptureHardwareButton._handleButtonDownAtTimestamp:isAccessibilityEvent:", undefined, 24000 * 999900, true);
  assert.ok(/a0=\d+\(ts 100ms ago\) a1=true/.test(w.events()[0]), w.text());
});

check("rate limit: a flood of 'changed' events is thinned, but began/ended always get through", () => {
  const w = world(); w.flush(); w.logs.length = 0; now += 5000;
  w.state.rec = 1; w.fire(ACTION, undefined, w.rec);
  w.state.rec = 2; for (let i = 0; i < 500; i++) { now += 5; w.fire(ACTION, undefined, w.rec); }       // 2.5 s of 200 Hz
  w.state.rec = 3; w.fire(ACTION, undefined, w.rec);
  const ev = w.events(); assert.ok(ev.length <= 25 * 3 + 2, "lines " + ev.length);
  assert.ok(ev[0].includes("state=1(began)") && ev[ev.length - 1].includes("state=3(ended)"));
  const ch = ev.filter(l => l.includes("state=2(changed)")); assert.ok(ch.length >= 20, "changed " + ch.length);
  const ts = ch.map(l => Number(/ t=(\d+\.\d+)/.exec(l)[1])); for (let i = 1; i < ts.length; i++) assert.ok(ts[i] - ts[i - 1] >= 0.039, "gap " + (ts[i] - ts[i - 1]));
  now += 1500; w.state.rec = 3; w.logs.length = 0; w.fire(ACTION, undefined, w.rec);
  assert.ok(w.events()[0].includes("state=3(ended)"));
});

check("rate limit: the same method closer than the gap is skipped, and the skipped count is reported", () => {
  const w = world(); w.flush(); w.logs.length = 0; now += 5000; w.state.rec = 2;
  for (let i = 0; i < 6; i++) { w.fire(ACTION, undefined, w.rec); now += 10; }
  now += 100; w.fire(ACTION, undefined, w.rec);
  const ev = w.events(); assert.ok(ev.length >= 2 && ev.length <= 3, ev.length); assert.ok(ev[ev.length - 1].includes("skipped)"), ev.join("\n"));
});

check("total line cap stops event lines with one notice, hooks keep passing calls", () => {
  const w = world({ prefs: { maxLines: 12 } }); w.flush(); w.logs.length = 0; w.state.rec = 1;
  let calls = 0; for (let i = 0; i < 100; i++) { now += 1100; const r = w.fire(ACTION, i, w.rec); calls += r.calls; assert.strictEqual(r.value, i); }
  assert.strictEqual(calls, 100); assert.ok(w.events().length <= 12, w.events().length);
  assert.strictEqual(w.text().split("line limit reached").length - 1, 1);
});

check("logging off: no probe reads, no lines, the call still goes through; switching it back on works", () => {
  const w = world({ prefs: { logging: false } }); w.flush();
  assert.strictEqual(w.ccp().length, 0, w.text());
  w.sent.length = 0; now += 1000; const r = w.fire(ACTION, 9, w.rec); assert.strictEqual(r.calls, 1); assert.strictEqual(r.value, 9);
  assert.strictEqual(w.sent.length, 0, "no message while logging is off"); assert.strictEqual(w.ccp().length, 0);
  w.prefs.logging = true; w.prefCbs.forEach(f => f()); now += 1000; w.fire(ACTION, 9, w.rec);
  assert.ok(w.events().length === 1 && w.text().includes("CCP logging on"));
  w.prefs.logging = false; w.prefCbs.forEach(f => f()); w.logs.length = 0; now += 1000; w.fire(ACTION, 9, w.rec); assert.strictEqual(w.ccp().length, 0);
});

check("switching the tweak off silences it and the call still passes", () => {
  const w = world(); w.flush(); w.switchCbs[0](false); w.logs.length = 0; now += 1000;
  const r = w.fire(ACTION, 3, w.rec); assert.strictEqual(r.value, 3); assert.strictEqual(w.events().length, 0);
});

check("values off: only class names, no getter calls on the recognizer", () => {
  const w = world({ prefs: { values: false } }); w.flush(); w.logs.length = 0; w.sent.length = 0; now += 1000;
  w.fire(ACTION, undefined, w.rec);
  assert.ok(w.events()[0].includes("a0=SBCaptureHardwareButtonFullPressRecognizer ") || w.events()[0].endsWith("a0=SBCaptureHardwareButtonFullPressRecognizer"), w.events()[0]);
  assert.ok(!w.sent.some(m => m.cls === "SBCaptureHardwareButtonFullPressRecognizer" && ["state", "force"].includes(m.sel)));
});

check("during a slide ('changed') lines are lite: slide values yes, self values and name no; began lines are full", () => {
  const w = world(); w.flush(); w.logs.length = 0; now += 1000;
  w.state.rec = 1; w.fire(ACTION, undefined, w.rec); now += 100; w.state.rec = 2; w.fire(ACTION, undefined, w.rec);
  const [began, changed] = w.events();
  assert.ok(began.includes("self=SBCaptureHardwareButton{") && began.includes("name=nil"), began);
  assert.ok(changed.includes("self=SBCaptureHardwareButton ") && !changed.includes("name=") && changed.includes("translationInView=") && changed.includes("force="), changed);
});

check("a slow probe spaces out the next 'changed' lines (main-thread cost), while began/ended are never held back", () => {
  const run = () => { const w = world(); w.flush(); w.logs.length = 0; now += 5000; w.state.rec = 2; for (let i = 0; i < 20; i++) { now += 50; w.fire(ACTION, undefined, w.rec); } return w; };
  const base = run().events().length; assert.ok(base >= 15, "baseline " + base);
  tick = 2; try {
    const w = run(), n = w.events().length; assert.ok(n >= 2 && n < base * 0.7, "lines " + n + " vs " + base);
    w.state.rec = 3; w.logs.length = 0; w.fire(ACTION, undefined, w.rec); assert.strictEqual(w.events().length, 1);
  } finally { tick = 0; }
});

check("overlay views are reported once after a press, and only when they change", () => {
  const w = world({ views: { SBCaptureButtonCoachingHUDGlyphView: [{}, {}] } }); w.flush(); w.logs.length = 0; now += 1000;
  w.fire(ACTION, undefined, w.rec); w.flush();
  assert.ok(w.text().includes("overlay views: SBCaptureButtonCoachingHUDGlyphView=2"), w.text());
  now += 2000; w.logs.length = 0; w.fire(ACTION, undefined, w.rec); w.flush(); assert.ok(!w.text().includes("overlay views"));
});

check("dump again re-runs the dump once and switches itself off", () => {
  const w = world(); w.flush(); w.logs.length = 0; w.prefs.dumpAgain = true; w.prefCbs.forEach(f => f()); w.flush();
  assert.ok(w.text().includes("CCP dump: again"), w.text()); assert.strictEqual(w.prefs.dumpAgain, false); assert.strictEqual(w.text().split("dump: again").length - 1, 1);
});

check("round two: autoHookOwned also hooks methods of related classes found in the dump", () => {
  const w = world({ prefs: { autoHookOwned: true } }); w.flush();
  assert.ok(w.text().includes("class SBCaptureHardwareButtonFullPressRecognizer"), w.text());
});

check("the summary line lists call counts, only when they changed", () => {
  const w = world(); w.flush(); now += 1000; w.fire(ACTION, undefined, w.rec); w.logs.length = 0; w.everys[0].f();
  assert.ok(/calls so far: SBCaptureHardwareButton\._captureButtonGestureRecognizerAction:=1/.test(w.text()), w.text());
  w.logs.length = 0; w.everys[0].f(); assert.ok(!w.text().includes("calls so far"));
});

check("read-only contract: only reads are sent to SpringBoard objects, and none of the hooked button selectors is ever sent", () => {
  const w = world(); w.flush(); now += 1000;
  for (const st of [1, 2, 3]) { w.state.rec = st; now += 100; w.fire(ACTION, undefined, w.rec); }
  w.fire("SBCaptureHardwareButton._slideUpdated:", undefined, 0.3); w.flush();
  const sels = new Set(w.sent.map(m => m.sel)), bad = [...sels].filter(s => !/^(respondsToSelector:|class|superclass|instancesRespondToSelector:|_shortMethodDescription|_ivarDescription|valueForKey:|sharedApplication|captureHardwareButton|processInfo|systemUptime|bundleIdentifier|state|name|numberOfTouches|isEnabled|force|translationInView:|velocityInView:|locationInView:|slideProgress|isPressedDown|currentForce|description|_accessibilityFrontMostApplication|screenIsOn|sharedInstanceForMainDisplay)$/.test(s));
  assert.deepStrictEqual(bad, []);
  for (const k of KNOWN.concat(["_slideUpdated:"])) assert.ok(!sels.has(k), k + " was sent");
});

check("every log line is plain ASCII and under 950 characters", () => {
  const w = world(); w.flush(); now += 1000; w.fire(ACTION, undefined, w.rec);
  for (const l of w.logs) { assert.ok(/^[\x20-\x7e]*$/.test(l), l); assert.ok(l.length < 950, l.length); }
});

check("a class that is missing is reported, not thrown", () => {
  const w0 = world(); assert.ok(w0);
  const logs = []; const env = { cls: () => null, pref: () => null, setPref() { }, log: s => logs.push(s), device: {}, hook: () => false, after() { }, every() { }, onPrefs() { }, onSwitch() { }, views: () => [] };
  new Function(...Object.keys(env), SRC)(...Object.values(env));
  assert.ok(logs.some(l => l.includes("SBCaptureHardwareButton does not exist")), logs.join("\n"));
});

Date.now = realNow;
check("0.3.0 events: the recognizer hooks read the button event, log only changes, always call the original", () => {
  const sent = [];
  const ev = mk(sent, "_UIDynamicButtonEvent", { methods: { _shortMethodDescription: "in _UIDynamicButtonEvent:\n\t\t- (double)slideOffset;\n\t\t- (long long)phase;\n\t\t- (void)setFoo:(id)a;", slideOffset: 0.25, phase: 1 }, responds: ["slideOffset", "phase"] });
  const w = world({ prefs: { events: true, autoHook: false, values: false } }); w.flush();
  const key = "_UIAbstractDynamicButtonGestureRecognizer._dynamicButtonsChanged:withEvent:";
  assert.ok(w.hooks[key], "hook installed");
  const set = mk(sent, "__NSSetM", { methods: { allObjects: [], count: 1 } });
  w.logs.length = 0; const r = w.fire(key, 7, set, ev); assert.strictEqual(r.value, 7); assert.strictEqual(r.calls, 1);
  now += 100; w.fire(key, 7, set, ev); now += 100; w.fire(key, 7, set, ev);
  assert.ok(w.events().length <= 2, "identical bodies are not logged twice: " + w.events().length);
  assert.ok(w.text().includes("slideOffset=0.25"), w.text());
});

console.log("all " + passed + " passed");
