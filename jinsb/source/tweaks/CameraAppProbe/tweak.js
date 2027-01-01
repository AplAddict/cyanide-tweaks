// Camera App Probe for jinsb (iOS 27). A read-only diagnostic that runs INSIDE the Camera app (package "app": com.apple.camera).
//
// Question it answers: how does the Camera app itself receive a light press and a slide on Camera Control? (SpringBoard's
// own Camera Control recognizer only ever saw full clicks.) It logs which UIKit events reach the app, what the UIKit "dynamic
// button" recognizer gets, which interactions and recognizers live in the app's views, and (when a class looks relevant) the
// calls on it. It changes nothing.
//
// Rules this file keeps:
//  * Every hook calls orig() exactly once and returns what it returned. Nothing is changed, blocked or sent.
//  * Every probe is inside try/catch. Lines are rate limited: a few per key per gesture, then a count, and a cap in total.
//  * Only reads: class, respondsToSelector:, getters found by name, description. Class names here are guesses, only looked up.
//  * "---- gap N s ----" lines separate gestures: do one gesture, wait two seconds, do the next.
const VERSION = "0.1.0";
const START = Date.now();
const MAX_LINES = 2500, PER_KEY = 10, GAP_MS = 1500;

const bool = (k, d) => { const v = pref(k); return v === null || v === undefined ? d : (v === true || v === 1 || v === "true" || v === "1"); };
const trunc = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n) + "..." : s; };
const send = (o, sel, ...a) => o.call(sel, ...a);
const has = (o, sel) => { try { return !!o && !!o.call("respondsToSelector:", sel); } catch (e) { return false; } };
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v) && typeof v.call === "function";
function clsName(o) { try { const s = String(o.call("class")), m = /^<?([A-Za-z_][\w.$]*)/.exec(s); return m ? m[1] : trunc(s, 40); } catch (e) { return "?"; } }
function describe(v) {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "string") return JSON.stringify(trunc(v, 60));
  if (Array.isArray(v)) return "[" + v.slice(0, 6).map(describe).join(",") + (v.length > 6 ? ",..." : "") + "]";
  if (isObj(v)) return clsName(v) + " " + trunc(String(v), 70);
  return trunc(String(v), 40);
}
function toList(x) {                               // an NSArray / NSSet / JS array as a JS array (max 400)
  try {
    if (!x) return [];
    if (Array.isArray(x)) return x.slice(0, 400);
    if (has(x, "allObjects")) return toList(send(x, "allObjects"));
    if (has(x, "count") && has(x, "objectAtIndex:")) { const n = Math.min(Number(send(x, "count")) || 0, 400), out = []; for (let i = 0; i < n; i++) out.push(send(x, "objectAtIndex:", i)); return out; }
  } catch (e) { }
  return [];
}

// ---------------- logging with limits ----------------
const S = { lines: 0, last: 0, errors: 0, stopped: false };
const counts = {};
function clean(s) { return trunc(String(s).replace(/\s*\n\s*/g, " / ").replace(/[^\x20-\x7e]/g, "?"), 900); }
function raw(s) { try { if (S.lines >= MAX_LINES) { if (!S.stopped) { S.stopped = true; log("CAP line limit reached (" + MAX_LINES + ")"); } return; } S.lines++; log(clean(s)); } catch (e) { } }
function oops(where, e) { if (S.errors++ < 12) raw("CAP internal error (ignored) in " + where + ": " + trunc(e, 200)); }
function say(tag, text) {                          // dump lines: chunked
  if (!bool("logging", true)) return;
  let rest = String(text), n = 0;
  while (rest.length > 420 && n < 12) { let cut = rest.lastIndexOf(" ", 420); if (cut < 340) cut = 420; raw("CAP " + tag + ": " + rest.slice(0, cut)); rest = rest.slice(cut).replace(/^ /, ""); n++; }
  raw("CAP " + tag + ": " + rest);
}
function ev(key, text) {                           // event lines: the first few per key in each gesture, then a count now and then
  if (!bool("logging", true)) return;
  const now = Date.now();
  if (S.last && now - S.last > GAP_MS) { raw("CAP ---- gap " + ((now - S.last) / 1000).toFixed(1) + " s ----"); for (const k in counts) counts[k] = 0; }
  S.last = now;
  const c = counts[key] = (counts[key] || 0) + 1;
  if (c <= PER_KEY || c % 100 === 0) raw("CAP t=" + ((now - START) / 1000).toFixed(2) + " " + key + (c > PER_KEY ? " (call " + c + ")" : "") + ": " + text);
}

// ---------------- reading a value off an object ----------------
const READ = ["type", "phase", "force", "state", "_position", "_positionDelta", "_normalizedForce", "_isTouching", "_phase", "_stage", "_touchMajorRadius", "isCaptureButtonFullyPressed", "value", "index"];
function readers(o) {
  const bits = [];
  for (const g of READ) { if (has(o, g)) { try { bits.push(g + "=" + describe(send(o, g))); } catch (e) { bits.push(g + "=!"); } } }
  return bits.join(" ");
}
function objects(list, cap) { return toList(list).slice(0, cap || 3).map(o => clsName(o) + "{" + readers(o) + "}").join(" "); }

// ---------------- hooks ----------------
const hooked = {};
function install(cname, sel, fn) {
  const key = cname + " " + sel; if (key in hooked) return hooked[key];
  let ok = false;
  try { ok = !!hook(cname, sel, fn); } catch (e) { oops("hook " + key, e); }
  return hooked[key] = ok;
}
function tryHooks(cname, sels, make) {
  const c = cls(cname), yes = [], no = [];
  if (!c) { say("hooks", cname + " does not exist"); return yes; }
  for (const sel of sels) {
    let present = true; try { present = !!send(c, "instancesRespondToSelector:", sel); } catch (e) { }
    (present && install(cname, sel, make(cname, sel)) ? yes : no).push(sel);
  }
  say("hooks", cname + " in: " + (yes.join(", ") || "none") + (no.length ? " | not hooked: " + no.join(", ") : ""));
  return yes;
}
const seenRec = {};
function recognizerWrapper(label) {
  return (self, orig, set, event) => {
    const r = orig();
    try {
      const key = label;
      const id = clsName(self) + "@" + trunc(String(self), 200);
      if (!seenRec[id] && Object.keys(seenRec).length < 6) { seenRec[id] = 1; ev("recognizer seen", id + " name=" + describe(has(self, "name") ? send(self, "name") : null) + " view=" + describe(has(self, "view") ? send(self, "view") : null)); }
      ev(key, "state=" + describe(has(self, "state") ? send(self, "state") : null) + " event=" + (event ? clsName(event) + " " + readers(event) : "nil") + " objects=" + objects(set, 3));
    } catch (e) { oops(label, e); }
    return r;
  };
}
function eventWrapper() {
  return (self, orig, event) => {
    const r = orig();
    try {
      const name = event ? clsName(event) : "nil";
      if (name === "UITouchesEvent") { ev("touches event", "(ignored)"); return r; }
      let extra = readers(event);
      if (has(event, "allPresses")) extra += " presses=" + objects(send(event, "allPresses"), 3);
      ev("sendEvent " + name, extra);
    } catch (e) { oops("sendEvent", e); }
    return r;
  };
}
// Any method found by the scan: pass the call on, say what came in and what went out.
function genericWrapper(cname, sel) {
  const label = cname + "." + sel;
  return (self, orig, ...args) => {
    const r = orig();
    try { ev(label, "args=" + args.map(describe).join(" | ") + " -> " + describe(r)); } catch (e) { oops(label, e); }
    return r;
  };
}

// ---------------- methods of a class ----------------
function strip(s) { let d = 0, text = "", cur = "", first = null; for (const ch of s) { if (ch === "(") { if (d++ > 0) cur += ch; else cur = ""; } else if (ch === ")") { if (d <= 0) continue; if (--d === 0) { if (first === null) first = cur.trim(); } else cur += ch; } else if (d > 0) cur += ch; else text += ch; } return { text, first }; }
function parseMethods(text) {
  const out = []; let owner = null;
  for (const line of String(text).split("\n")) {
    const h = /^\s*in\s+([\w.$]+)\s*:/.exec(line); if (h) { owner = h[1]; continue; }
    const m = /^\s*([-+])\s*(\(.*)$/.exec(line); if (!m) continue;
    const p = strip(m[2]), body = p.text.replace(/;.*$/, ""), parts = body.match(/[A-Za-z_]\w*:/g);
    const sel = parts ? parts.join("") : ((/[A-Za-z_]\w*/.exec(body) || [""])[0]);
    if (sel) out.push({ kind: m[1], sel, argc: parts ? parts.length : 0, owner });
  }
  return out;
}
const DENY = /^(init|dealloc|\.cxx_destruct|description|debugDescription|hash|isEqual:|class$|superclass$|copy|mutableCopy|retain|release|autorelease|self$|zone$|_tryRetain|_isDeallocating|isProxy|isKindOfClass:|isMemberOfClass:|respondsToSelector:|conformsToProtocol:|performSelector|forwardingTargetForSelector:|methodSignatureForSelector:|forwardInvocation:|dealloc)/;
const WANT = /slid|press|button|event|control|haptic|touch|begin|end|chang|cancel|select|index|interact|fidel|zoom|hold|click|tap|force|light|engag|updat|activat|gesture|handle/i;
function ownMethods(cname) {
  const c = cls(cname); if (!c) return [];
  try { return parseMethods(String(send(c, "_shortMethodDescription"))).filter(m => m.kind === "-" && (!m.owner || m.owner === cname)); } catch (e) { oops("methods " + cname, e); return []; }
}

// ---------------- candidate classes by name (unverified guesses: only looked up) ----------------
const CANDIDATES = ["AVCaptureEventInteraction", "AVCaptureSlider", "AVCaptureIndexPicker", "AVCaptureSystemZoomSlider", "AVCaptureSystemExposureBiasSlider",
  "AVCaptureControl", "AVCaptureSession", "_UIDynamicButton", "_UIDynamicButtonEvent", "_UIAbstractDynamicButtonGestureRecognizer", "UIPressesEvent",
  "CAMCaptureButton", "CAMHardwareButton", "CAMCameraControl", "CAMCameraControlsManager", "CAMPhysicalButtonsController", "CAMHardwareButtonEventHandler",
  "CAMViewfinderViewController", "CAMApplicationDelegate", "CAMCameraView", "CAMTopBar", "CAMZoomControl"];
const doneClass = {};
function adopt(cname, why) {                       // log the methods of a class once and hook the ones that look relevant
  if (doneClass[cname] || !cls(cname)) return;
  doneClass[cname] = 1;
  const ms = ownMethods(cname);
  say("class " + cname + " (" + why + ")", ms.length + " own methods: " + ms.map(m => m.sel).join(" "));
  if (!bool("hookFound", true)) return;
  const pick = ms.filter(m => m.argc <= 3 && !DENY.test(m.sel) && WANT.test(m.sel)).slice(0, 25).map(m => m.sel);
  if (pick.length) tryHooks(cname, pick, genericWrapper);
}

// ---------------- the views and what they carry ----------------
const foundKinds = {};
let scans = 0;
function note(kind, name, where) {
  const k = kind + " " + name; if (foundKinds[k] || Object.keys(foundKinds).length > 120) return false;
  foundKinds[k] = 1; say(kind, name + (where ? " on " + where : "")); return true;
}
function scan(why) {
  scans++;
  try {
    const app = send(cls("UIApplication"), "sharedApplication");
    if (scans === 1) {
      try { const d = send(app, "delegate"); if (d) { say("delegate", clsName(d)); adopt(clsName(d), "delegate"); } } catch (e) { oops("delegate", e); }
    }
    const queue = toList(has(app, "windows") ? send(app, "windows") : []);
    let n = 0;
    while (queue.length && n < 700) {
      const v = queue.shift(); n++;
      const vn = clsName(v);
      if (/Capture|Control|Button|Slider|Picker|Hardware|Press/i.test(vn) && !/^(UIButton|_UIButton|UIControl)$/.test(vn)) note("view", vn, "");
      if (has(v, "interactions")) for (const it of toList(send(v, "interactions"))) { const nm = clsName(it); if (note("interaction", nm, vn)) adopt(nm, "interaction"); }
      if (has(v, "gestureRecognizers")) for (const g of toList(send(v, "gestureRecognizers"))) { const nm = clsName(g); if (/Button|Press|Dynamic|Capture|Slide|Hardware/i.test(nm) || !/^(UI|_UI)/.test(nm)) { if (note("recognizer", nm, vn)) adopt(nm, "recognizer"); } }
      if (has(v, "subviews")) for (const s of toList(send(v, "subviews"))) queue.push(s);
    }
    say("scan " + scans, why + ": " + n + " views looked at");
  } catch (e) { oops("scan", e); }
}

// ---------------- start ----------------
function start() {
  let bundle = "?";
  try { bundle = String(send(send(cls("NSBundle"), "mainBundle"), "bundleIdentifier")); } catch (e) { }
  say("start", "Camera App Probe " + VERSION + " in " + bundle + " device=" + JSON.stringify(device));
  if (bundle !== "?" && bundle !== "com.apple.camera") say("warning", "this probe is meant for com.apple.camera, not " + bundle);
  const present = [], absent = [];
  for (const n of CANDIDATES) (cls(n) ? present : absent).push(n);
  say("classes present", present.join(", ") || "none"); say("classes absent", absent.join(", ") || "none");
  tryHooks("_UIAbstractDynamicButtonGestureRecognizer", ["_dynamicButtonsBegan:withEvent:", "_dynamicButtonsChanged:withEvent:", "_dynamicButtonsEnded:withEvent:", "_dynamicButtonsCancelled:withEvent:"], (c, sel) => recognizerWrapper("recognizer " + sel));
  if (bool("events", true)) tryHooks("UIApplication", ["sendEvent:"], () => eventWrapper());
  for (const n of ["AVCaptureEventInteraction", "CAMCaptureButton", "CAMHardwareButton", "CAMCameraControl", "CAMPhysicalButtonsController"]) adopt(n, "candidate");
  say("ready", "Now, in Camera: light press (wait 2 s) x3, slide up and down (wait 2 s) x3, full click (wait 2 s), double click. Then share the log.");
  after(1.5, () => scan("first"));
  let runs = 0; const stop = every(4, () => { runs++; scan("again " + runs); if (runs >= 8 && typeof stop === "function") stop(); });
}
try { start(); } catch (e) { oops("start", e); }
