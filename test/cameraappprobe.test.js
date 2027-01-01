// Mock-runtime tests for the Camera App Probe. Logic only: the class names and selectors are invented stand-ins. Nothing here proves what the phone does.
const fs = require("fs"), assert = require("assert");
const SRC = fs.readFileSync(__dirname + "/../jinsb/source/tweaks/CameraAppProbe/tweak.js", "utf8");
const PKG = JSON.parse(fs.readFileSync(__dirname + "/../jinsb/source/tweaks/CameraAppProbe/package.json", "utf8"));
let passed = 0, now = 1.8e12; Date.now = () => now;
function check(name, fn) { try { fn(); passed++; } catch (e) { console.log("FAIL " + name + "\n  " + String(e.message).split("\n").slice(-8).join("\n  ")); process.exitCode = 1; } }

function obj(cname, methods, extra) {
  const table = Object.assign({ class: () => cls_(cname) || { toString: () => "<" + cname + ">" } }, methods || {});
  return new Proxy({}, { get: (t, k) => k === "call" ? (sel, ...a) => {
    if (sel === "respondsToSelector:") return a[0] in table || a[0] === "class" || a[0] === "description";
    if (!(sel in table)) throw new Error("unrecognized selector " + sel);
    const m = table[sel]; return typeof m === "function" ? m(...a) : m;
  } : (k === "toString" || k === Symbol.toPrimitive) ? () => (extra && extra.desc) || "<" + cname + ": 0x1>" : undefined });
}
const classes = {};
function cls_(name) { return classes[name] || null; }
function mkClass(name, methods, own) {
  const c = obj("Class " + name, Object.assign({ "instancesRespondToSelector:": sel => (own || []).includes(sel) || !own }, methods), { desc: name });
  classes[name] = c; return c;
}
function world(opts) {
  opts = opts || {};
  for (const k in classes) delete classes[k];
  const logs = [], hooks = {}, afters = [], everys = [], origs = {};
  const views = opts.views || [];
  const windows = [obj("UIWindow", { subviews: views })];
  const app = obj("UIApplication", { windows, delegate: obj("CAMApplicationDelegate", {}) });
  mkClass("UIApplication", { sharedApplication: () => app });
  mkClass("NSBundle", { mainBundle: () => obj("NSBundle", { bundleIdentifier: opts.bundle || "com.apple.camera" }) });
  mkClass("_UIAbstractDynamicButtonGestureRecognizer", {});
  mkClass("CAMApplicationDelegate", { _shortMethodDescription: "in CAMApplicationDelegate:\n\t- (void)_handleHardwareButtonEvent:(id)a;" });
  for (const [n, txt] of Object.entries(opts.classes || {})) mkClass(n, { _shortMethodDescription: txt });
  const prefs = Object.assign({ logging: true, events: true, hookFound: true }, opts.prefs);
  const fnBody = "return (function(cls, hook, log, after, every, pref, device){" + SRC + "\n});";
  const run = new Function(fnBody)();
  run(cls_, (c, sel, fn) => { if (opts.noClass === c || !classes[c]) return false; hooks[c + " " + sel] = fn; return true; }, s => logs.push(s), (s, f) => afters.push([s, f]), (s, f) => { const st = () => { everys.length = 0; }; everys.push(f); return st; }, k => (k in prefs ? prefs[k] : null), { model: "iPhone18,2" });
  const w = { logs, hooks, afters, everys, has: s => logs.some(l => l.includes(s)), joined: () => logs.join("\n") };
  w.call = (key, ...args) => { let n = 0; const r = hooks[key]("self", () => { n++; return "orig"; }, ...args); return { r, n }; };
  return w;
}

check("package targets the Camera app and is read-only", () => {
  assert.strictEqual(PKG.id, "izip.camera-app-probe"); assert.strictEqual(PKG.app, "com.apple.camera"); assert.strictEqual(PKG.version, "0.1.0");
  const keys = PKG.prefs.filter(p => p.key).map(p => p.key); assert.strictEqual(new Set(keys).size, keys.length);
  assert.ok(!/discord(app)?\.com\/api\/webhooks|https?:\/\/[^\s"']*token/i.test(SRC + JSON.stringify(PKG)));
});
check("starts, logs the process and which candidate classes exist, hooks the recognizer and sendEvent", () => {
  const w = world({});
  assert.ok(w.has("Camera App Probe 0.1.0 in com.apple.camera"), w.joined());
  assert.ok(w.has("classes present: ") && w.has("classes absent: "));
  assert.ok(w.hooks["_UIAbstractDynamicButtonGestureRecognizer _dynamicButtonsChanged:withEvent:"]);
  assert.ok(w.hooks["UIApplication sendEvent:"]);
  assert.ok(w.logs.every(l => l.startsWith("CAP ")), w.joined());
});
check("a different app is named in a warning, not an error", () => { assert.ok(world({ bundle: "com.example.x" }).has("meant for com.apple.camera")); });
check("every hook calls the original exactly once and returns its value", () => {
  const w = world({});
  for (const k of Object.keys(w.hooks)) { const { r, n } = w.call(k, [], null); assert.strictEqual(n, 1, k); assert.strictEqual(r, "orig", k); }
});
check("dynamic button recognizer: event and carried objects are logged with their values", () => {
  const w = world({});
  const b = obj("_UIDynamicButton", { _position: [NaN, 0.31], _normalizedForce: 0.2, _isTouching: true, _phase: 2 });
  const e = obj("_UIDynamicButtonEvent", { type: 14 });
  w.call("_UIAbstractDynamicButtonGestureRecognizer _dynamicButtonsChanged:withEvent:", [b], e);
  assert.ok(w.has("recognizer _dynamicButtonsChanged:withEvent:") && w.has("_position=[NaN,0.31]") && w.has("_normalizedForce=0.2") && w.has("_UIDynamicButtonEvent type=14"), w.joined());
});
check("sendEvent: touches are not logged one by one, other events are, with presses", () => {
  const w = world({});
  w.call("UIApplication sendEvent:", obj("UITouchesEvent", {}));
  w.call("UIApplication sendEvent:", obj("UIPressesEvent", { type: 3, allPresses: [obj("UIPress", { type: 1, force: 0.4, phase: 1 })] }));
  assert.ok(w.has("sendEvent UIPressesEvent") && w.has("UIPress{type=1 phase=1 force=0.4}"), w.joined());
  assert.ok(!w.has("sendEvent UITouchesEvent"));
});
check("events off: sendEvent is not hooked", () => { assert.ok(!world({ prefs: { events: false } }).hooks["UIApplication sendEvent:"]); });
check("per key throttle, then a count; a gap separates gestures and resets the count", () => {
  const w = world({}); const k = "_UIAbstractDynamicButtonGestureRecognizer _dynamicButtonsChanged:withEvent:"; const b = obj("B", { _position: [0, 0.1] });
  const before = w.logs.length;
  for (let i = 0; i < 250; i++) { now += 20; w.call(k, [b], null); }
  const n = w.logs.length - before; assert.ok(n >= 10 && n <= 14, "lines " + n);
  now += 3000; w.call(k, [b], null); assert.ok(w.has("---- gap 3"), w.joined().slice(-400));
  assert.ok(w.logs[w.logs.length - 1].includes("recognizer _dynamicButtonsChanged:withEvent:") && !w.logs[w.logs.length - 1].includes("(call"));
});
check("a scan finds an interaction on a view, lists its methods and hooks the relevant ones", () => {
  const it = obj("AVCaptureEventInteraction", {});
  const view = obj("CAMViewfinderView", { interactions: [it], subviews: [], gestureRecognizers: [] });
  const w = world({ views: [view], classes: { AVCaptureEventInteraction: "in AVCaptureEventInteraction:\n\t- (void)_handlePrimaryEvent:(id)a;\n\t- (void)setSlideValue:(double)a;\n\t- (id)init;\n\t- (void)unrelatedThing;\n\t- (void)_a:(id)a _b:(id)b _c:(id)c _d:(id)d;" } });
  w.afters[0][1]();
  assert.ok(w.has("interaction: AVCaptureEventInteraction on CAMViewfinderView"), w.joined());
  assert.ok(w.hooks["AVCaptureEventInteraction _handlePrimaryEvent:"] && w.hooks["AVCaptureEventInteraction setSlideValue:"]);
  assert.ok(!w.hooks["AVCaptureEventInteraction init"] && !w.hooks["AVCaptureEventInteraction unrelatedThing"] && !w.hooks["AVCaptureEventInteraction _a:_b:_c:_d:"]);
  const { r, n } = w.call("AVCaptureEventInteraction setSlideValue:", 0.5); assert.strictEqual(n, 1); assert.strictEqual(r, "orig"); assert.ok(w.has("AVCaptureEventInteraction.setSlideValue:: args=0.5"), w.joined());
});
check("hookFound off: methods are listed but not hooked", () => {
  const w = world({ prefs: { hookFound: false }, classes: { AVCaptureEventInteraction: "in AVCaptureEventInteraction:\n\t- (void)_handlePrimaryEvent:(id)a;" } });
  assert.ok(w.has("class AVCaptureEventInteraction") && !w.hooks["AVCaptureEventInteraction _handlePrimaryEvent:"]);
});
check("a class that throws on every message never throws out of the probe", () => {
  const bad = obj("Bad", {}); const boom = new Proxy({}, { get: (t, k) => k === "call" ? () => { throw new Error("boom"); } : () => "<Bad>" });
  const w = world({ views: [boom] }); w.afters[0][1]();
  const { n } = w.call("UIApplication sendEvent:", boom); assert.strictEqual(n, 1);
  w.call("_UIAbstractDynamicButtonGestureRecognizer _dynamicButtonsBegan:withEvent:", boom, boom);
});
check("scans repeat (every 4 s) and a view tree that loops does not hang", () => {
  const a = obj("A", { interactions: [], gestureRecognizers: [], subviews: [] }); const kids = []; for (let i = 0; i < 3000; i++) kids.push(a);
  const w = world({ views: kids }); const t = Date.now(); w.afters[0][1](); assert.ok(w.has("views looked at") && w.everys.length === 1);
});
check("logging off writes only the cap/none", () => { const w = world({ prefs: { logging: false } }); assert.strictEqual(w.logs.length, 0, w.joined()); });
check("total line cap", () => {
  const w = world({}); const k = "UIApplication sendEvent:";
  for (let i = 0; i < 6000; i++) { now += 2000; w.call(k, obj("UIPressesEvent" + (i % 90), {})); }
  assert.ok(w.logs.length <= 2502 && w.has("line limit reached"), String(w.logs.length));
});
console.log("cameraappprobe: " + passed + " checks passed");
