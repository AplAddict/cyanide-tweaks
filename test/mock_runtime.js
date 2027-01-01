// Mock of the Cyanide JS runtime for off-device tests. Records every remote
// call so tests can assert exactly what a tweak would do to SpringBoard.
"use strict";
const calls = [];
const heap = new Map();
let next = 0x1000;
function put(obj) { const p = "0x" + (next += 0x10).toString(16); heap.set(p, obj); return p; }
function get(p) { return heap.get(p); }

global.__classes = global.__classes || {};
const classes = global.__classes;
function defineClass(name, spec) { classes[name] = spec; spec.__ptr = spec.__ptr || put({ cls: name }); return spec.__ptr; }

global.calls = calls;
global.__heap = { put, get, defineClass, classes };

global.r_class = (n) => classes[n] ? classes[n].__ptr : 0;
global.r_sel = (s) => s;
global.r_nsstr = (s) => put({ str: String(s), responds: ["dataUsingEncoding:"], handlers: { "dataUsingEncoding:": () => put({ kind: "Data" }) } });
global.r_responds = (o, s) => { const h = get(o); return !!(h && h.responds && h.responds.indexOf(s) !== -1); };
function dispatch(o, s, args) {
    const h = get(o);
    calls.push({ sel: s, receiver: o, cls: h && (h.cls || h.kind), args: args.map(a => (get(a) && get(a).str !== undefined) ? get(a).str : a) });
    if (h && h.handlers && h.handlers[s]) return h.handlers[s](...args);
    return 0;
}
global.r_msg2 = (o, s, a, b, c, d) => dispatch(o, s, [a, b, c, d]);
global.r_msg2_main = global.r_msg2;
global.log = (m) => calls.push({ log: String(m) });
global.setInterval = (fn, ms) => { const t = { fn, ms }; calls.push({ timer: t }); return t; };
global.clearInterval = () => calls.push({ cleared: true });
global.setTimeout = (fn, ms) => { calls.push({ timeout: ms, fn }); return { fn }; };

// NSString / NSArray behaviour for objects we create.
function nsStringBehaviour(text) {
    return { responds: ["length", "characterAtIndex:"], handlers: {
        "length": () => "0x" + text.length.toString(16),
        "characterAtIndex:": (i) => "0x" + text.charCodeAt(i).toString(16),
    }};
}
global.__heap.nsStringBehaviour = nsStringBehaviour;

// Build a device where the verified selector chain works.
function makeDevice(opts) {
    opts = opts || {};
    let fails = opts.fails || 0;
    const state = put({ kind: "SBFMobileKeyBagState", responds: ["failedAttemptCount", "permanentlyBlocked", "backOffTime"],
        handlers: { "failedAttemptCount": () => "0x" + fails.toString(16), "permanentlyBlocked": () => opts.blocked ? "0xff" : "0x0" } });
    const kb = put({ kind: "SBFMobileKeyBag", responds: ["state", "extendedState", "maxUnlockAttempts", "sharedInstance"],
        handlers: { "state": () => state, "maxUnlockAttempts": () => "0x" + (opts.max || 10).toString(16) } });
    classes.SBFMobileKeyBag = { __ptr: put({ cls: "SBFMobileKeyBag", responds: ["sharedInstance"], handlers: { "sharedInstance": () => kb } }) };
    const dev = put({ kind: "UIDevice", responds: ["model", "name", "systemName", "systemVersion"], handlers: {
        "model": () => put({ str: "iPhone", ...nsStringBehaviour("iPhone") }),
        "name": () => put({ str: "Test Phone", ...nsStringBehaviour("Test Phone") }),
        "systemName": () => put({ str: "iOS", ...nsStringBehaviour("iOS") }),
        "systemVersion": () => put({ str: "27.0.1", ...nsStringBehaviour("27.0.1") }),
    }});
    classes.UIDevice = { __ptr: put({ cls: "UIDevice", responds: ["currentDevice"], handlers: { "currentDevice": () => dev } }) };
    classes.NSBundle = { __ptr: put({ cls: "NSBundle", responds: ["mainBundle"], handlers: { "mainBundle": () => 0 } }) };
    return { setFails: (n) => { fails = n; }, kb };
}
global.__heap.makeDevice = makeDevice;
module.exports = { calls, makeDevice };
