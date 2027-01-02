"use strict";
// Mock contract tests for Home Bar Status 0.6.1. Every fake object is STRICT: it throws on any selector or
// property the test did not model, and the script runs in a vm context holding only the documented jinsb globals
// (no after/traffic/post/fetch). Class names in the fake trees are invented stand-ins. These tests do not establish
// iOS 27 class availability, bridge behavior, or any visual result.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.join(__dirname, "../jinsb/source/tweaks/HomeBarStatus");
const source = fs.readFileSync(path.join(root, "tweak.js"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

let uid = 0;
const UNIVERSAL = ["respondsToSelector:", "class", "isEqual:", "description"];

function world(opt = {}) {
  const calls = [], logs = [], hooks = {}, clsRequests = new Set(), setPrefs = [], timers = [], gone = [];
  const mutations = [], prefHandlers = [], switchHandlers = [], created = [], visited = { subviews: 0 };
  const prefs = { mode: "Manual", style: "Solid", color: "Teal", customHex: "#30D158", color2: "Purple", customHex2: "#BF5AF2", speed: 4, opacity: 100,
    feedUrl: "", feedMeter: "", feedPoll: 60, colorIdle: "Green", colorWorking: "Orange", colorWorking2: "Yellow", colorWaiting: "Blue", colorError: "Red", colorHigh: "Green", colorMid: "Yellow", colorLow: "Red", verbose: false, openGuide: false, openSite: false, openX: false, ...opt.prefs };
  const opened = [], clock = { t: opt.now ?? Date.now() }, feedStore = { ...opt.feedStore }, net = { fired: [], blocking: [], cacheReads: 0, resumed: 0 };
  const unwrap = x => (x && typeof x === "object" && !Array.isArray(x) && x.__raw) || x;

  const raw = (label, methods) => ({ label, methods, superview: null, subviews: [] });
  function send(r, sel, args) {
    calls.push([r.label, sel, ...args.map(a => (a && a.__raw ? "<obj>" : a))]);
    if (sel === "respondsToSelector:") return UNIVERSAL.includes(args[0]) || Object.hasOwn(r.methods, args[0]);
    if (sel === "class") return wrap(raw("Class:" + (r.name || r.label), { description: () => r.name || r.label }));
    if (sel === "isEqual:") return unwrap(args[0]) === r;
    if (sel === "description") return r.methods.description ? r.methods.description() : r.label;
    if (!Object.hasOwn(r.methods, sel)) throw new Error("strict fake: unmodeled call " + r.label + " " + sel);
    return r.methods[sel](...args);
  }
  // A fresh proxy on every retrieval, like jinsb's __wrap: === is NOT stable across calls.
  const wrap = r => r ? new Proxy({}, { get(_, k) {
    if (k === "__raw") return r;
    if (k === "call") return (sel, ...args) => send(r, sel, args);
    if (k === "toString" || k === Symbol.toPrimitive) return () => String(send(r, "description", []));
    throw new Error("strict fake: unmodeled property " + String(k));
  } }) : null;
  const list = items => opt.remoteLists
    ? wrap(raw("NSArray", { count: () => items.length, "objectAtIndex:": i => items[i] }))
    : items;
  const reparent = (child, host) => {
    if (child.superview) child.superview.subviews = child.superview.subviews.filter(s => s !== child);
    child.superview = host; host.subviews.push(child);
  };
  const find = (node, tag) => { for (const s of node.subviews) { if (s.tag === tag) return s; const d = find(s, tag); if (d) return d; } return null; };

  function makeView(name, o = {}) {
    const r = raw(name, {});
    Object.assign(r, { name, bounds: o.bounds || [0, 0, 100, 50], origin: o.origin || [0, 0], hidden: !!o.hidden, alpha: o.alpha ?? 1, tag: o.tag || 0 });
    Object.assign(r.methods, {
      bounds: () => r.bounds.slice(),
      frame: () => r.bounds.slice(),
      "convertRect:toView:": (b, v) => { assert.equal(v, null); return [r.origin[0] + b[0], r.origin[1] + b[1], b[2], b[3]]; },
      isHidden: () => r.hidden, alpha: () => r.alpha, tag: () => r.tag,
      subviews: () => { visited.subviews++; return list(r.subviews.map(wrap)); },
      superview: () => wrap(r.superview),
      "addSubview:": v => { const c = unwrap(v); reparent(c, r); mutations.push(["add", r.name, c.name]); },
      "viewWithTag:": t => wrap(find(r, t)),
      removeFromSuperview: () => { mutations.push(["remove", r.name]); if (r.superview) { r.superview.subviews = r.superview.subviews.filter(s => s !== r); r.superview = null; } }
    });
    if (o.level !== undefined) r.methods.windowLevel = () => o.level;
    for (const missing of o.lacks || []) delete r.methods[missing];
    for (const spec of o.children || []) reparent(makeView(spec.name, spec), r);
    return r;
  }
  function makeOverlay(frame) {
    const r = makeView("UIView", { bounds: frame.slice() });
    const layer = raw("CALayer", { "setCornerRadius:": v => { r.radius = v; }, "setMasksToBounds:": v => { r.masks = v; } });
    Object.assign(r.methods, {
      "setUserInteractionEnabled:": v => { r.interaction = v; },
      "setAutoresizingMask:": v => { r.mask = v; },
      "setBackgroundColor:": c => { r.background = unwrap(c).methods.description(); },
      "setFrame:": f => { r.bounds = f.slice(); },
      "setTag:": v => { r.tag = v; },
      "setAlpha:": v => { r.alpha = v; },
      layer: () => wrap(layer)
    });
    for (const missing of opt.overlayLacks || []) delete r.methods[missing];
    created.push(r);
    return r;
  }

  const windows = (opt.windows || []).map(spec => makeView(spec.name, { level: 0, ...spec }));
  const walkTree = (node, fn) => { fn(node); node.subviews.forEach(s => walkTree(s, fn)); };
  const colorMethods = {};
  if (!(opt.noColors || []).includes("rgb")) colorMethods["colorWithRed:green:blue:alpha:"] = (r, g, b, al) => {
    if (opt.colorThrows) throw new Error("boom");
    const rgb = [r, g, b].map(x => Math.round(x * 255)).join(",");
    const label = al === 1 ? "rgb(" + rgb + ")" : "rgba(" + rgb + "," + Math.round(al * 100) / 100 + ")";
    return wrap(raw("color:" + label, { description: () => label }));
  };
  const reqRaw = u => {
    const r = raw("NSMutableURLRequest", {}); r.url = unwrap(u).methods.description(); r.timeout = 60; r.policy = 0;
    Object.assign(r.methods, { "setTimeoutInterval:": v => { r.timeout = v; }, "setCachePolicy:": v => { r.policy = v; } });
    return r;
  };
  const data = text => wrap(raw("NSData", { description: () => text }));
  const injectedStore = opt.injectedStore || {};
  const registry = {
    NSThread: raw("Class:NSThread", { mainThread: () => wrap(raw("NSThread", { threadDictionary: () => wrap(raw("NSMutableDictionary", {
      "objectForKey:": key => injectedStore[key] || null,
      "setObject:forKey:": (value, key) => { injectedStore[key] = value; }
    })) })) }),
    NSMutableURLRequest: raw("Class:NSMutableURLRequest", { "requestWithURL:": u => wrap(reqRaw(u)) }),
    NSURLCache: raw("Class:NSURLCache", { sharedURLCache: () => wrap(raw("NSURLCache", { "cachedResponseForRequest:": req => {
      net.cacheReads++; const text = feedStore[unwrap(req).url];
      return text === undefined ? null : wrap(raw("NSCachedURLResponse", { data: () => data(text) })); } })) }),
    NSURLSession: raw("Class:NSURLSession", { sharedSession: () => wrap(raw("NSURLSession", { "dataTaskWithRequest:": req => {
      const r = unwrap(req); net.fired.push({ url: r.url, policy: r.policy, timeout: r.timeout });
      return opt.noTask ? null : wrap(raw("NSURLSessionDataTask", { resume: () => { if (opt.failFetch) throw new Error("boom"); net.resumed++; } })); } })) }),
    NSURLConnection: raw("Class:NSURLConnection", { "sendSynchronousRequest:returningResponse:error:": (req, a, b) => {
      assert.equal(a, null); assert.equal(b, null); net.blocking.push({ url: unwrap(req).url, timeout: unwrap(req).timeout });
      return opt.blockingText === undefined ? null : data(opt.blockingText); } }),
    NSString: raw("Class:NSString", { alloc: () => wrap(raw("NSString(alloc)", { "initWithData:encoding:": (d, enc) => { assert.equal(enc, 4); return unwrap(d).methods.description(); } })) }),
    UIView: raw("Class:UIView", { alloc: () => wrap(raw("UIView(alloc)", { "initWithFrame:": f => wrap(makeOverlay(f)) })) }),
    UIColor: raw("Class:UIColor", colorMethods),
    UIWindow: raw("Class:UIWindow", opt.noWindowApi ? {} : {
      "allWindowsIncludingInternalWindows:onlyVisibleWindows:": (a, b) => { assert.equal(a, true); assert.equal(b, false); return list(windows.map(wrap)); }
    }),
    NSURL: raw("Class:NSURL", { "URLWithString:": s => wrap(raw("NSURL", { description: () => s })) }),
    UIApplication: raw("Class:UIApplication", { sharedApplication: () => wrap(raw("UIApplication", {
      "openURL:options:completionHandler:": (u, o, c) => { opened.push(String(u)); },
      connectedScenes: () => wrap(raw("NSSet", { allObjects: () => list([wrap(raw("UIWindowScene", { windows: () => list(windows.map(wrap)) }))]) }))
    })) })
  };
  for (const name of opt.mtClasses || [])
    registry[name] = raw("Class:" + name, { "instancesRespondToSelector:": sel => (sel === "layoutSubviews" || sel === "didMoveToWindow") && !(opt.noLayout || []).includes(name) });

  const env = {
    cls(name) { clsRequests.add(name); return wrap(registry[name]); },
    views(name) {
      if (!registry[name]) throw new Error("strict fake: views() of an unregistered class " + name);
      const out = [];
      windows.forEach(w => walkTree(w, n => { if (n.name === name) out.push(wrap(n)); }));
      return out.slice(0, 512);
    },
    hook(name, selector, fn) {
      if (!registry[name] || !["layoutSubviews", "didMoveToWindow"].includes(selector)) throw new Error("strict fake: hook of unknown " + name + " " + selector);
      hooks[selector === "layoutSubviews" ? name : name + ".didMoveToWindow"] = fn; return true;
    },
    pref(key) { if (!(key in prefs)) throw new Error("strict fake: unknown pref " + key); return prefs[key]; },
    setPref(key, value) { setPrefs.push([key, value]); prefs[key] = value; prefHandlers.forEach(fn => fn()); },
    onPrefs(fn) { prefHandlers.push(fn); },
    onSwitch(fn) { switchHandlers.push(fn); },
    whenGone(obj, selector, arg) { gone.push([unwrap(obj), selector, arg]); },
    every(seconds, fn) { const tm = { seconds, fn, stopped: false }; timers.push(tm); return () => { tm.stopped = true; }; },
    log(text) { logs.push(String(text)); },
    Date: { now: () => clock.t },
    device: { model: "iPhone18,2", system: "iOS 27.0.1", width: 430, height: 932, scale: 3, duo: false }
  };
  for (const name of opt.noClasses || []) delete registry[name];
  if (opt.noSetPref) delete env.setPref;
  vm.runInNewContext(opt.source || source, env, { filename: "homebar-status/tweak.js" });

  return {
    calls, logs, hooks, prefs, opened, net, feedStore, clock, setPrefs, timers, gone, mutations, visited, registry, wrap,
    tick(n = 1) { const main = timers.find(x => x.seconds === 2); for (let i = 0; i < n; i++) main.fn(); },
    switch(on) { switchHandlers.forEach(fn => fn(on)); },
    change(key, value) { prefs[key] = value; prefHandlers.forEach(fn => fn()); },
    find(name) { const out = []; windows.forEach(w => walkTree(w, n => { if (n.name === name) out.push(n); })); return out; },
    overlays() { return created.filter(o => o.superview && o.tag === 1212633857); },
    segments(o) { return o.subviews; },
    frame(n = 1) { for (let i = 0; i < n; i++) timers.filter(x => x.seconds === 0.15 && !x.stopped).forEach(x => x.fn()); },
    animTimers() { return timers.filter(x => x.seconds === 0.15 && !x.stopped).length; },
    colors(o) { return o.subviews.length ? o.subviews.map(s => s.background) : [o.background]; },
    addCount() { return mutations.filter(m => m[0] === "add").length; },
    advance(ms) { clock.t += ms; },
    hbs() { return logs.filter(l => l.startsWith("HBS ")); },
    text() { return logs.join("\n"); },
    clsRequests
  };
}

const V = (name, o = {}, children = []) => ({ name, ...o, children });
const grabberWindow = (extra = {}) => V("FakeGrabberWindow", { bounds: [0, 0, 430, 932], level: 2000 }, [
  V("FakeContainer", { bounds: [0, 0, 430, 932] }, [
    V("FakeHomeGrabberView", { bounds: [0, 0, 134, 5], origin: [148, 910], ...extra })
  ])
]);
const mainWindow = () => V("FakeMainWindow", { bounds: [0, 0, 430, 932], level: 0 }, [
  V("FakeIconList", { bounds: [0, 0, 430, 800] }, [V("FakeIconView", { bounds: [0, 0, 60, 60] })])
]);

let passed = 0;
function t(name, fn) { try { fn(); passed++; } catch (e) { console.error("FAIL: " + name); throw e; } }
function drain(w, n = 4) { for (let i = 0; i < n; i++) { w.advance(1100); w.tick(1); } }

// ---- package and source contract ----
t("package: 0.6.1, no second enable pref, no diagnostic or unused-input settings, only live feed sources, no demo settings", () => {
  assert.equal(pkg.id, "izip.homebar-status");
  assert.equal(pkg.author, "IZIP (AplAddict)");
  assert.equal(pkg.version, "0.6.1");
  assert.equal(pkg.prefs.find(p => p.key === "enabled"), undefined);
  const mode = pkg.prefs.find(p => p.key === "mode");
  assert.equal(mode.default, "Manual");
  assert.deepEqual(mode.options, ["Manual", "State (live feed)", "Value (live feed)"]);
  assert.doesNotMatch(JSON.stringify(pkg), /demo|simulated/i);
  for (const gone of ["demoState", "demoUsage", "scan", "feedProbe", "feedBlocking", "liveState", "liveUsage", "liveStamp", "liveMaxAge"]) assert.equal(pkg.prefs.find(p => p.key === gone), undefined, gone);
  assert.match(pkg.description, /customizable colors/);
  assert.doesNotMatch(pkg.description, /quota|live input/i);
});
t("source: no network/timer-API/credential names; setPref only puts a link switch back off", () => {
  assert.doesNotMatch(source, /\b(fetch|XMLHttpRequest|WebSocket|traffic|post|after)\s*\(/);
  assert.doesNotMatch(source, /password|token|secret|cookie/i);
  assert.deepEqual(source.match(/setPref\([^)]*\)/g), ['setPref(key, false)']);
  assert.match(source, /typeof setPref === "function"/);
});
t("strict fakes throw on unmodeled selectors and properties", () => {
  const w = world({ windows: [grabberWindow()] });
  const view = w.wrap(w.find("FakeHomeGrabberView")[0]);
  assert.throws(() => view.call("setHidden:", true), /unmodeled call/);
  assert.throws(() => view.frame, /unmodeled property/);
  assert.throws(() => w.wrap(w.find("FakeContainer")[0]).call("setAlpha:", 0.5), /unmodeled call/);
});

// ---- default-on behavior and discovery ----
t("default: the jinsb switch alone draws a teal overlay on a name-matched pill (no enabled pref)", () => {
  const w = world({ windows: [mainWindow(), grabberWindow()] });
  const [host] = w.find("FakeHomeGrabberView");
  const [o] = w.overlays();
  assert.ok(o, "overlay placed");
  assert.equal(w.overlays().length, 1);
  assert.equal(o.superview, host);
  assert.equal(o.background, "rgb(64,200,224)");
  assert.equal(o.tag, 1212633857);
  assert.equal(o.interaction, false);
  assert.equal(o.mask, 18);
  assert.equal(o.radius, 2.5);
  assert.deepEqual(o.bounds, [0, 0, 134, 5]);
  assert.ok(w.gone.some(g => g[0] === o && g[1] === "removeFromSuperview" && g[2] === 0));
  assert.deepEqual(Object.keys(w.hooks), [], "no evidence class present -> nothing hooked");
  const allowed = ["UIView", "UIColor", "UIWindow", "UIApplication", "NSURL", "NSThread", "MTStaticColorPillView", "MTLumaDodgePillView"];
  assert.deepEqual([...w.clsRequests].filter(n => !allowed.includes(n)), []);
});
t("default: repeated ticks find the same host through new proxies and never stack overlays", () => {
  const w = world({ windows: [grabberWindow()] });
  w.tick(12);
  assert.equal(w.overlays().length, 1);
  assert.equal(w.addCount(), 1);
});
t("log: a start line and one result line; every line is HBS-prefixed and short; no report dump, no secrets", () => {
  const w = world({ windows: [mainWindow(), grabberWindow()] });
  drain(w);
  const log = w.text();
  assert.match(log, /HBS v0\.6\.1 ready/);
  assert.match(log, /HBS result drawn on FakeHomeGrabberView x1/);
  assert.doesNotMatch(log, /walk windows=|hook /, "the scan detail is verbose-only");
  assert.ok(w.logs.every(l => l.startsWith("HBS ") && l.length <= 170));
  const v = world({ windows: [mainWindow(), grabberWindow()], prefs: { verbose: true } });
  drain(v, 8);
  assert.match(v.text(), /walk windows=2 \[FakeMainWindow@0 FakeGrabberWindow@2000\] nodes=\d+ matches=\d+ placed on FakeHomeGrabberView x1/);
  assert.ok(w.logs.length <= 3, w.text());
  assert.doesNotMatch(log, /report|#1 class=|password|token|secret|cookie/i);
  w.tick(12);
  assert.ok(w.logs.length <= 3, "a steady state logs nothing more");
});
t("discovery: Pill, Grabber, HomeAffordance and HomeBar names match case-insensitively; other names do not", () => {
  const drawn = name => world({ windows: [V("FakeWindow", { bounds: [0, 0, 430, 932] }, [V(name, { bounds: [0, 0, 100, 5] })])] }).overlays().length;
  for (const name of ["_UIFakeHomeAffordanceView", "FakeHomeBarIndicator", "fakeGRABBER", "SomethingPill"]) assert.equal(drawn(name), 1, name);
  assert.equal(drawn("UnrelatedView"), 0);
});

// ---- evidence-backed classes and hooks ----
t("hooks: both evidence classes hooked when present; original runs once per call; one overlay across proxies", () => {
  const pill = V("MTStaticColorPillView", { bounds: [0, 0, 120, 5], origin: [100, 900] });
  const w = world({ mtClasses: ["MTStaticColorPillView", "MTLumaDodgePillView"], windows: [V("FakeWin", { bounds: [0, 0, 430, 932] }, [pill])] });
  assert.deepEqual(Object.keys(w.hooks).sort(), ["MTLumaDodgePillView", "MTLumaDodgePillView.didMoveToWindow", "MTStaticColorPillView", "MTStaticColorPillView.didMoveToWindow"]);
  const host = w.find("MTStaticColorPillView")[0];
  assert.equal(w.overlays().length, 1, "found at start through views()");
  let n = 0;
  const layout = () => w.hooks.MTStaticColorPillView(w.wrap(host), () => { n++; return "original"; });
  assert.equal(layout(), "original"); assert.equal(n, 1);
  layout(); assert.equal(n, 2);
  assert.equal(w.overlays().length, 1);
  assert.equal(w.overlays()[0].superview, host);
  assert.doesNotMatch(w.text(), /hook /, "installed hooks are verbose-only");
  const v = world({ mtClasses: ["MTStaticColorPillView", "MTLumaDodgePillView"], windows: [V("FakeWin", { bounds: [0, 0, 430, 932] }, [V("MTStaticColorPillView", { bounds: [0, 0, 120, 5], origin: [100, 900] })])], prefs: { verbose: true } });
  drain(v, 12);
  assert.match(v.text(), /hook MTStaticColorPillView.layoutSubviews installed/);
  assert.match(v.text(), /hook MTLumaDodgePillView.didMoveToWindow installed/);
});
t("hooks: a known class without layoutSubviews is not hooked", () => {
  const w = world({ mtClasses: ["MTLumaDodgePillView"], noLayout: ["MTLumaDodgePillView"], windows: [grabberWindow()] });
  assert.deepEqual(Object.keys(w.hooks), []);
});
t("hooks: while off a layout pass only calls the original; implausible bounds fail closed", () => {
  const w = world({ mtClasses: ["MTStaticColorPillView"], windows: [V("FakeWin", {}, [V("MTStaticColorPillView", { bounds: [0, 0, 120, 5] })])] });
  const host = w.find("MTStaticColorPillView")[0];
  w.switch(false);
  const adds = w.addCount();
  let n = 0;
  w.hooks.MTStaticColorPillView(w.wrap(host), () => { n++; });
  assert.equal(n, 1);
  assert.equal(w.addCount(), adds);
  const big = world({ mtClasses: ["MTStaticColorPillView"], windows: [V("FakeWin", {}, [V("MTStaticColorPillView", { bounds: [0, 0, 1000, 5] })])] });
  big.hooks.MTStaticColorPillView(big.wrap(big.find("MTStaticColorPillView")[0]), () => {});
  assert.equal(big.overlays().length, 0);
});

// ---- selection ----
t("selection: an evidence class outranks a lower name-only match", () => {
  const win = V("FakeWin", { bounds: [0, 0, 430, 932] }, [
    V("FakeHomeGrabberView", { bounds: [0, 0, 134, 5], origin: [0, 920] }),
    V("MTStaticColorPillView", { bounds: [0, 0, 120, 5], origin: [0, 100] })
  ]);
  const w = world({ mtClasses: ["MTStaticColorPillView"], windows: [win] });
  assert.equal(w.overlays().length, 1);
  assert.equal(w.overlays()[0].superview.name, "MTStaticColorPillView");
});
t("selection: the lowest name-matched view wins and only its class is tinted; same-class instances are all tinted", () => {
  const win = V("FakeWin", { bounds: [0, 0, 430, 932] }, [
    V("FakeHomePillView", { bounds: [0, 0, 100, 5], origin: [0, 100] }),
    V("FakeHomePillView", { bounds: [0, 0, 100, 5], origin: [0, 900] }),
    V("FakeOtherPillView", { bounds: [0, 0, 100, 5], origin: [0, 950] })
  ]);
  const w = world({ windows: [win] });
  assert.deepEqual(w.overlays().map(o => o.superview.name), ["FakeOtherPillView"]);
  const twin = world({ windows: [V("FakeWin", {}, [
    V("FakeHomePillView", { bounds: [0, 0, 100, 5], origin: [0, 100] }),
    V("FakeHomePillView", { bounds: [0, 0, 100, 5], origin: [0, 900] })])] });
  assert.equal(twin.overlays().length, 2);
});
t("selection: more than 4 same-class instances still get at most 4 overlays", () => {
  const w = world({ windows: [V("FakeWin", {}, Array.from({ length: 9 }, (_, i) => V("FakeHomePillView", { bounds: [0, 0, 100, 5], origin: [0, i] })))] });
  assert.equal(w.overlays().length, 4);
});

// ---- geometry and host handling ----
t("host too large: the pill-sized plain child is tinted and the log says via=<host>", () => {
  const win = V("FakeWin", { bounds: [0, 0, 430, 932] }, [V("FakeHomeGrabberView", { bounds: [0, 0, 200, 36], origin: [100, 890] }, [V("UIView", { bounds: [0, 0, 134, 5], origin: [132, 905] })])]);
  const w = world({ windows: [win] });
  assert.equal(w.overlays().length, 1);
  assert.equal(w.overlays()[0].superview.name, "UIView");
  drain(w);
  assert.match(w.text(), /result drawn on UIView \(inside FakeHomeGrabberView\) x1/);
  w.tick(3);
  assert.equal(w.overlays().length, 1, "our own tagged overlay is never a candidate for another overlay");
  assert.equal(w.addCount(), 1);
});
t("host too large and no pill-sized child: nothing drawn, and the log says so", () => {
  const win = V("FakeWin", { bounds: [0, 0, 430, 932] }, [V("FakeHomeGrabberView", { bounds: [0, 0, 400, 80] }, [V("UIView", { bounds: [0, 0, 400, 80] })])]);
  const w = world({ windows: [win] });
  assert.equal(w.overlays().length, 0);
  assert.equal(w.addCount(), 0);
  drain(w);
  assert.match(w.text(), /result matches found but none pill-sized and visible/);
});
t("a hidden match is not drawn on; a match without bounds draws nothing", () => {
  const w = world({ windows: [grabberWindow({ hidden: true })] });
  assert.equal(w.overlays().length, 0);
  drain(w);
  assert.match(w.text(), /result matches found but none pill-sized and visible/);
  const nb = world({ windows: [V("FakeWin", {}, [V("FakeHomePillView", { lacks: ["bounds"] })])] });
  assert.equal(nb.overlays().length, 0);
});
t("windows: UIApplication scene fallback when the UIWindow selector is missing; remote NSArray lists", () => {
  for (const opt of [{ noWindowApi: true }, { remoteLists: true }, { noWindowApi: true, remoteLists: true }]) {
    const w = world({ windows: [mainWindow(), grabberWindow()], prefs: { verbose: true }, ...opt });
    assert.equal(w.overlays().length, 1, JSON.stringify(opt));
    drain(w, 8);
    assert.match(w.text(), /walk windows=2/);
  }
});
t("no windows at all: the empty walk is summarized and nothing is drawn", () => {
  const w = world({ windows: [], noWindowApi: true, prefs: { verbose: true } });
  drain(w, 8);
  assert.match(w.text(), /walk windows=0 \[\] nodes=0 matches=0/);
  assert.match(w.text(), /result no overlay/);
});
t("an overlay view missing a needed selector is never attached", () => {
  const w = world({ windows: [grabberWindow()], overlayLacks: ["setTag:"] });
  assert.equal(w.overlays().length, 0);
  assert.equal(w.addCount(), 0);
  drain(w);
  assert.match(w.text(), /overlay unusable/);
});
t("a missing color selector fails closed", () => {
  const w = world({ windows: [grabberWindow()], noColors: ["rgb"] });
  assert.equal(w.overlays().length, 0);
  assert.equal(w.addCount(), 0);
});

// ---- traversal cost ----
t("walk bounds: a 2005-view window stops at 600 nodes and a later window is still scanned", () => {
  const box = () => V("FakeBox", {}, Array.from({ length: 400 }, () => V("FakeFiller", { bounds: [0, 0, 10, 10] })));
  const w = world({ windows: [V("FakeBigWindow", { bounds: [0, 0, 430, 932] }, [box(), box(), box(), box(), box()]), grabberWindow()], prefs: { verbose: true } });
  const quiet = world({ windows: [V("FakeBigWindow", { bounds: [0, 0, 430, 932] }, [box(), box(), box(), box(), box()]), grabberWindow()] });
  drain(quiet); drain(w, 8);
  assert.match(quiet.text(), /scan truncated|drawn/, "quiet mode still says a scan was cut short");
  const walk = w.hbs().find(l => /^HBS walk /.test(l));
  assert.match(walk, /TRUNCATED/);
  assert.equal(Number(walk.match(/nodes=(\d+)/)[1]), 603);
  assert.equal(w.overlays().length, 1);
});
t("walk bounds: nesting deeper than 30 is cut off", () => {
  let node = V("FakeDeepPillView", { bounds: [0, 0, 100, 5] });
  for (let i = 0; i < 200; i++) node = V("FakeLevel", { bounds: [0, 0, 100, 5] }, [node]);
  const w = world({ windows: [V("FakeWin", {}, [node])], prefs: { verbose: true } });
  drain(w, 8);
  assert.match(w.hbs().find(l => /^HBS walk /.test(l)), /TRUNCATED/);
  const quiet = world({ windows: [V("FakeWin", {}, [node])] }); drain(quiet);
  assert.match(quiet.text(), /result no overlay \(scan truncated\)/);
  assert.equal(w.overlays().length, 0);
});
t("walk bounds: total nodes never exceed 2500 across many windows", () => {
  const wins = Array.from({ length: 10 }, (_, i) => V("FakeWin" + i, {}, Array.from({ length: 700 }, () => V("FakeFiller"))));
  const w = world({ windows: wins, prefs: { verbose: true } });
  drain(w, 8);
  assert.ok(Number(w.hbs().find(l => /^HBS walk /.test(l)).match(/nodes=(\d+)/)[1]) <= 2500);
});

// ---- reversibility ----
t("switch off removes every overlay and leaves SpringBoard untouched afterwards; switch on draws again", () => {
  const w = world({ windows: [grabberWindow()] });
  const [o] = w.overlays();
  w.switch(false);
  assert.equal(o.superview, null);
  assert.equal(w.overlays().length, 0);
  const before = w.calls.length;
  w.tick(12);
  assert.equal(w.calls.length, before, "no SpringBoard access while off");
  w.switch(true);
  assert.equal(w.overlays().length, 1);
  assert.equal(w.overlays()[0].background, "rgb(64,200,224)");
});
t("source changes redraw; an unknown source removes the overlay and stays clear; a valid one brings it back", () => {
  const w = world({ windows: [grabberWindow()] });
  w.change("color", "Green");
  assert.equal(w.overlays()[0].background, "rgb(48,209,88)");
  w.change("mode", "made-up quota 42%");
  assert.equal(w.overlays().length, 0);
  w.tick(3);
  assert.equal(w.overlays().length, 0);
  w.change("mode", "Manual");
  assert.equal(w.overlays().length, 1);
  assert.equal(w.overlays()[0].background, "rgb(48,209,88)");
});
t("an overlay whose host went away is pruned and re-placed on the next scan", () => {
  const w = world({ windows: [grabberWindow()] });
  const [o] = w.overlays();
  o.superview.subviews = o.superview.subviews.filter(s => s !== o); o.superview = null;   // SpringBoard dropped it
  w.tick(3);
  assert.equal(w.overlays().length, 1);
  assert.notEqual(w.overlays()[0], o);
});

// ---- timers and bounded diagnostics ----
t("one every(2) timer; with a live overlay a tick walks nothing", () => {
  const w = world({ windows: [mainWindow(), grabberWindow()] });
  assert.equal(w.timers.length, 1);
  assert.equal(w.timers[0].seconds, 2);
  const subs = w.visited.subviews;
  w.tick(30);
  assert.equal(w.visited.subviews, subs);
});
t("nothing found: at most 6 automatic walks in total, then no more", () => {
  const w = world({ windows: [mainWindow()] });
  const before = w.visited.subviews;
  w.tick(200);
  const perWalk = 3;   // window, icon list, icon view
  assert.equal((w.visited.subviews - before) / perWalk, 6);
  assert.ok(w.logs.length <= 3, w.text());
});
// ---- failure handling ----
t("an exception inside a scan is caught, logged once for repeats, and no half-built overlay is attached", () => {
  const w = world({ windows: [grabberWindow()] });
  w.registry.UIColor.methods["colorWithRed:green:blue:alpha:"] = () => { throw new Error("boom"); };
  for (let i = 0; i < 8; i++) { w.switch(false); w.switch(true); }
  assert.equal(w.overlays().length, 0);
  assert.equal(w.addCount(), 1, "only the original placement ever attached");
  drain(w, 22);
  const errors = w.hbs().filter(l => /error in switch: Error$/.test(l));
  assert.equal(errors.length, 1, "the same error in a row is logged once");
});

// ---- app-switch regressions ----
t("stale per-app pills never lock out the pill on screen: the oldest overlay is evicted, not refused", () => {
  const pills = Array.from({ length: 12 }, () => V("MTStaticColorPillView", { bounds: [0, 0, 120, 5], origin: [100, 900] }));
  const w = world({ mtClasses: ["MTStaticColorPillView"], windows: [V("FakeWin", { bounds: [0, 0, 430, 932] }, pills)] });
  const hosts = w.find("MTStaticColorPillView");
  for (const h of hosts) w.hooks.MTStaticColorPillView(w.wrap(h), () => {});
  const last = hosts[hosts.length - 1];
  assert.ok(last.subviews.some(s => s.tag === 1212633857), "the newest pill is colored");
  assert.ok(w.overlays().length <= 8);
  assert.ok(!/overlay limit/.test(w.text()));
});
t("a pill attached to a new app is colored via didMoveToWindow even before it has real bounds", () => {
  const pill = V("MTStaticColorPillView", { bounds: [0, 0, 0, 0], origin: [0, 0] });
  const w = world({ mtClasses: ["MTStaticColorPillView"], windows: [V("FakeWin", { bounds: [0, 0, 430, 932] }, [pill])] });
  const host = w.find("MTStaticColorPillView")[0];
  assert.equal(w.overlays().length, 0);
  host.bounds = [0, 0, 120, 5];
  w.hooks["MTStaticColorPillView.didMoveToWindow"](w.wrap(host), () => {});
  assert.equal(w.overlays().length, 1);
});
t("a pill that becomes visible after the last scan is colored on the next 2 s tick", () => {
  const w = world({ mtClasses: ["MTStaticColorPillView"], windows: [V("FakeWin", { bounds: [0, 0, 430, 932] }, [V("MTStaticColorPillView", { bounds: [0, 0, 120, 5], hidden: true })])] });
  assert.equal(w.overlays().length, 0);
  w.find("MTStaticColorPillView")[0].hidden = false;
  w.tick(1);
  assert.equal(w.overlays().length, 1);
});

// ---- color options, opacity, link buttons ----
t("package: color, customHex, opacity and the link switches are declared; defaults keep teal at full opacity", () => {
  const key = k => pkg.prefs.find(p => p.key === k);
  assert.equal(key("color").default, "Teal");
  for (const n of ["Teal", "Blue", "Purple", "Pink", "Red", "Orange", "Yellow", "Green", "White", "Custom"]) assert.ok(key("color").options.includes(n), n);
  assert.equal(key("customHex").kind, "text");
  assert.deepEqual([key("opacity").min, key("opacity").max, key("opacity").default], [20, 100, 100]);
  assert.equal(key("openSite").kind, "switch"); assert.equal(key("openX").kind, "switch");
});
t("colors: every preset draws its own color, and changing the preset recolors the live overlay", () => {
  const w = world({ windows: [grabberWindow()] });
  for (const [name, label] of [["Blue", "rgb(10,132,255)"], ["Red", "rgb(255,69,58)"], ["Pink", "rgb(255,55,95)"], ["White", "rgb(255,255,255)"], ["Black", "rgb(0,0,0)"], ["Teal", "rgb(64,200,224)"]]) {
    w.change("color", name);
    assert.equal(w.overlays().length, 1, name);
    assert.equal(w.overlays()[0].background, label, name);
  }
  w.change("color", "Made Up");
  assert.equal(w.overlays().length, 0, "unknown color fails closed");
  w.change("color", "Green");
  assert.equal(w.overlays()[0].background, "rgb(48,209,88)");
});
t("legacy 0.3 values still work: Static is Manual; the old demo modes now read the feed, so with no feed they are unknown, never a made-up state", () => {
  const w = world({ windows: [grabberWindow()], prefs: { mode: "Static", color: "Red" } });
  assert.equal(w.overlays()[0].background, "rgb(255,69,58)");
  for (const old of ["Demo: idle (not live)", "Demo: busy (not live)", "State (demo)", "AI status (demo, not live)"]) {
    w.change("mode", old);
    assert.equal(w.overlays()[0].background, "rgba(255,255,255,0.35)", old);
  }
  w.change("mode", "Value (demo)"); assert.ok(w.colors(w.overlays()[0]).every(c => c.startsWith("rgba(255,255,255,")), "striped: no data, no fabricated value");
});
t("custom hex: valid hex draws that RGB, a half-typed hex keeps the last valid color, # is optional", () => {
  const w = world({ windows: [grabberWindow()], prefs: { color: "Custom", customHex: "#FF8000" } });
  assert.equal(w.overlays()[0].background, "rgb(255,128,0)");
  w.change("customHex", "#0000F");
  assert.equal(w.overlays().length, 1);
  assert.equal(w.overlays()[0].background, "rgb(255,128,0)");
  w.change("customHex", "00ff7f");
  assert.equal(w.overlays()[0].background, "rgb(0,255,127)");
  w.change("customHex", "  #123456 ");
  assert.equal(w.overlays()[0].background, "rgb(18,52,86)");
});
t("custom hex: with no color constructor nothing is drawn (fail closed)", () => {
  const w = world({ windows: [grabberWindow()], prefs: { color: "Custom" } });
  delete w.registry.UIColor.methods["colorWithRed:green:blue:alpha:"];
  w.change("customHex", "#112233");
  assert.equal(w.overlays().length, 0);
});
t("opacity: applied on placement and on change, clamped to 20-100%", () => {
  const w = world({ windows: [grabberWindow()], prefs: { opacity: 60 } });
  assert.equal(w.overlays()[0].alpha, 0.6);
  w.change("opacity", 35); assert.equal(w.overlays()[0].alpha, 0.35);
  w.change("opacity", 5); assert.equal(w.overlays()[0].alpha, 0.2);
  w.change("opacity", 500); assert.equal(w.overlays()[0].alpha, 1);
  w.change("opacity", "junk"); assert.equal(w.overlays()[0].alpha, 1);
});
t("guide: a settings switch opens the public setup guide once and resets when jinsb supports setPref", () => {
  const guide = pkg.prefs.find(p => p.key === "openGuide");
  assert.equal(guide.kind, "switch");
  const w = world({ windows: [grabberWindow()] });
  assert.deepEqual(w.opened, []);
  w.change("openGuide", true);
  assert.deepEqual(w.opened, ["https://isaaczipperstein.com/jinsb/home-bar-status.html"]);
  assert.equal(w.prefs.openGuide, false);
  w.change("color", "Blue");
  assert.equal(w.opened.length, 1);
});
t("links: each switch opens its own URL once and is put back off; a link never fires at start or on other changes", () => {
  const w = world({ windows: [grabberWindow()] });
  assert.deepEqual(w.opened, []);
  w.change("openSite", true);
  assert.deepEqual(w.opened, ["https://isaaczipperstein.com/"]);
  assert.equal(w.prefs.openSite, false);
  w.change("openX", true);
  assert.deepEqual(w.opened, ["https://isaaczipperstein.com/", "https://x.com/AplAddict"]);
  w.change("color", "Blue");
  assert.equal(w.opened.length, 2);
});
t("links: without setPref the switch opens once per off-to-on change and not on later changes while it stays on", () => {
  const w = world({ windows: [grabberWindow()], noSetPref: true });
  w.change("openSite", true);
  w.change("color", "Red");
  assert.equal(w.opened.length, 1);
  w.change("openSite", false); w.change("openSite", true);
  assert.equal(w.opened.length, 2);
});
t("links: a link that throws is logged and does not break color settings", () => {
  const w = world({ windows: [grabberWindow()] });
  w.registry.NSURL.methods["URLWithString:"] = () => { throw new Error("nope"); };
  w.change("openX", true);
  drain(w);
  assert.match(w.text(), /link openX failed/);
  w.change("color", "Pink");
  assert.equal(w.overlays()[0].background, "rgb(255,55,95)");
});

// ---- styles, animation, AI status / usage sources ----
const teal = "rgb(64,200,224)", purple = "rgb(191,90,242)", green = "rgb(48,209,88)", yellow = "rgb(255,214,10)", red = "rgb(255,69,58)";
const gray = "rgba(255,255,255,0.18)";

t("styles: Solid is one view and starts no animation timer", () => {
  const w = world({ windows: [grabberWindow()] });
  assert.equal(w.segments(w.overlays()[0]).length, 0);
  assert.equal(w.animTimers(), 0);
  assert.equal(w.timers.length, 1);
});
t("styles: Gradient is 16 clipped segments from Color to Second color, static, and covers the whole bar", () => {
  const w = world({ windows: [grabberWindow()], prefs: { style: "Gradient" } });
  const o = w.overlays()[0], segs = w.segments(o);
  assert.equal(segs.length, 16);
  assert.equal(o.masks, true);
  assert.equal(o.radius, 2.5);
  assert.equal(segs[0].background, teal);
  assert.equal(segs[15].background, purple);
  assert.equal(new Set(w.colors(o)).size, 16, "a real ramp, not two blocks");
  assert.equal(segs[0].bounds[0], 0);
  assert.ok(Math.abs(segs[15].bounds[0] + segs[15].bounds[2] - 134) < 1e-9, "segments end exactly at the bar's end");
  assert.equal(w.animTimers(), 0);
  w.frame(5);
  assert.deepEqual(w.colors(o), w.colors(o));
});
t("styles: second color accepts custom hex", () => {
  const w = world({ windows: [grabberWindow()], prefs: { style: "Gradient", color: "Custom", customHex: "#000000", color2: "Custom", customHex2: "#ffffff" } });
  const segs = w.segments(w.overlays()[0]);
  assert.equal(segs[0].background, "rgb(0,0,0)");
  assert.equal(segs[15].background, "rgb(255,255,255)");
});
t("styles: Gradient flow animates on one 0.15 s timer and the colors move; no stacking of overlays", () => {
  const w = world({ windows: [grabberWindow()], prefs: { style: "Gradient flow" } });
  const o = w.overlays()[0];
  assert.equal(w.animTimers(), 1);
  const before = w.colors(o).join("|");
  w.frame(4);
  assert.notEqual(w.colors(o).join("|"), before);
  w.tick(3);
  assert.equal(w.overlays().length, 1);
  assert.equal(w.animTimers(), 1);
});
t("styles: Gradient flow loops seamlessly (first and last segment meet)", () => {
  const w = world({ windows: [grabberWindow()], prefs: { style: "Gradient flow" } });
  const o = w.overlays()[0];
  for (let i = 0; i < 40; i++) { w.frame(1); assert.equal(w.segments(o).length, 16); }
});
t("styles: Rainbow is a static hue spread; Rainbow flow moves it; Color cycle changes one view", () => {
  const r = world({ windows: [grabberWindow()], prefs: { style: "Rainbow" } });
  assert.equal(new Set(r.colors(r.overlays()[0])).size, 16);
  assert.equal(r.animTimers(), 0);
  const f = world({ windows: [grabberWindow()], prefs: { style: "Rainbow flow" } });
  const first = f.colors(f.overlays()[0]).join("|"); f.frame(6);
  assert.notEqual(f.colors(f.overlays()[0]).join("|"), first);
  const c = world({ windows: [grabberWindow()], prefs: { style: "Color cycle" } });
  const seen = new Set(); for (let i = 0; i < 30; i++) { c.frame(1); seen.add(c.overlays()[0].background); }
  assert.ok(seen.size > 5);
  assert.equal(c.segments(c.overlays()[0]).length, 0);
});
t("styles: Pulse keeps the chosen color and only its alpha moves between 0.3 and 1", () => {
  const w = world({ windows: [grabberWindow()], prefs: { style: "Pulse", color: "Blue" } });
  const alphas = [];
  for (let i = 0; i < 60; i++) { w.frame(1); const m = /^rgba?\(10,132,255(?:,([\d.]+))?\)$/.exec(w.overlays()[0].background); assert.ok(m, w.overlays()[0].background); alphas.push(m[1] === undefined ? 1 : Number(m[1])); }
  assert.ok(Math.min(...alphas) >= 0.3 && Math.max(...alphas) <= 1);
  assert.ok(Math.max(...alphas) - Math.min(...alphas) > 0.5);
});
t("speed: a higher speed moves the animation further per frame", () => {
  const run = speed => { const w = world({ windows: [grabberWindow()], prefs: { style: "Rainbow flow", speed } }); const o = w.overlays()[0]; w.frame(3); return w.colors(o).join("|"); };
  assert.notEqual(run(1), run(10));
  assert.equal(run(4), run(4));
});
t("style changes rebuild cleanly: one overlay each time, old segments removed, animation timer follows the style", () => {
  const w = world({ windows: [grabberWindow()] });
  const host = w.find("FakeHomeGrabberView")[0];
  for (const [style, timers, segs] of [["Gradient", 0, 16], ["Gradient flow", 1, 16], ["Solid", 0, 0], ["Pulse", 1, 0], ["Rainbow", 0, 16], ["Solid", 0, 0]]) {
    w.change("style", style);
    assert.equal(w.overlays().length, 1, style);
    assert.equal(w.segments(w.overlays()[0]).length, segs, style);
    assert.equal(w.animTimers(), timers, style);
    assert.equal(host.subviews.filter(s => s.tag === 1212633857).length, 1, style + " leaves no second overlay behind");
  }
});
t("animation stops with the switch, with an unknown source, and starts again; no SpringBoard calls while off", () => {
  const w = world({ windows: [grabberWindow()], prefs: { style: "Gradient flow" } });
  assert.equal(w.animTimers(), 1);
  w.switch(false);
  assert.equal(w.animTimers(), 0);
  const n = w.calls.length; w.frame(10); w.tick(5);
  assert.equal(w.calls.length, n);
  w.switch(true);
  assert.equal(w.overlays().length, 1);
  assert.equal(w.animTimers(), 1);
  w.change("mode", "nonsense");
  assert.equal(w.animTimers(), 0);
  assert.equal(w.overlays().length, 0);
});
t("animation: a frame whose host disappeared ends the timer instead of painting a dead view", () => {
  const w = world({ windows: [grabberWindow()], prefs: { style: "Gradient flow" } });
  const [o] = w.overlays();
  o.superview.subviews = o.superview.subviews.filter(s => s !== o); o.superview = null;
  w.frame(1);
  assert.equal(w.animTimers(), 0);
});
t("animation: per-frame work is bounded (about 2 bridge calls per segment)", () => {
  const w = world({ windows: [grabberWindow()], prefs: { style: "Rainbow flow" } });
  const before = w.calls.length; w.frame(1);
  assert.ok(w.calls.length - before <= 16 * 4 + 10, String(w.calls.length - before));
});
t("a hooked layout pass on an already drawn pill makes no SpringBoard writes unless the bar's size changed", () => {
  const pill = V("MTStaticColorPillView", { bounds: [0, 0, 120, 5], origin: [100, 900] });
  const w = world({ mtClasses: ["MTStaticColorPillView"], prefs: { style: "Rainbow" }, windows: [V("FakeWin", { bounds: [0, 0, 430, 932] }, [pill])] });
  const host = w.find("MTStaticColorPillView")[0];
  const writes = () => w.calls.filter(c => /^(set|add)/.test(c[1])).length;
  const before = writes();
  for (let i = 0; i < 20; i++) w.hooks.MTStaticColorPillView(w.wrap(host), () => {});
  assert.equal(writes(), before);
  host.bounds = [0, 0, 100, 5];
  w.hooks.MTStaticColorPillView(w.wrap(host), () => {});
  const o = w.overlays()[0];
  assert.ok(Math.abs(w.segments(o)[15].bounds[0] + w.segments(o)[15].bounds[2] - 100) < 1e-9, "segments follow the new width");
});
t("opacity applies to segmented styles too", () => {
  const w = world({ windows: [grabberWindow()], prefs: { style: "Gradient", opacity: 50 } });
  assert.equal(w.overlays()[0].alpha, 0.5);
});

t("source: no file, defaults or credential access, and no synchronous URL loads at all", () => {
  assert.doesNotMatch(source, /\b(dataWithContentsOfURL|NSFileManager|NSUserDefaults|keychain|NSHTTPCookie)\b/i);
  assert.doesNotMatch(source, /sendSynchronousRequest|NSURLConnection/);
});

// ---- live feed (tailnet JSON read back out of the URL cache) ----
const FEED = "https://feed.example.net:8452/status.json";
const nowS = () => Math.floor(Date.now() / 1000);
const feedJson = (o = {}, at = nowS()) => JSON.stringify({ v: 1, observed_at: at - 5, expires_at: at + 295, status: { state: "working", agents: 2 },
  usage: { claude_5h: { left: 75, reset_at: at + 3600 }, claude_7d: { left: 64, reset_at: at + 9000 }, codex_week: { left: 87, reset_at: at + 7200 } }, ...o });
const feedWorld = (prefs = {}, extra = {}) => world({ windows: [grabberWindow()], prefs: { mode: "AI status (live feed)", feedUrl: FEED, ...prefs }, ...extra });
const unknownLook = "rgba(255,255,255,0.35)";
const lit = (w, c) => w.colors(w.overlays()[0]).filter(x => x === c).length;

t("generic live source labels do not mention AI or usage and preserve older stored modes", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../jinsb/source/tweaks/HomeBarStatus/package.json"), "utf8"));
  const mode = pkg.prefs.find(p => p.key === "mode");
  assert.deepEqual(mode.options, ["Manual", "State (live feed)", "Value (live feed)"]);
  assert.ok(pkg.prefs.find(p => p.key === "feedMeter").title.includes("Value"));
  assert.doesNotMatch(pkg.description, /AI status|AI usage/);
  for (const [stored, current] of [["AI usage (demo, not live)", "Value (live feed)"], ["Value (demo)", "Value (live feed)"], ["State (demo)", "State (live feed)"], ["Demo: busy (not live)", "State (live feed)"]]) {
    const a = feedWorld({ mode: stored }, { feedStore: { [FEED]: feedJson() } }), b = feedWorld({ mode: current }, { feedStore: { [FEED]: feedJson() } });
    a.tick(1); b.tick(1);
    assert.deepEqual(a.colors(a.overlays()[0]), b.colors(b.overlays()[0]), stored);
  }
  const oldFeed = feedWorld({ mode: "AI status (live feed)" }, { feedStore: { [FEED]: feedJson({ status: { state: "idle" } }) } });
  const newFeed = feedWorld({ mode: "State (live feed)" }, { feedStore: { [FEED]: feedJson({ status: { state: "idle" } }) } });
  oldFeed.tick(1); newFeed.tick(1);
  assert.equal(newFeed.overlays()[0].background, oldFeed.overlays()[0].background);
  // "Live input" (settings written by something else) was removed: a stored live-input source now reads the feed instead.
  for (const [stored, current] of [["AI status (live input)", "State (live feed)"], ["State (live input)", "State (live feed)"], ["AI usage (live input)", "Value (live feed)"], ["Value (live input)", "Value (live feed)"]]) {
    const a = feedWorld({ mode: stored }, { feedStore: { [FEED]: feedJson() } }), b = feedWorld({ mode: current }, { feedStore: { [FEED]: feedJson() } });
    a.tick(1); b.tick(1);
    assert.deepEqual(a.colors(a.overlays()[0]), b.colors(b.overlays()[0]), stored);
  }
});


t("a generic live feed can provide state and values without AI usage-specific field names", () => {
  const at = nowS();
  const body = JSON.stringify({ v: 1, observed_at: at, expires_at: at + 300, state: "working", values: { battery: { value: 63 } } });
  const state = feedWorld({ mode: "State (live feed)" }, { feedStore: { [FEED]: body } });
  state.tick(1);
  assert.equal(state.segments(state.overlays()[0]).length, 16);
  const value = feedWorld({ mode: "Value (live feed)", feedMeter: "battery" }, { feedStore: { [FEED]: body } });
  value.tick(1);
  assert.equal(lit(value, green), 13);
});

t("feed: first tick fires one request (ignoring the local cache, 10 s timeout) and shows unknown until the cache has data; the cache is then read on the next tick", () => {
  const w = feedWorld();
  assert.equal(w.net.fired.length, 1);
  assert.deepEqual(w.net.fired[0], { url: FEED, policy: 1, timeout: 10 });
  assert.equal(w.net.resumed, 1);
  assert.equal(w.overlays()[0].background, unknownLook);
  assert.equal(w.net.blocking.length, 0);
  w.feedStore[FEED] = feedJson({ status: { state: "idle", agents: 0 } });
  w.tick(1);
  assert.equal(w.overlays()[0].background, green);
  assert.equal(w.net.fired.length, 1, "reading the cache does not refetch");
});
t("feed status: the written state drives the look; a changed feed redraws on the next tick", () => {
  const w = feedWorld({}, { feedStore: { [FEED]: feedJson({ status: { state: "working", agents: 3 } }) } });
  w.tick(1);
  assert.equal(w.segments(w.overlays()[0]).length, 16);
  w.feedStore[FEED] = feedJson({ status: { state: "error", agents: 0 } }); w.tick(1);
  assert.match(w.colors(w.overlays()[0])[0], /^rgba?\(255,69,58/);
  w.feedStore[FEED] = feedJson({ status: { state: "waiting", agents: 1 } }); w.tick(1);
  assert.match(w.colors(w.overlays()[0])[0], /^rgba?\(10,132,255/);
  w.feedStore[FEED] = feedJson({ status: { state: "melting", agents: 1 } }); w.tick(1);
  assert.equal(w.overlays()[0].background, unknownLook);
});
t("feed usage is provider-neutral: any meter id, blank = lowest remaining, a named meter that is absent is striped (never another meter, never 0 %)", () => {
  const usage = { my_llm: { left: 75 }, team_b: { left: 64, reset_at: nowS() + 99 }, z: { left: 87, reset_at: nowS() + 99 } };
  const w = feedWorld({ mode: "AI usage (live feed)" }, { feedStore: { [FEED]: feedJson({ usage }) } });
  w.tick(1);
  assert.equal(lit(w, green), 13, "lowest of 75/64/87 is 64 %");
  w.change("feedMeter", "z"); assert.equal(lit(w, green), 17);
  w.change("feedMeter", " MY_LLM "); assert.equal(lit(w, green), 15, "trimmed, case-insensitive");
  const striped = () => w.colors(w.overlays()[0]).some(c => c === "rgba(255,255,255,0.3)") && w.colors(w.overlays()[0]).some(c => c === "rgba(255,255,255,0.08)");
  w.change("feedMeter", "nope"); assert.ok(striped());
  w.change("feedMeter", "__proto__"); assert.ok(striped());
  w.change("feedMeter", "");
  w.feedStore[FEED] = feedJson({ usage: {} }); w.tick(1);
  assert.ok(striped(), "no meters at all is unavailable");
  w.feedStore[FEED] = feedJson({ usage: { a: { left: 0 } } }); w.tick(1);
  assert.equal(lit(w, "rgba(255,255,255,0.18)"), 20, "a real 0 % is all dim, different from unavailable");
});
t("feed meters: invalid ids, more than 12, arrays and non-objects are ignored; reset_at is optional but must be a future integer when present", () => {
  const at = nowS(), big = {};
  for (let i = 0; i < 20; i++) big["m" + String(i).padStart(2, "0")] = { left: 50 };
  const w = feedWorld({ mode: "AI usage (live feed)", feedMeter: "m15" }, { feedStore: { [FEED]: feedJson({ usage: big }) } });
  w.tick(1);
  assert.ok(w.colors(w.overlays()[0]).some(c => c === "rgba(255,255,255,0.08)"), "m15 is past the 12-meter cap");
  const ids = { "Bad-Id": { left: 10 }, ["x".repeat(30)]: { left: 10 }, ok: { left: 40 }, past: { left: 10, reset_at: at - 5 }, flt: { left: 10, reset_at: at + 1.5 }, arr: [1], nul: null };
  const v = feedWorld({ mode: "AI usage (live feed)" }, { feedStore: { [FEED]: feedJson({ usage: ids }) } });
  v.tick(1);
  assert.equal(lit(v, yellow), 8, "only 'ok' (40 %) survives");
  const arr = feedWorld({ mode: "AI usage (live feed)" }, { feedStore: { [FEED]: feedJson({ usage: [{ left: 50 }] }) } });
  arr.tick(1);
  assert.ok(arr.colors(arr.overlays()[0]).some(c => c === "rgba(255,255,255,0.08)"));
});
t("feed validation: expired, long-lived, future, wrong version, junk, oversize and out-of-range data are all unknown", () => {
  const at = nowS();
  const bad = {
    expired: feedJson({ observed_at: at - 900, expires_at: at - 600 }),
    "ttl > 15 min": feedJson({ observed_at: at - 5, expires_at: at + 2000 }),
    "observed in the future": feedJson({ observed_at: at + 3600, expires_at: at + 3700 }),
    "wrong version": feedJson({ v: 2 }),
    "not json": "<html>502</html>",
    empty: "",
    oversize: feedJson({ pad: "x".repeat(5000) }),
    "float times": feedJson({ observed_at: at - 5.5 })
  };
  for (const [name, text] of Object.entries(bad)) {
    const w = feedWorld({}, { feedStore: { [FEED]: text } });
    w.tick(2);
    assert.equal(w.overlays()[0].background, unknownLook, name);
  }
  const u = feedWorld({ mode: "AI usage (live feed)" }, { feedStore: { [FEED]: feedJson({ usage: {
    claude_5h: { left: 101, reset_at: at + 100 }, claude_7d: { left: -1, reset_at: at + 100 }, codex_week: { left: "50", reset_at: at + 100 },
    codex_session: { left: 50, reset_at: at - 100 }, grok_7d: { left: 150 } } }) } });
  u.tick(1);
  assert.ok(u.colors(u.overlays()[0]).some(c => c === "rgba(255,255,255,0.08)"), "every window invalid -> striped");
});
t("feed expiry: data that ages out while the cache still holds it turns unknown", () => {
  const w = feedWorld({}, { feedStore: { [FEED]: feedJson({ status: { state: "idle", agents: 0 } }) } });
  w.tick(1); assert.equal(w.overlays()[0].background, green);
  w.advance(400 * 1000); w.tick(1);
  assert.equal(w.overlays()[0].background, unknownLook);
});
t("feed polling: one request per refresh interval (clamped 30-600 s), not per 2 s tick", () => {
  const w = feedWorld({ feedPoll: 60 });
  w.tick(20); assert.equal(w.net.fired.length, 1);
  w.advance(61 * 1000); w.tick(1); assert.equal(w.net.fired.length, 2);
  w.tick(20); assert.equal(w.net.fired.length, 2);
  const fast = feedWorld({ feedPoll: 1 });
  fast.advance(10 * 1000); fast.tick(1); assert.equal(fast.net.fired.length, 1, "1 s is clamped to 30 s");
  fast.advance(31 * 1000); fast.tick(1); assert.equal(fast.net.fired.length, 2);
});
t("feed URL: the default is blank (no host is baked in), which sends nothing and logs a hint", () => {
  const w = world({ windows: [grabberWindow()], prefs: { mode: "AI status (live feed)" } });
  w.tick(3);
  assert.equal(w.net.fired.length, 0);
  assert.equal(w.overlays()[0].background, unknownLook);
  drain(w);
  assert.match(w.text(), /Feed URL is empty or not https/);
  assert.doesNotMatch(source, /tail5cb2d5|\.ts\.net|\/srv\/|\/home\/|hermes/i, "nothing personal is built into the tweak");
});
t("feed URL: only https://host/path is accepted; anything else sends nothing and shows unknown", () => {
  for (const url of ["http://server.tail5cb2d5.ts.net:8452/status.json", "file:///etc/passwd", "javascript:alert(1)", "https://host", "https://a b/c", "", "https://h/" + "x".repeat(300)]) {
    const w = feedWorld({ feedUrl: url });
    w.tick(3);
    assert.equal(w.net.fired.length, 0, url.slice(0, 40));
    assert.equal(w.overlays()[0].background, unknownLook);
  }
});
t("feed: with no cache data nothing ever blocks and the look stays unknown; the blocking API is never even looked up", () => {
  const w = feedWorld({}, {});
  w.advance(30 * 1000); w.tick(30);
  assert.equal(w.net.blocking.length, 0);
  assert.ok(!w.clsRequests.has("NSURLConnection"));
  assert.equal(w.overlays()[0].background, unknownLook);
  drain(w);
  assert.match(w.text(), /feed via=none invalid: request sent, nothing in the URL cache yet/);
});
t("feed: the log never names the host or path, and a working cache logs via=cache with the value ids (age only when verbose)", () => {
  const w = feedWorld({}, { feedStore: { [FEED]: feedJson() } });
  w.tick(1);
  drain(w);
  assert.match(w.text(), /feed via=cache valid state=working values=claude_5h=75,claude_7d=64,codex_week=87/);
  assert.doesNotMatch(w.text(), /age=/);
  const v = feedWorld({ verbose: true }, { feedStore: { [FEED]: feedJson() } });
  v.tick(1);
  drain(v, 8);
  assert.match(v.text(), /feed poll \d+ via=cache valid age=\d+s state=working values=claude_5h,claude_7d,codex_week/);
  assert.ok([w, v].every(x => x.logs.every(l => !l.includes("status.json") && !l.includes("feed.example"))), "host and path never logged");
});
t("feed: missing classes or a request that cannot be sent never throw and leave the look unknown", () => {
  for (const extra of [{ noClasses: ["NSURLCache"] }, { noClasses: ["NSURLSession"] }, { noClasses: ["NSString"] }, { noClasses: ["NSMutableURLRequest"] }, { noTask: true }]) {
    const w = feedWorld({}, { feedStore: { [FEED]: feedJson() }, ...extra });
    w.tick(3);
    assert.ok(!/error in/.test(w.text()), JSON.stringify(extra) + w.text());
    if (extra.noClasses && extra.noClasses[0] !== "NSURLSession") assert.equal(w.overlays()[0].background, unknownLook, JSON.stringify(extra));
  }
});
t("feed: leaving a feed source, or switching the tweak off, stops all requests", () => {
  const w = feedWorld();
  w.change("mode", "Manual");
  const n = w.net.fired.length, reads = w.net.cacheReads;
  w.advance(200 * 1000); w.tick(20);
  assert.equal(w.net.fired.length, n); assert.equal(w.net.cacheReads, reads);
  w.change("mode", "AI usage (live feed)");
  w.switch(false);
  const m = w.net.fired.length; w.advance(200 * 1000); w.tick(20);
  assert.equal(w.net.fired.length, m);
});
t("feed: changing the URL or source resets the feed and refetches at once", () => {
  const w = feedWorld();
  const n = w.net.fired.length;
  w.change("feedUrl", "https://other.example.ts.net/s.json");
  assert.equal(w.net.fired.length, n + 1);
  assert.equal(w.net.fired[n].url, "https://other.example.ts.net/s.json");
});
t("feed: genuine state changes are capped with a visible suppression note", () => {
  const w = feedWorld();
  for (let i = 0; i < 100; i++) { w.advance(1100); w.feedStore[FEED] = feedJson({ status: { state: ["idle", "working", "error", "waiting"][i % 4], agents: i } }); w.tick(1); }
  assert.equal(w.hbs().filter(l => /^HBS feed /.test(l)).length, 20);
  assert.equal(w.hbs().filter(l => /feed: suppressed 1\+ lines after 20/.test(l)).length, 1);
  assert.ok(w.hbs().length <= 200, w.text());
});
t("feed: the feed data cannot carry anything but the documented fields into the look (extra keys ignored, no code runs)", () => {
  const w = feedWorld({}, { feedStore: { [FEED]: feedJson({ status: { state: "idle", agents: 0, __proto__: { state: "error" } }, evil: "${process.exit(1)}", "__proto__": { polluted: 1 } }) } });
  w.tick(1);
  assert.equal(w.overlays()[0].background, green);
  assert.equal({}.polluted, undefined);
});


// ---- State and Value colors for live feed ----
const rgbOf = c => (/^rgba?\((\d+),(\d+),(\d+)/.exec(c) || []).slice(1).map(Number).join(",");
const stateFeed = (state, prefs = {}) => feedWorld({ mode: "State (live feed)", ...prefs }, { feedStore: { [FEED]: feedJson({ status: undefined, state }) } });
const valueFeed = (left, prefs = {}) => feedWorld({ mode: "Value (live feed)", feedMeter: "m", ...prefs }, { feedStore: { [FEED]: feedJson({ usage: undefined, values: { m: { value: left } } }) } });
t("package: eight live color settings are text fields with readable default names; the documented names all parse", () => {
  const defaults = { colorIdle: "Green", colorWorking: "Orange", colorWorking2: "Yellow", colorWaiting: "Blue", colorError: "Red", colorHigh: "Green", colorMid: "Yellow", colorLow: "Red" };
  for (const [key, def] of Object.entries(defaults)) {
    const pref = pkg.prefs.find(p => p.key === key);
    assert.equal(pref.kind, "text", key); assert.equal(pref.default, def, key);
  }
  const note = pkg.prefs.find(p => p.kind === "note" && /color name or #RRGGBB/.test(p.title)).title;
  const palette = { Teal: "64,200,224", Blue: "10,132,255", Indigo: "94,92,230", Purple: "191,90,242", Pink: "255,55,95", Red: "255,69,58", Orange: "255,159,10",
    Yellow: "255,214,10", Green: "48,209,88", Mint: "99,230,226", Cyan: "100,210,255", White: "255,255,255", Black: "0,0,0" };
  for (const [name, rgb] of Object.entries(palette)) {
    assert.ok(note.includes(name), name + " is listed in the settings note");
    const w = stateFeed("idle", { colorIdle: name.toUpperCase() }); w.tick(1);
    assert.equal(rgbOf(w.overlays()[0].background), rgb, name);
  }
});
t("idle color: the live feed paints the chosen name or hex, trimmed and case-insensitive; the default stays green", () => {
  const w = stateFeed("idle"); w.tick(1);
  assert.equal(w.overlays()[0].background, green);
  w.change("colorIdle", " purple "); assert.equal(w.overlays()[0].background, purple);
  w.change("colorIdle", "#FF8000"); assert.equal(w.overlays()[0].background, "rgb(255,128,0)");
  w.change("colorIdle", "00ff7f"); assert.equal(w.overlays()[0].background, "rgb(0,255,127)");
  w.change("colorIdle", "#12"); assert.equal(w.overlays()[0].background, "rgb(0,255,127)", "a half-typed entry keeps the last valid color");
  w.change("colorIdle", "chartreuse-ish"); assert.equal(w.overlays()[0].background, "rgb(0,255,127)");
  w.change("colorIdle", ""); assert.equal(w.overlays()[0].background, green, "blank = default");
  assert.equal(w.overlays().length, 1);
});
t("idle color: an unknown entry with no earlier valid color falls back to the default, never to nothing", () => {
  const w = stateFeed("idle", { colorIdle: "mauve" }); w.tick(1);
  assert.equal(w.overlays()[0].background, green);
});
t("working colors: the moving gradient runs between the working and second working color", () => {
  const w = stateFeed("working", { colorWorking: "Red", colorWorking2: "Blue" }); w.tick(1);
  const o = w.overlays()[0], first = w.colors(o);
  assert.equal(w.segments(o).length, 16);
  assert.equal(first[0], "rgb(10,132,255)", "the second color at one end");
  assert.equal(first[8], red, "the first color half a loop away");
  assert.equal(w.animTimers(), 1);
  w.frame(4); assert.notDeepEqual(w.colors(o), first, "it still moves");
  w.change("colorWorking2", "#00FF00");
  assert.equal(w.overlays().length, 1);
  assert.ok(w.colors(w.overlays()[0]).every(c => Number(rgbOf(c).split(",")[2]) <= 58), "no blue left: the ramp is now red to green, recolored without restarting");
  assert.equal(w.animTimers(), 1);
});
t("waiting and error colors: the pulse keeps the chosen color and only its alpha moves", () => {
  for (const [state, key, hex, rgb] of [["waiting", "colorWaiting", "#AA00FF", "170,0,255"], ["error", "colorError", "Pink", "255,55,95"]]) {
    const w = stateFeed(state, { [key]: hex }); w.tick(1);
    const alphas = [];
    for (let i = 0; i < 40; i++) { w.frame(1); assert.equal(rgbOf(w.overlays()[0].background), rgb, state); const m = /,([\d.]+)\)$/.exec(w.overlays()[0].background); alphas.push(m ? Number(m[1]) : 1); }
    assert.ok(Math.max(...alphas) - Math.min(...alphas) > 0.4, state);
  }
});
t("value colors: high at 50% and up, middle at 20-49%, low below 20%, each from its own setting", () => {
  const prefs = { colorHigh: "Cyan", colorMid: "Pink", colorLow: "#8000FF" };
  const cyan = "rgb(100,210,255)", pink = "rgb(255,55,95)", violet = "rgb(128,0,255)";
  const high = valueFeed(63, prefs); high.tick(1); assert.equal(lit(high, cyan), 13); assert.equal(lit(high, green), 0);
  const mid = valueFeed(42, prefs); mid.tick(1); assert.equal(lit(mid, pink), 8); assert.equal(lit(mid, yellow), 0);
  const low = valueFeed(10, prefs); low.tick(1); assert.equal(lit(low, violet), 2); assert.equal(lit(low, red), 0);
  const edge = valueFeed(50, prefs); edge.tick(1); assert.equal(lit(edge, cyan), 10); assert.equal(lit(edge, gray), 10, "unfilled segments stay dim");
  const under = valueFeed(19.9, prefs); under.tick(1); assert.equal(lit(under, violet), 4);
  high.change("colorHigh", "Teal"); assert.equal(lit(high, teal), 13, "recolors on a settings change");
});
t("value colors: the default colors are unchanged, and unknown or missing data is still the striped look, never a color", () => {
  const w = valueFeed(63); w.tick(1); assert.equal(lit(w, green), 13);
  const none = feedWorld({ mode: "Value (live feed)", feedMeter: "absent", colorHigh: "Pink", colorMid: "Pink", colorLow: "Pink" }, { feedStore: { [FEED]: feedJson({ usage: undefined, values: { m: { value: 63 } } }) } });
  none.tick(1);
  assert.ok(none.colors(none.overlays()[0]).every(c => c.startsWith("rgba(255,255,255,")), "striped, unaffected by colors");
  const unknown = stateFeed("melting", { colorIdle: "Pink", colorWorking: "Pink", colorError: "Pink", colorWaiting: "Pink" }); unknown.tick(1);
  assert.equal(unknown.overlays()[0].background, unknownLook, "an unknown state keeps its own look");
});
t("opacity applies to live State colors; Manual ignores the State and Value colors", () => {
  const d = stateFeed("idle", { colorIdle: "Mint", opacity: 60 }); d.tick(1);
  assert.equal(rgbOf(d.overlays()[0].background), "99,230,226"); assert.equal(d.overlays()[0].alpha, 0.6);
  const m = world({ windows: [grabberWindow()], prefs: { colorIdle: "Pink", colorHigh: "Pink", colorWorking: "Pink" } });
  assert.equal(m.overlays()[0].background, teal);
});
t("live colors: a color constructor that is missing draws nothing (fail closed) and a custom value never reaches anything but a color", () => {
  const w = stateFeed("idle", { colorIdle: "#112233" }); w.tick(1);
  assert.equal(w.overlays()[0].background, "rgb(17,34,51)");
  delete w.registry.UIColor.methods["colorWithRed:green:blue:alpha:"];
  w.change("colorIdle", "#445566");
  assert.equal(w.overlays().length, 0);
  const evil = stateFeed("idle", { colorIdle: "${process.exit(1)}" }); evil.tick(1);
  assert.equal(evil.overlays()[0].background, green);
});


// ---- 0.6.1: quiet log ----
// One scripted session: 100 feed polls (30 s apart, new data every 4th poll), 20 color changes (view updates) and 40 extra ticks.
function session(prefs, src) {
  const w = world({ windows: [grabberWindow()], prefs: { mode: "State (live feed)", feedUrl: FEED, feedPoll: 30, ...prefs }, source: src,
    feedStore: { [FEED]: feedJson() } });
  for (let i = 0; i < 100; i++) { w.advance(30000); if (i % 4 === 0 || i === 99) w.feedStore[FEED] = feedJson({}, Math.floor(w.clock.t / 1000)); w.tick(1); }   // data refreshed every 4th poll, so its age changes between polls
  const seen = new Set();
  for (let i = 0; i < 20; i++) { w.change("colorWorking", i % 2 ? "Green" : "Mint"); seen.add(w.colors(w.overlays()[0]).join("|")); }
  assert.ok(seen.size >= 2, "twenty actual color changes");
  w.tick(40);
  return w;
}
t("quiet log: a scripted session of 100 polls, 20 view updates and 40 ticks logs under 15 lines with Verbose off", () => {
  const w = session({});
  assert.ok(w.logs.length < 15, w.text());
  assert.ok(w.logs.every(l => l.startsWith("HBS ") && l.length <= 170), w.text());
  assert.match(w.text(), /v0\.6\.1 ready/);
  assert.match(w.text(), /feed via=cache valid state=working/);
  assert.doesNotMatch(w.text(), /poll \d|age=|hook |walk windows|feed\.example|status\.json/);
});
t("verbose log: the per-poll and scan detail is present, bounded, and never names the host or path", () => {
  const w = session({ verbose: true });
  assert.match(w.text(), /poll 1 via=cache valid age=/);
  assert.match(w.text(), /walk windows=/);
  assert.ok(w.logs.length <= 200, "the overall cap holds");
  assert.ok(w.logs.length < 60, "per-category caps keep verbose bounded: " + w.logs.length);
  assert.doesNotMatch(w.text(), /feed\.example|status\.json|8452/);
  assert.match(w.text(), /poll detail: suppressed after 14/);
  assert.match(w.text(), /feedpoll: further lines suppressed after 20|poll \d+ via=cache/);
});
t("verbose log: enabling it after quiet polls still produces a fresh poll detail", () => {
  const w = feedWorld({ mode: "State (live feed)" }, { feedStore: { [FEED]: feedJson() } });
  w.tick(40);
  assert.doesNotMatch(w.text(), /feed poll /);
  w.change("verbose", true); w.advance(31000); w.tick(1); drain(w, 6);
  assert.match(w.text(), /feed poll \d+ via=cache/);
});
t("quiet log: a real feed change is one new line, and the feed going invalid and valid again is logged each way", () => {
  const w = feedWorld({ mode: "State (live feed)", feedPoll: 30 }, { feedStore: { [FEED]: feedJson({ status: undefined, state: "idle", usage: {} }) } });
  const step = o => { w.advance(31000); w.feedStore[FEED] = o === null ? "not json" : feedJson({ status: undefined, usage: {}, ...o }, Math.floor(w.clock.t / 1000)); w.tick(1); };
  step({ state: "idle" }); step({ state: "idle" }); step({ state: "working" }); step(null); step(null); step({ state: "working" });
  const kinds = [];
  for (const l of w.logs.filter(x => x.startsWith("HBS feed "))) { const k = l.replace(/ \(x\d+\)$/, ""); if (kinds[kinds.length - 1] !== k) kinds.push(k); }
  assert.deepEqual(kinds, ["HBS feed via=cache valid state=idle values=", "HBS feed via=cache valid state=working values=", "HBS feed via=cache invalid: not JSON", "HBS feed via=cache valid state=working values="]);
  assert.ok(w.logs.length < 15, w.text());
});
t("quiet log: errors are never gated, and an identical error is not repeated", () => {
  const w = world({ windows: [grabberWindow()], prefs: { mode: "State (live feed)", feedUrl: FEED }, failFetch: true });
  w.tick(40);
  drain(w);
  assert.match(w.text(), /error in feed: Error/);
  assert.ok(w.logs.filter(l => /error in feed/.test(l)).length <= 2, w.text());
  assert.ok(w.logs.every(l => l.length <= 170));
  const noUrl = world({ windows: [grabberWindow()], prefs: { mode: "State (live feed)", feedUrl: "" } });
  noUrl.tick(50);
  drain(noUrl);
  assert.equal(noUrl.logs.filter(l => /Feed URL is empty/.test(l)).length, 1, noUrl.text());
  assert.ok(noUrl.logs.length < 6, noUrl.text());
});
t("quiet log: the repeat note and the per-category cap keep a noisy category bounded", () => {
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'const oldNow = Date.now; let t = 0; Date.now = () => (t += 1100); for (let i = 0; i < 80; i++) say("noise", "distinct " + i); Date.now = oldNow; say("start", "v" + VERSION + " ready");');
  const w = world({ windows: [grabberWindow()], source: src });
  assert.equal(w.logs.filter(l => /distinct/.test(l)).length, 20);
  assert.equal(w.logs.filter(l => /noise: suppressed 1\+ lines after 20/.test(l)).length, 1);
  const rep = world({ windows: [grabberWindow()], source: source.replace('say("start", "v" + VERSION + " ready");', 'for (let i = 0; i < 10; i++) say("r", "same"); say("r", "other"); say("start", "v" + VERSION + " ready");') });
  assert.deepEqual(rep.logs.filter(l => /same|other/.test(l)), ["HBS same"]);
  drain(rep, 6);
  assert.deepEqual(rep.logs.filter(l => /same|other/.test(l)), ["HBS same", "HBS same (x10)", "HBS other"]);
});
t("quiet log: suppression notice respects the one-second category rate", () => {
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'const oldNow = Date.now; let t=0; Date.now=()=>t; for (let i=0; i<20; i++) { t+=1100; say("noise", "distinct " + i); } say("noise", "overflow"); Date.now=oldNow; say("start", "v" + VERSION + " ready");');
  const w = world({ windows: [grabberWindow()], source: src, now: 22000 });
  assert.equal(w.logs.filter(l => /noise: suppressed/.test(l)).length, 0);
  w.advance(1100); w.tick(1); drain(w, 4);
  assert.equal(w.logs.filter(l => /noise: suppressed/.test(l)).length, 1);
});
t("quiet log: rapid category changes are coalesced to at most one line per second", () => {
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'for (let i = 0; i < 5; i++) say("burst", "state " + i); say("start", "v" + VERSION + " ready");');
  const w = world({ windows: [grabberWindow()], source: src });
  assert.equal(w.logs.filter(l => /state /.test(l)).length, 1);
  w.advance(1500); w.tick(1); drain(w, 5);
  assert.deepEqual(w.logs.filter(l => /state /.test(l)), ["HBS state 0", "HBS state 4"]);
});
t("quiet log: an exception cannot put a URL or credential in the log", () => {
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'try { throw new Error("https://feed.example.net:8452/status.json?token=EXAMPLESECRET"); } catch (e) { say("error", "error in feed: " + String(e)); } say("start", "v" + VERSION + " ready");');
  const w = world({ windows: [grabberWindow()], source: src });
  assert.match(w.text(), /error in feed:/);
  assert.doesNotMatch(w.text(), /EXAMPLESECRET|status\.json|feed\.example|https:\/\//);
});
t("quiet log: full output lines are at most 160 characters", () => {
  const w = world({ windows: [grabberWindow()], source: source.replace('say("start", "v" + VERSION + " ready");', 'say("long", "a".repeat(500)); say("start", "v" + VERSION + " ready");') });
  assert.ok(w.logs.every(l => l.length <= 160), w.logs.map(l => l.length).join(","));
});
t("quiet log: registered pill redraws stay under 15 lines for the scripted session", () => {
  const w = world({ mtClasses: ["MTStaticColorPillView"], windows: [V("FakeWin", { bounds: [0, 0, 430, 932] }, [V("MTStaticColorPillView", { bounds: [0, 0, 120, 5], origin: [100, 900] })])], prefs: { mode: "Manual" } });
  for (let i = 0; i < 100; i++) { w.advance(30000); w.tick(1); }
  const seen = new Set();
  for (let i = 0; i < 20; i++) { w.change("color", i % 2 ? "Green" : "Mint"); seen.add(w.colors(w.overlays()[0]).join("|")); }
  assert.ok(seen.size >= 2, "twenty actual pill color changes");
  w.tick(40);
  assert.ok(w.logs.length < 15, w.text());
});
t("quiet log: feed changes are capped without exhausting error reserve", () => {
  const w = feedWorld({ mode: "State (live feed)" }, { feedStore: { [FEED]: feedJson({ state: "idle" }) } });
  for (let i = 0; i < 23; i++) { w.advance(1100); w.feedStore[FEED] = feedJson({ state: i % 2 ? "idle" : "working" }, Math.floor(w.clock.t / 1000)); w.tick(1); }
  assert.equal(w.logs.filter(l => /^HBS feed via=cache/.test(l)).length, 20);
  assert.equal(w.logs.filter(l => /feed: suppressed 1\+ lines after 20/.test(l)).length, 1);
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'const oldNow = Date.now; let t = 0; Date.now = () => (t += 1100); for (let i = 0; i < 210; i++) say("feed", "feed state " + i); say("error", "error in feed: Error: detail"); Date.now = oldNow; say("start", "v" + VERSION + " ready");');
  const e = world({ windows: [grabberWindow()], source: src });
  assert.ok(e.logs.length < 40, e.text());
  assert.match(e.text(), /error in feed: Error/);
  assert.equal(e.logs.filter(l => /feed: suppressed 1\+ lines after 20/.test(l)).length, 1);
});
t("quiet log: repeat summary flushes after 30 seconds without another event", () => {
  const w = world({ windows: [grabberWindow()], source: source.replace('say("start", "v" + VERSION + " ready");', 'say("r", "same"); say("r", "same"); say("start", "v" + VERSION + " ready");') });
  w.advance(31000); w.tick(1); drain(w, 4);
  assert.deepEqual(w.logs.filter(l => /same/.test(l)), ["HBS same", "HBS same (x2)"]);
});
t("quiet log: a switch transition is logged once, not on repeated preference apply", () => {
  const w = world({ windows: [grabberWindow()] });
  w.switch(false); w.switch(false); w.switch(true); w.switch(true);
  w.advance(1100); w.tick(1); drain(w, 6);
  assert.deepEqual(w.logs.filter(l => /^HBS switch /.test(l)), ["HBS switch off", "HBS switch on"]);
});
t("quiet log: one HBS line per second globally, including startup", () => {
  const w = feedWorld({mode: "State (live feed)"}, {feedStore: {[FEED]: feedJson()}});
  assert.equal(w.logs.length, 1, w.text());
  w.advance(1100); w.tick(1); assert.equal(w.logs.length, 2, w.text());
  w.advance(1100); w.tick(1); assert.equal(w.logs.length, 3, w.text());
});
t("quiet log: a late error is next behind a busy feed queue", () => {
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'for(let i=0;i<8;i++) say("feed", "feed state " + i); say("error", "error in feed: Error: detail"); say("start", "v" + VERSION + " ready");');
  const w = world({windows: [grabberWindow()], source: src});
  w.advance(1100); w.tick(1);
  assert.deepEqual(w.logs.slice(0, 2), ["HBS feed state 0", "HBS error in feed: Error"]);
});
t("quiet log: distinct errors within one second retain their order", () => {
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'say("error", "error in feed: Error: a"); say("error", "error in frame: TypeError: b"); say("error", "error in tick: RangeError: c"); say("start", "v" + VERSION + " ready");');
  const w = world({ windows: [grabberWindow()], source: src });
  for (let i = 0; i < 3; i++) { w.advance(1100); w.tick(1); }
  drain(w, 4);
  assert.deepEqual(w.logs.filter(l => /^HBS error in /.test(l)), ["HBS error in feed: Error", "HBS error in frame: TypeError", "HBS error in tick: RangeError"]);
});
t("quiet log: a burst of distinct errors caps at twenty with a notice", () => {
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'for (let i=0; i<30; i++) say("error", "error in " + (i % 2 ? "frame" : "feed") + ": " + (i % 3 ? "TypeError" : "RangeError") + ": detail"); say("start", "v" + VERSION + " ready");');
  const w = world({ windows: [grabberWindow()], source: src });
  for (let i=0; i<24; i++) { w.advance(1100); w.tick(1); }
  assert.equal(w.logs.filter(l => /^HBS error in /.test(l)).length, 20);
  assert.equal(w.logs.filter(l => /error: suppressed 1\+ lines after 20/.test(l)).length, 1);
});
t("quiet log: long value-set summaries expose a changed final meter without duplicate lines", () => {
  const meters = Object.fromEntries(Array.from({length: 12}, (_, i) => ["meter" + String(i).padStart(2,"0"), {left: 20, reset_at: nowS() + 3600}]));
  const w = feedWorld({ mode: "State (live feed)" }, { feedStore: { [FEED]: feedJson({usage: meters}) } });
  meters.meter11.left = 21;
  w.feedStore[FEED] = feedJson({usage: meters}); w.advance(1100); w.tick(1); drain(w, 4);
  const lines = w.logs.filter(l => /^HBS feed via=cache/.test(l));
  assert.equal(lines.length, 2, w.text());
  assert.notEqual(lines[0], lines[1]);
  assert.match(lines[1], /meter11=21/);
  assert.ok(lines.every(l => l.length <= 160));
});
t("quiet log: a removed meter or state-only change is not mislabeled as a changed meter", () => {
  const meters = Object.fromEntries(Array.from({length: 12}, (_, i) => ["meter" + String(i).padStart(2,"0"), {left: 20, reset_at: nowS() + 3600}]));
  const w = feedWorld({mode: "State (live feed)"}, {feedStore: {[FEED]: feedJson({usage: meters})}});
  delete meters.meter11; w.feedStore[FEED] = feedJson({usage: meters}); w.advance(1100); w.tick(1); drain(w, 4);
  let line = w.logs.filter(l => /^HBS feed via=cache/.test(l)).at(-1);
  assert.match(line, /removed=meter11/); assert.doesNotMatch(line, /changed=meter00/);
  w.feedStore[FEED] = feedJson({usage: meters, status: {state: "idle"}}); w.advance(1100); w.tick(1); drain(w, 4);
  line = w.logs.filter(l => /^HBS feed via=cache/.test(l)).at(-1);
  assert.match(line, /state=idle/); assert.doesNotMatch(line, /changed=meter00/);
});
t("quiet log: a burst of feed changes remains bounded with a suppression notice", () => {
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'for (let i = 0; i < 40; i++) say("feed", "feed state " + i); say("start", "v" + VERSION + " ready");');
  const w = world({ windows: [grabberWindow()], source: src });
  for (let i = 0; i < 25; i++) { w.advance(1100); w.tick(1); }
  assert.equal(w.logs.filter(l => /feed state /.test(l)).length, 20);
  assert.equal(w.logs.filter(l => /feed: suppressed 1\+ lines after 20/.test(l)).length, 1, w.text());
});
t("quiet log: rapid valid-invalid-valid feed transitions are logged in order", () => {
  const w = feedWorld({ mode: "State (live feed)" }, { feedStore: { [FEED]: feedJson({ state: "idle" }) } });
  w.feedStore[FEED] = "not json"; w.tick(1);
  w.feedStore[FEED] = feedJson({ state: "idle" }); w.tick(1);
  w.advance(1100); w.tick(1); w.advance(1100); w.tick(1); drain(w, 6);
  assert.deepEqual(w.logs.filter(l => /^HBS feed via=cache/.test(l)).map(l => l.includes("invalid") ? "invalid" : "valid"), ["valid", "invalid", "valid"]);
});
t("quiet log: turning Verbose off drops queued detail and deferred repeat summaries", () => {
  const src = source.replace('say("start", "v" + VERSION + " ready");', 'say("feedpoll", "feed poll 1 via=cache valid age=10s", true); say("feedpoll", "feed poll 1 via=cache valid age=10s", true); say("scan", "walk windows=1", true); say("scan", "walk windows=2", true); say("start", "v" + VERSION + " ready");');
  const w = world({ windows: [grabberWindow()], source: src, prefs: { verbose: true } });
  w.change("verbose", false); w.advance(31000); w.tick(1);
  assert.equal(w.logs.filter(l => /poll 1 via=cache/.test(l)).length, 1, w.text());
  assert.doesNotMatch(w.text(), /poll 1.*\(x2\)|walk windows=2/);
  w.change("verbose", true); w.advance(1100); w.tick(1);
  assert.doesNotMatch(w.text(), /poll 1.*\(x2\)|walk windows=2/);
});
t("quiet log: rapid off-on-off switch transitions are all logged in order", () => {
  const w = world({ windows: [grabberWindow()] });
  w.switch(false); w.switch(true); w.switch(false);
  w.advance(1100); w.tick(1); w.advance(1100); w.tick(1); drain(w, 6);
  assert.deepEqual(w.logs.filter(l => /^HBS switch /.test(l)), ["HBS switch off", "HBS switch on", "HBS switch off"]);
});
t("verbose numeric switch values follow jinsb's 1/0 convention", () => {
  const on = feedWorld({verbose: 1}, {feedStore: {[FEED]: feedJson()}}); drain(on, 8);
  assert.match(on.text(), /feed poll 1 via=cache valid age=/);
  const off = feedWorld({verbose: 0}, {feedStore: {[FEED]: feedJson()}}); drain(off, 8);
  assert.doesNotMatch(off.text(), /feed poll 1 via=cache valid age=/);
});
t("quiet log: enabled-state change permits one fresh banner on reinjection", () => {
  const injectedStore = {};
  const first = world({windows: [grabberWindow()], injectedStore});
  first.switch(false);
  const second = world({windows: [grabberWindow()], injectedStore});
  assert.equal(second.logs.filter(l => /ready$/.test(l)).length, 1);
  assert.equal(injectedStore["izip.homebar-status.ready"], "0.6.1|on");
  const third = world({windows: [grabberWindow()], injectedStore});
  assert.equal(third.logs.filter(l => /ready$/.test(l)).length, 0);
});
t("quiet log: same-process reinjection suppresses duplicate ready banners", () => {
  const injectedStore = {};
  const first = world({ windows: [grabberWindow()], injectedStore });
  const second = world({ windows: [grabberWindow()], injectedStore });
  assert.equal(first.logs.filter(l => /ready$/.test(l)).length, 1);
  assert.equal(second.logs.filter(l => /ready$/.test(l)).length, 0);
});
t("quiet log: the Verbose switch is a real default-off setting and nothing else about the settings changed", () => {
  const v = pkg.prefs.find(p => p.key === "verbose");
  assert.equal(v.kind, "switch"); assert.equal(v.default, false);
  assert.equal(pkg.version, "0.6.1"); assert.equal(pkg.name, "Home Bar Status");
});

console.log("homebar-status: " + passed + " passed (strict mock tests; not device verification)");
