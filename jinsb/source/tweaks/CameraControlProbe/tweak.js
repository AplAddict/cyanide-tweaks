// Camera Control Probe for jinsb (iOS 27). A read-only diagnostic: it changes nothing.
//
// It watches SBCaptureHardwareButton (the SpringBoard object behind the Camera Control button) and logs what happens when
// the button is touched, pressed or slid: which methods run, which recognizers (class, name, state) and values come with
// them, timing, and the app in front. A one-shot dump at the start lists the button's methods and variables, so the real
// selector names are learned even where a guessed hook never fires.
//
// Rules this file keeps:
//  * Every hook calls orig() exactly once and returns what it returned. Nothing is changed, blocked or sent.
//  * Every probe is inside try/catch. A probe that fails is skipped (and counted), never thrown.
//  * Lines are rate limited (per second, per method, in total). Setting "logging" off makes the hooks pass the call on.
//  * Messages are only reads: class, respondsToSelector:, valueForKey:, description, state, getters found by the dump.
// Everything that came from the web (class names) is unverified and is only ever looked up, never assumed.
const VERSION = "0.3.0";
const START = Date.now();
const TARGET = "SBCaptureHardwareButton";
const CHUNK = 420;

// What two working scripts (PullOver Pro 1.1.2, Triggr Lite 1.0.6) already use on this class: these exist on iOS 27.
const KNOWN = ["_captureButtonGestureRecognizerAction:", "_handleButtonDownAtTimestamp:isAccessibilityEvent:", "_handleButtonUpAtTimestamp:forDownTimestamp:isAccessibilityEvent:"];
// Guesses by analogy with SBLockHardwareButton / SBVolumeHardwareButton. They are hooked only if the class answers to them.
const GUESSES = ["buttonDown:", "buttonUp:", "_buttonDown:", "_buttonUp:", "_handleButtonDown:", "_handleButtonUp:"];
// Class names. Names from Triggr Lite / PullOver are verified on iOS 27; the rest are UNVERIFIED (public web: iOS 18.x class
// lists, and plain guesses). A class that does not exist is only reported as absent.
const RELATED = ["SBCaptureHardwareButtonFullPressRecognizer", "SBCaptureHardwareButtonAppActivator", "SBCaptureButtonSession", "SBCaptureButtonInteraction",
  "SBCaptureButtonContext", "SBCaptureButtonPolicy", "SBCaptureButtonBehavior", "SBCaptureButtonBehaviorResolver", "SBCaptureButtonSuppressionManager",
  "SBCaptureButtonCoachingController", "SBCaptureButtonScanningModeResource", "SBCaptureButtonLowLatencyPose", "SBCaptureButtonRestrictionCoordinator",
  "SBCaptureButtonAppConfigurationCoordinator", "SBCaptureButtonDispatchingDeferrer", "SBCaptureButtonSettings", "SBCaptureApplicationCenter", "SBHardwareButton", "SBHardwareButtonService",
  "SBCameraOverlayUISceneController", "_UIAbstractDynamicButtonGestureRecognizer", "SBCameraControl", "SBCameraHardwareButton", "CAMCaptureCameraControl", "CSCameraControl"];
const OVERLAY_VIEWS = ["SBCaptureButtonCoachingHUDLabelWrapperView", "SBCaptureButtonCoachingHUDGlyphView", "SBCaptureButtonCoachingHUDButtonHighlight", "SBCaptureButtonCoachingHUDLabel"];

// Seen on the phone in the 0.1.0 dump (iOS 27.0.1): SBCameraHardwareButton and the UIKit "dynamic button" recognizer. These are the only hooks
// placed by default now; the 0.1.0 "watch every method the dump found" mode (42 hooks plus getter reads) ended SpringBoard on the first touch.
const CUR_CAM = ["handleButtonEvent:", "performActionsForButtonDown:", "performActionsForButtonUp:", "performActionsForButtonLongPress:", "cancelHardwareButtonPress",
  "_deferCameraPressesToApplication:", "_deferCameraPressesToSpringBoard", "_deferToForegroundApp", "physicalButtonSceneOverridesDidChange:"];
const CUR_REC = ["_dynamicButtonsBegan:withEvent:", "_dynamicButtonsChanged:withEvent:", "_dynamicButtonsEnded:withEvent:", "_dynamicButtonsCancelled:withEvent:"];
const FIXED = ["isEnabled", "numberOfTouches", "isPressed", "isButtonDown", "isDown", "force", "maximumPossibleForce", "pressure", "progress", "position", "value",
  "delta", "translation", "velocity", "stage", "phase", "intensity", "slideValue", "isSliding", "isCaptureButtonFullyPressed", "_isCaptureButtonFullyPressed", "captureButtonClickCount"];
const WITH_VIEW = ["translationInView:", "velocityInView:", "locationInView:"];       // take a view; nil means the window
const VALUE_RE = /force|pressure|position|progress|delta|translation|velocity|slide|slid|offset|stage|phase|distance|fraction|ratio|swipe|intensity|press|down|touch|click|state|enabled|active/i;
const NOT_GETTER = /^_?(set|reset|update|handle|did|will|begin|end|cancel|start|stop|send|post|fire|perform|invalidate|remove|add|clear|release|dismiss|present|launch|activate|consume|defer|acquire|take|request|log|dump|description|debug|hash|init|copy|new|notify|deliver|dispatch|schedule|enqueue|evaluate|process)/i;
const DENY = /^(init|dealloc|\.cxx_destruct|description|debugDescription|hash|isEqual:|class$|superclass$|copy|mutableCopy|retain|release|autorelease|self$|zone$|_tryRetain|_isDeallocating|isProxy|isKindOfClass:|isMemberOfClass:|respondsToSelector:|conformsToProtocol:|performSelector|forward|methodSignatureForSelector:|valueForKey:|valueForUndefinedKey:|setValue:|addObserver|removeObserver|observeValue|willChangeValueFor|didChangeValueFor|succinct|_shortMethodDescription|_methodDescription|_ivarDescription|_briefDescription|allowsWeakReference|retainWeakReference|alloc|new$|awakeFromNib)/;
const INTEREST = /defer|dispatch|fidelity|full|inhibit|button|press|gestur|recogni|touch|slid|swipe|force|pressure|click|haptic|tap|hold|scann|stationary|suppress|activat|capture|camera|event|begin|end|cancel|chang|down|up[A-Z:]|position|progress|delta|value|intensit|stage|light|pose|session|behavior|policy|interact|launch|state/i;
const FORCE_RE = /[Dd]own|Up[A-Z:]|[Pp]ress|[Cc]lick|[Bb]egin|End|[Cc]ancel|Tap|[Hh]old|[Ss]tart|[Ss]top/;
const SKIP_CLASS = /^(NS|__NS|_NS|UI|_UI|CA|OS_|BS|FB|CF|__CF|_CF)/;
// Classes whose own zero-argument getters are ALL read (their names are not known in advance): the UIKit button event and what it carries.
const LOOSE = /DynamicButton|PhysicalButton|ButtonEvent|ButtonTouch|ButtonPress/;
const STATES = ["possible", "began", "changed", "ended", "cancelled", "failed"];

// ---------------- small helpers: none of them throws ----------------
const bool = (k, d) => { const v = pref(k); return v === null || v === undefined ? d : (v === true || v === 1 || v === "true" || v === "1"); };
const num = (k, d) => { const v = pref(k); const n = Number(v); return v === null || v === undefined || v === "" || !isFinite(n) ? d : n; };
const trunc = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n) + "..." : s; };
const send = (o, sel, ...a) => o.call(sel, ...a);
const has = (o, sel) => { try { return !!o && !!o.call("respondsToSelector:", sel); } catch (e) { return false; } };
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v) && typeof v.call === "function";
function clsName(o) {
  try { const s = String(o.call("class")), m = /^<?([A-Za-z_][\w.$]*)/.exec(s); return m ? m[1] : trunc(s, 40); } catch (e) { return "?"; }
}
function chainOf(c) {                            // the superclasses of a class handle, nearest first
  const out = [];
  try { for (let k = c, i = 0; k && i < 10; i++) { const n = /^<?([A-Za-z_][\w.$]*)/.exec(String(k)); if (!n || out.includes(n[1])) break; out.push(n[1]); k = k.call("superclass"); } } catch (e) { }
  return out;
}

const cfg = { active: true };
function readCfg() {
  cfg.logging = bool("logging", true); cfg.dump = bool("dump", true); cfg.related = bool("dumpRelated", true); cfg.ivars = bool("probeIvars", true);
  cfg.autoHook = bool("autoHook", false); cfg.owned = bool("autoHookOwned", false); cfg.values = bool("values", false); cfg.events = bool("events", true); cfg.viewProbe = bool("viewProbe", true);
  cfg.maxPerSec = Math.max(1, num("maxPerSec", 25)); cfg.minGapMs = Math.max(0, num("minGapMs", 40)); cfg.maxLines = Math.max(10, num("maxLines", 1500));
}

// ---------------- logging with limits ----------------
const L = { lines: 0, winStart: 0, winCount: 0, winSkipped: 0, stopped: false, last: 0, dumpLines: 0, errors: 0 };
const keys = {}, counts = {};
let seq = 0, busy = false;
function raw(s) { try { log(trunc(String(s).replace(/\s*\n\s*/g, " / ").replace(/[^\x20-\x7e]/g, "?"), 900)); } catch (e) { } }   // one plain ASCII line each
function oops(where, e) { if (L.errors++ < 12) raw("CCP internal error (ignored) in " + where + ": " + trunc(e, 200)); }
function say(tag, text) {                        // dump lines: chunked, capped, not part of the event budget
  if (!cfg.logging) return;
  const pieces = []; let rest = String(text);
  while (rest.length > CHUNK) { let cut = rest.lastIndexOf(" ", CHUNK); if (cut < CHUNK - 80) cut = CHUNK; pieces.push(rest.slice(0, cut)); rest = rest.slice(cut).replace(/^ /, ""); }
  pieces.push(rest);
  pieces.forEach((piece, i) => { if (L.dumpLines++ < 600) raw("CCP " + tag + (pieces.length > 1 ? " (" + (i + 1) + "/" + pieces.length + ")" : "") + ": " + piece); });
}
function allow(key, force) {                     // a key state if a line may be written now, else null (and the skip is counted)
  if (!cfg.logging || !cfg.active || L.stopped) return null;
  const now = Date.now(), k = keys[key] || (keys[key] = { at: -1e9, skipped: 0 });
  if (now - L.winStart >= 1000) { if (L.winSkipped) raw("CCP (" + L.winSkipped + " lines skipped by the per-second limit)"); L.winStart = now; L.winCount = 0; L.winSkipped = 0; }
  if (!force && ((cfg.minGapMs > 0 && now - k.at < cfg.minGapMs) || now < (k.hold || 0))) { k.skipped++; return null; }
  if (L.winCount >= cfg.maxPerSec) { L.winSkipped++; k.skipped++; return null; }
  if (L.lines >= cfg.maxLines) { L.stopped = true; raw("CCP line limit reached (" + cfg.maxLines + "): no more event lines. Raise 'Max event lines' or respring."); return null; }
  L.winCount++; L.lines++; k.at = now; return k;
}
function stamp() {
  const now = Date.now(), dt = L.last ? now - L.last : 0; L.last = now;
  return "#" + (++seq) + " t=" + ((now - START) / 1000).toFixed(3) + " +" + dt + "ms";
}

// ---------------- what is in front ----------------
const sbApp = () => cls("UIApplication").call("sharedApplication");
let front = null, frontKnown = false, ctxAt = 0, ctxText = "app=?";
function context() {                              // the app in front and the screen, cached for 300 ms (each is a message)
  const now = Date.now(); if (now - ctxAt < 300) return ctxText; ctxAt = now;
  let app = null, via = "hook";
  try { const a = sbApp(); if (has(a, "_accessibilityFrontMostApplication")) { const f = send(a, "_accessibilityFrontMostApplication"); app = f ? String(send(f, "bundleIdentifier")) : "none"; via = "ax"; } } catch (e) { }
  if (app === null) app = frontKnown ? (front || "none") : "?";
  let scr = "?"; try { const b = cls("SBBacklightController"); if (b && has(b, "sharedInstanceForMainDisplay")) scr = send(send(b, "sharedInstanceForMainDisplay"), "screenIsOn") ? "on" : "off"; } catch (e) { }
  return ctxText = "app=" + app + "(" + via + ") scr=" + scr;
}

// ---------------- reading the description text of a class ----------------
function strip(s) {                              // { text: outside of all parentheses, first: text of the first group }
  let d = 0, text = "", first = null, cur = "";
  for (const ch of s) {
    if (ch === "(") { if (d++ > 0) cur += ch; else cur = ""; }
    else if (ch === ")") { if (d <= 0) continue; if (--d === 0) { if (first === null) first = cur.trim(); } else cur += ch; }
    else if (d > 0) cur += ch; else text += ch;
  }
  return { text, first };
}
function parseMethods(text) {
  const out = []; let owner = null;
  for (const line of String(text).split("\n")) {
    const h = /^\s*in\s+([\w.$]+)\s*:/.exec(line); if (h) { owner = h[1]; continue; }
    const m = /^\s*([-+])\s*(\(.*)$/.exec(line); if (!m) continue;
    const p = strip(m[2]), body = p.text.replace(/;.*$/, ""), parts = body.match(/[A-Za-z_]\w*:/g);
    const sel = parts ? parts.join("") : ((/[A-Za-z_]\w*/.exec(body) || [""])[0]);
    if (sel) out.push({ kind: m[1], ret: p.first || "?", sel, argc: parts ? parts.length : 0, owner });
  }
  return out;
}
function parseIvars(text) {
  const out = []; let owner = null;
  for (const line of String(text).split("\n")) {
    const h = /^\s*in\s+([\w.$]+)\s*:/.exec(line); if (h) { owner = h[1]; continue; }
    const m = /^\s*(_?[A-Za-z]\w*)\s*\(([^)]*)\)/.exec(line); if (m) out.push({ name: m[1], type: m[2].trim(), owner });
  }
  return out;
}
const isObjType = t => ((t[0] === "@" && t[1] !== "?") || /\*\s*$/.test(t) || t === "id") && !/^(const\s+)?char\s*\*/.test(t);
const short = { "void": "v", "bool": "B", "BOOL": "B", "id": "@", "double": "d", "float": "f", "long long": "q", "unsigned long long": "Q", "long": "q", "unsigned long": "Q", "int": "i", "unsigned int": "I", "struct CGPoint": "pt" };
const sig = m => (short[m.ret] || m.ret.replace(/\s+/g, "").slice(0, 12)) + " " + m.sel;

// ---------------- per class knowledge, built once ----------------
const infos = {}; let reportsLeft = 14;
function classInfo(name, sample) {
  if (infos[name]) return infos[name];
  const info = infos[name] = { name, methods: [], chain: [], getters: null, recognizer: null, head: "" };
  try {
    const c = cls(name); let text = "";
    if (sample) { try { text += String(send(sample, "_shortMethodDescription")) + "\n"; info.head = trunc(text, 500); } catch (e) { } }
    if (c) { try { const t = String(send(c, "_shortMethodDescription")); text += t; if (!info.head) info.head = trunc(t, 500); } catch (e) { } info.chain = chainOf(c); }
    const seen = new Set();
    info.methods = parseMethods(text).filter(m => { const k = m.kind + m.sel + "/" + m.owner; if (seen.has(k)) return false; seen.add(k); return true; });
    info.sections = info.methods.some(m => m.owner);
  } catch (e) { oops("classInfo " + name, e); }
  return info;
}
const ownOf = info => info.methods.filter(m => m.kind === "-" && (!info.sections || m.owner === info.name));
function report(name, sample, full) {            // one compact line group about a class: chain, own selectors, the interesting ones of its parents
  const info = classInfo(name, sample); info.seen = true; if (!info.methods.length && !info.chain.length) { say("class " + name, "no method text (chain " + info.chain.join("<") + ")"); return info; }
  const own = ownOf(info), pick = full ? own : own.filter(m => INTEREST.test(m.sel)), cl = info.methods.filter(m => m.kind === "+" && (!info.sections || m.owner === name));
  say("class " + name, "chain=" + info.chain.join("<") + " own=" + own.length + " classMethods=" + cl.length + " :: " + pick.slice(0, full ? 150 : 40).map(sig).join("; "));
  const owners = {}; info.methods.forEach(m => { if (m.owner && m.owner !== name && m.owner !== "NSObject" && !/^(UIResponder|UIView|UIGestureRecognizer|NSProxy)$/.test(m.owner)) (owners[m.owner] = owners[m.owner] || []).push(m); });
  Object.keys(owners).slice(0, 3).forEach(o => say("class " + name + " super " + o, owners[o].length + " methods; interesting: " + owners[o].filter(m => INTEREST.test(m.sel)).slice(0, 25).map(sig).join("; ")));
  return info;
}
function gettersFor(name, obj) {                  // the no-argument reads worth making on an object of this class: [{ sel, view }]
  const info = classInfo(name, obj); if (info.getters) return info.getters;
  const out = [], add = (sel, view) => { if (out.length < 16 && !out.some(g => g.sel === sel)) out.push({ sel, view }); };
  try {
    info.recognizer = has(obj, "state") && has(obj, "numberOfTouches");
    for (const sel of FIXED) if (has(obj, sel)) add(sel, false);
    if (info.recognizer) for (const sel of WITH_VIEW) if (has(obj, sel)) add(sel, true);
    if (LOOSE.test(name)) for (const m of info.methods) if (m.kind === "-" && m.argc === 0 && m.owner === name && !/^(hash|description|debugDescription|superclass|class)$/.test(m.sel) && !DENY.test(m.sel) && !NOT_GETTER.test(m.sel) && !/[\^]|block/.test(m.ret)) add(m.sel, false);
    for (const m of info.methods) if (m.kind === "-" && m.argc === 0 && m.ret !== "void" && !/[\^]|block/.test(m.ret) && !/^(NSObject|NSProxy)$/.test(m.owner || "") && VALUE_RE.test(m.sel) && !NOT_GETTER.test(m.sel) && !DENY.test(m.sel) && (!m.owner || !SKIP_CLASS.test(m.owner) || info.recognizer)) add(m.sel, false);
  } catch (e) { oops("getters " + name, e); }
  const prio = g => /translation|velocity|location|force|pressure|position|progress|delta|slid|value|stage|intensity/i.test(g.sel) ? 0 : 1;
  return info.getters = out.map((g, i) => ({ g, i })).sort((a, b) => prio(a.g) - prio(b.g) || a.i - b.i).map(x => x.g);
}

// ---------------- describing values ----------------
function describe(v, full, lite) {
  if (v === null || v === undefined) return "nil";
  const t = typeof v;
  if (t === "number") return Number.isInteger(v) ? String(v) : String(+v.toFixed(4));
  if (t === "boolean") return String(v);
  if (t === "string") return JSON.stringify(trunc(v, 80));
  if (Array.isArray(v)) return "[" + v.slice(0, 8).map(x => describe(x, false)).join(",") + (v.length > 8 ? ",...(" + v.length + ")" : "") + "]";
  if (!isObj(v)) { try { return "dict{" + Object.keys(v).slice(0, 8).join(",") + "}"; } catch (e) { return "?"; } }
  return describeObj(v, full, lite);
}
function describeObj(v, full, lite) {               // lite: the few values that matter during a slide, to keep each line cheap
  const name = clsName(v); if (!full || !cfg.values) return name;
  const parts = [];
  try {
    const info = classInfo(name, v), getters = gettersFor(name, v);
    if (info.recognizer) { const s = Number(send(v, "state")); parts.push("state=" + s + "(" + (STATES[s] || "?") + ")"); if (!lite && has(v, "name")) parts.push("name=" + describe(send(v, "name"), false)); }
    for (const g of lite ? getters.slice(0, 8) : getters) {
      try { parts.push(g.sel.replace(/:$/, "") + "=" + describe(g.view ? send(v, g.sel, null) : send(v, g.sel), false)); } catch (e) { parts.push(g.sel + "=!"); }
    }
    if (!info.seen && reportsLeft > 0) {          // the first time a class shows up: its description (targets, views) and its methods
      info.seen = true; reportsLeft--;
      say("first sight " + name, "desc=" + trunc(String(v), 360));
      report(name, v, false);
    }
  } catch (e) { oops("describe " + name, e); }
  return name + (parts.length ? "{" + parts.join(" ") + "}" : "");
}
function agoMs(ticks) {                           // a mach timestamp argument, as "how long ago" (24 MHz ticks, as Triggr Lite assumes)
  const up = Number(send(cls("NSProcessInfo").call("processInfo"), "systemUptime"));
  return Math.round(up * 1000 - ticks / 24000);
}

// ---------------- the hooks: observe, then always call the original ----------------
function before(label, self, args) {
  busy = true;
  try {
    const a0 = args[0]; let state;
    if (cfg.values && isObj(a0)) { const n = clsName(a0); gettersFor(n, a0); if (infos[n].recognizer) state = Number(send(a0, "state")); }
    const force = state !== undefined ? state !== 2 : ((counts[label] || 0) <= 25 || FORCE_RE.test(label));
    const k = allow(label, force); if (!k) return null;
    const skipped = k.skipped; k.skipped = 0;
    const t0 = Date.now(), lite = !force;
    const parts = [stamp(), context(), "|", "[" + label + "]" + (skipped ? " (+" + skipped + " skipped)" : ""), "self=" + describe(self, !lite)];
    args.forEach((a, i) => {
      if (typeof a === "number" && a > 1e9 && a < 1e16 && /timestamp/i.test(label)) { let ago = "?"; try { ago = agoMs(a) + "ms ago"; } catch (e) { } parts.push("a" + i + "=" + a + "(ts " + ago + ")"); }
      else parts.push("a" + i + "=" + describe(a, true, lite));
    });
    raw("CCP " + parts.join(" "));
    k.hold = Date.now() + 3 * (Date.now() - t0);  // reading costs main-thread time: a slow probe spaces out the next non-press lines
    return { id: seq, force, state };
  } finally { busy = false; }
}
function exitLine(label, note, result, failed, ms) {
  if (!failed && (result === undefined || result === null) && ms < 8) return;
  if (!allow(label + "/ret", true)) return;
  raw("CCP #" + note.id + " <- [" + label + "] " + (failed ? "original raised" : "ret=" + describe(result, false)) + " took=" + ms + "ms");
}
function wrapper(label) {
  return (self, orig, ...args) => {
    if (busy || !cfg.logging || !cfg.active) return orig();
    let note = null;
    try { counts[label] = (counts[label] || 0) + 1; note = before(label, self, args); } catch (e) { oops("before " + label, e); }
    const t0 = Date.now(); let result, failed = false;
    try { result = orig(); } catch (e) { failed = true; oops("original " + label, e); }
    try { if (note) { exitLine(label, note, result, failed, Date.now() - t0); if (note.force && cfg.viewProbe) later(); } } catch (e) { oops("after " + label, e); }
    return result;
  };
}
// ---- the button events: what the recognizer is handed, read with care and logged only when it changes ----
const QUIET = { "SBCaptureHardwareButton._captureButtonGestureRecognizerAction:": 1 };   // fires with every change; counted, not logged
const lastBody = {};
function members(v) {                             // the objects inside a set/array argument (at most 4), else [v]
  try { if (isObj(v) && /Set|Array/.test(clsName(v)) && has(v, "allObjects")) { const a = send(v, "allObjects"); if (Array.isArray(a)) return a.slice(0, 4); } } catch (e) { }
  return [v];
}
function detail(v, deep) {                        // a value with every own getter for the LOOSE classes; one level of nested objects
  if (!isObj(v)) return describe(v, false);
  const n = clsName(v); if (!LOOSE.test(n) && !/Touch|Press|Slide|Recognizer/.test(n)) return n;
  const parts = [];
  try {
    const info = classInfo(n, v); if (!info.seen && reportsLeft > 0) { reportsLeft--; report(n, v, true); }
    if (info.recognizer) { const s = Number(send(v, "state")); parts.push("state=" + s + "(" + (STATES[s] || "?") + ")"); }
    for (const g of gettersFor(n, v).slice(0, 24)) {
      try { const r = g.view ? send(v, g.sel, null) : send(v, g.sel); parts.push(g.sel.replace(/:$/, "") + "=" + (deep > 0 && isObj(r) && (LOOSE.test(clsName(r)) || /Touch|Press/.test(clsName(r))) ? detail(r, deep - 1) : describe(r, false))); } catch (e) { parts.push(g.sel + "=!"); }
    }
  } catch (e) { oops("detail " + n, e); }
  return n + (parts.length ? "{" + parts.join(" ") + "}" : "");
}
function evWrapper(label) {
  return (self, orig, ...args) => {
    if (busy || !cfg.logging || !cfg.active) return orig();
    try {
      counts[label] = (counts[label] || 0) + 1;
      if (cfg.events) {
        const edge = /Began|Ended|Cancelled/.test(label), k = allow(label, edge);
        if (k) {
          busy = true;
          try {
            const skipped = k.skipped; k.skipped = 0;
            const body = "self=" + detail(self, 0) + " a0=[" + members(args[0]).map(x => detail(x, 1)).join(", ") + "] a1=" + detail(args[1], 1);
            if (edge || body !== lastBody[label]) { lastBody[label] = body; raw("CCP " + stamp() + " " + context() + " | [" + label + "]" + (skipped ? " (+" + skipped + " skipped)" : "") + " " + body); }
          } finally { busy = false; }
        }
      }
    } catch (e) { oops("event " + label, e); }
    return orig();
  };
}
const hooked = {};
function install(cname, sel) {                    // true if the hook is in; never throws
  const key = cname + " " + sel; if (key in hooked) return hooked[key];
  let ok = false;
  try { const lab = cname + "." + sel; ok = !!hook(cname, sel, /^_UIAbstractDynamicButtonGestureRecognizer\./.test(lab) ? evWrapper(lab) : QUIET[lab] ? quiet(lab) : wrapper(lab)); } catch (e) { oops("hook " + key, e); }
  return hooked[key] = ok;
}
function quiet(label) { const full = wrapper(label); return (self, orig, ...args) => { if (!cfg.events) return full(self, orig, ...args); counts[label] = (counts[label] || 0) + 1; return orig(); }; }
function tryHooks(cname, sels, why) {
  const c = cls(cname), yes = [], no = [];
  if (!c) { say("hooks", cname + " does not exist"); return yes; }
  for (const sel of sels) {
    let present = true; try { present = !!send(c, "instancesRespondToSelector:", sel); } catch (e) { }
    if (!present) { no.push(sel); continue; }
    (install(cname, sel) ? yes : no).push(sel);
  }
  say("hooks " + why, cname + " in: " + (yes.join(", ") || "none") + (no.length ? " | not hooked (absent/refused): " + no.join(", ") : ""));
  return yes;
}

// ---------------- the overlay views, a moment after a press ----------------
let viewAt = 0, viewLast = "", viewPending = false;
function later() {
  const now = Date.now(); if (viewPending || now - viewAt < 1000) return; viewPending = true; viewAt = now;
  after_(0.35, () => {
    viewPending = false;
    try {
      const found = []; for (const n of OVERLAY_VIEWS) { const v = views(n); if (v && v.length) found.push(n + "=" + v.length); }
      const s = found.join(" ") || "none";
      if (s !== viewLast && allow("views", true)) { viewLast = s; raw("CCP " + stamp() + " overlay views: " + s + " (after a press; names are from the web, unverified)"); }
    } catch (e) { oops("views", e); }
  });
}
const after_ = (s, f) => { try { after(s, f); } catch (e) { oops("timer", e); } };

// ---------------- the app in front ----------------
function watchFront() {
  try {
    hook("SpringBoard", "frontDisplayDidChange:", (self, orig, display) => {
      const r = orig();
      try { front = has(display, "bundleIdentifier") ? String(send(display, "bundleIdentifier")) : null; frontKnown = true; ctxAt = 0; if (cfg.logging && allow("front", true)) raw("CCP " + stamp() + " front app -> " + (front || "none/home")); } catch (e) { oops("front", e); }
      return r;
    });
  } catch (e) { oops("front hook", e); }
}

// ---------------- the dump ----------------
let button = null;
function dump1(why) {
  const up = (() => { try { return Number(send(cls("NSProcessInfo").call("processInfo"), "systemUptime")).toFixed(1); } catch (e) { return "?"; } })();
  say("dump", why + " v" + VERSION + " device=" + JSON.stringify(device) + " uptime=" + up + "s");
  const present = [], absent = [];
  for (const n of [TARGET].concat(RELATED)) (cls(n) ? present : absent).push(n);
  say("classes present", present.join(", ") || "none"); say("classes absent", absent.join(", ") || "none");
  const app = sbApp();
  button = has(app, "captureHardwareButton") ? send(app, "captureHardwareButton") : null;
  say("button", button ? clsName(button) + " desc=" + trunc(String(button), 220) : "UIApplication has no captureHardwareButton (no Camera Control, or renamed)");
  if (!button && !cls(TARGET)) return;
  const info = report(TARGET, button, true);
  say("method text head (format check)", info.head || "(empty)");
  if (button) {
    try { const t = String(send(button, "_ivarDescription")); say("ivars raw head", trunc(t, 1200)); info.ivars = parseIvars(t); say("ivars parsed", info.ivars.map(v => v.name + ":" + v.type).join(" ")); } catch (e) { oops("ivars", e); }
    try { say("kvc", "_clickCountToActivateApp=" + describe(send(button, "valueForKey:", "_clickCountToActivateApp"), false) + " (key used by Triggr Lite)"); } catch (e) { oops("kvc", e); }
  }
  tryHooks(TARGET, KNOWN.concat(GUESSES), "known+guessed");
  if (cfg.autoHook) autoHook(TARGET, info, 60);
  try { const a = sbApp(); say("front", "ax=" + (has(a, "_accessibilityFrontMostApplication") ? "yes" : "no") + " hook=" + (frontKnown ? (front || "none") : "not seen yet") + " now: " + context()); } catch (e) { oops("front", e); }
}
function autoHook(cname, info, cap) {
  const want = ownOf(info).filter(m => m.argc <= 6 && !DENY.test(m.sel) && !(cname + " " + m.sel in hooked)).slice(0, cap).map(m => m.sel);
  if (want.length) tryHooks(cname, want, "from dump");
}
function ownedDump() {
  if (!button) return;
  const info = infos[TARGET] || classInfo(TARGET, button), owned = {}, list = (info.ivars || []).filter(v => isObjType(v.type)).slice(0, 80);
  for (const iv of list) {
    let v; try { v = send(button, "valueForKey:", iv.name); } catch (e) { say("ivar " + iv.name, "unreadable: " + trunc(e, 80)); continue; }
    if (v === null || v === undefined) { say("ivar " + iv.name, "nil"); continue; }
    const items = Array.isArray(v) ? v.slice(0, 8) : [v];
    say("ivar " + iv.name, "[" + (iv.owner || "?") + "] " + iv.type + " = " + (Array.isArray(v) ? "array(" + v.length + ") " : "") + items.map(x => describe(x, false)).join(", "));
    for (const x of items) {
      if (!isObj(x)) continue;
      const n = clsName(x); owned[n] = x;
      try { gettersFor(n, x); if (infos[n].recognizer) say("recognizer " + iv.name, describeObj(x, true) + " desc=" + trunc(String(x), 360)); } catch (e) { oops("recognizer", e); }
    }
  }
  for (const sel of ["gestureRecognizers", "_gestureRecognizers", "recognizers", "allGestureRecognizers"]) {
    if (!has(button, sel)) continue;
    try { const r = send(button, sel); say("button." + sel, Array.isArray(r) ? r.map(x => isObj(x) ? describeObj(x, true) + " desc=" + trunc(String(x), 200) : describe(x, false)).join(" || ") : describe(r, false)); } catch (e) { oops(sel, e); }
  }
  return owned;
}
function dump2(why) {
  const owned = cfg.ivars ? ownedDump() || {} : {};
  const names = [];
  if (cfg.related) for (const n of RELATED) if (cls(n) && !infos[n]) names.push(n);
  for (const n of Object.keys(owned)) if (!SKIP_CLASS.test(n) && !names.includes(n) && !infos[n]) names.push(n);
  if (cfg.related || cfg.owned) for (const n of names.slice(0, 40)) {
    try { const info = cfg.related ? report(n, owned[n], false) : classInfo(n, owned[n]); if (cfg.owned && cfg.autoHook && !SKIP_CLASS.test(n)) autoHook(n, info, 25); } catch (e) { oops("related " + n, e); }
  }
  say("dump", "done (" + why + "); hooks in: " + Object.keys(hooked).filter(k => hooked[k]).length + ". Now touch the Camera Control button.");
}
function dump(why) {
  if (!cfg.logging) return;
  busy = true;                                    // our own reads must not show up as events of the hooks
  try { dump1(why); } catch (e) { oops("dump", e); } finally { busy = false; }
  after_(1.5, () => { busy = true; try { dump2(why); } catch (e) { oops("dump2", e); } finally { busy = false; } });
}

// ---------------- a summary now and then ----------------
let lastSummary = "";
function summary() {
  try {
    if (!cfg.logging || !cfg.active) return;
    if (L.winSkipped) { raw("CCP (" + L.winSkipped + " lines skipped by the per-second limit)"); L.winSkipped = 0; }
    const s = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 14).map(k => k + "=" + counts[k]).join(" ");
    if (s && s !== lastSummary) { lastSummary = s; raw("CCP " + stamp() + " calls so far: " + s); }
  } catch (e) { oops("summary", e); }
}

// ---------------- start ----------------
try {
  readCfg();
  say("start", "Camera Control Probe " + VERSION + " on " + device.model + " " + device.system + "; logging " + (cfg.logging ? "on" : "off") + ", " + cfg.maxPerSec + " lines/s max, gap " + cfg.minGapMs + "ms, " + cfg.maxLines + " lines max");
  watchFront();
  if (cls(TARGET)) tryHooks(TARGET, KNOWN, "always");
  else raw("CCP " + TARGET + " does not exist on this device");
  tryHooks("SBCameraHardwareButton", CUR_CAM, "curated");
  tryHooks("_UIAbstractDynamicButtonGestureRecognizer", CUR_REC, "curated");
  if (cfg.dump) dump("start");
  every(5, summary);
  let inPrefs = false;
  onPrefs(() => {
    if (inPrefs) return; inPrefs = true;
    try {
      const wasLogging = cfg.logging; readCfg();
      if (cfg.logging && !wasLogging) raw("CCP logging on");
      if (bool("dumpAgain", false)) { try { setPref("dumpAgain", false); } catch (e) { } dump("again"); }
    } catch (e) { oops("prefs", e); } finally { inPrefs = false; }
  });
  onSwitch(on => { cfg.active = !!on; raw("CCP tweak switched " + (on ? "on" : "off")); });
} catch (e) { oops("start", e); }
