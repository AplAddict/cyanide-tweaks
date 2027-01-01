// 10_core.js — shared namespace, helpers, registries. Owner: CORE lane.
// ES5 style only (var/function). Never throw out of a public function.
var IA = {
    version: "1.0.0-dev",
    name: "IZIP Intruder Alert",
    util: {}, format: {}, info: {}, http: {}, crypto: {},
    config: {}, state: { startedAt: 0, events: 0, lastCount: 0 },
    paramMap: []           // {v: "globalVarName", path: "channels.discord.enabled", kind: "switch|text|number|slider|color"}
};

IA.util.say = function (msg) {
    try { if (typeof log === "function") { log("[IntruderAlert] " + String(msg)); return; } } catch (_) {}
};
IA.util.isPtr = function (v) {
    if (v === null || v === undefined) return false;
    if (typeof v === "number") return v !== 0;
    if (typeof v === "string") return v !== "" && v !== "0" && v !== "0x0";
    return true;
};
IA.util.num = function (v) {
    if (typeof v === "string") return parseInt(v, 16) || 0;
    return Number(v) || 0;
};
IA.util.cls = function (name) { try { return r_class(name); } catch (_) { return 0; } };
IA.util.sel = function (s) { try { return typeof r_sel === "function" ? r_sel(s) : s; } catch (_) { return s; } };
IA.util.responds = function (o, s) {
    if (!IA.util.isPtr(o)) return false;
    try { return !!r_responds(o, s); } catch (_) { return false; }
};
// background-thread message; returns raw value (pointer string / number) or 0
IA.util.msg = function (o, s, a, b, c, d) {
    if (!IA.util.isPtr(o)) return 0;
    try { return r_msg2(o, s, a || 0, b || 0, c || 0, d || 0); } catch (_) { return 0; }
};
// Call a class method, e.g. IA.util.clsMsg("SBIconController", "sharedInstance").
// Records the attempt even when the class is absent, unlike msg() which bails on a 0 receiver.
IA.util.clsMsg = function (name, s, a, b) {
    var c = IA.util.cls(name);
    if (!IA.util.isPtr(c)) return 0;
    return IA.util.msg(c, s, a, b);
};
// main-thread message (UIKit/CoreAnimation/anything that touches views MUST use this)
IA.util.msgMain = function (o, s, a, b, c, d) {
    if (!IA.util.isPtr(o)) return 0;
    try { return r_msg2_main(o, s, a || 0, b || 0, c || 0, d || 0); } catch (_) { return 0; }
};
// JS string -> remote NSString pointer
IA.util.ns = function (str) { try { return r_nsstr(String(str)); } catch (_) { return 0; } };
// remote NSString pointer -> JS string (slow: 2 remote calls per char; cap small)
IA.util.str = function (p, cap) {
    if (!IA.util.isPtr(p)) return "";
    var n = IA.util.num(IA.util.msg(p, "length"));
    cap = cap || 200;
    if (n > cap) n = cap;
    var out = "";
    for (var i = 0; i < n; i++) out += String.fromCharCode(IA.util.num(IA.util.msg(p, "characterAtIndex:", i)));
    return out;
};
// Call a getter only if the object responds; else return fallback.
IA.util.safeCall = function (fn, fallback) { try { return fn(); } catch (e) { IA.util.say("error: " + (e && e.message)); return fallback; } };
// Redact secrets for logs: keep scheme+host only.
IA.util.host = function (url) {
    var m = /^[a-z]+:\/\/([^\/?#]+)/i.exec(String(url || ""));
    return m ? m[1] : "(invalid url)";
};
IA.util.nowISO = function () { try { return new Date().toISOString(); } catch (_) { return ""; } };
IA.util.deepGet = function (obj, path, dflt) {
    var parts = String(path).split("."), cur = obj;
    for (var i = 0; i < parts.length; i++) {
        if (cur === null || cur === undefined || typeof cur !== "object") return dflt;
        cur = cur[parts[i]];
    }
    return cur === undefined ? dflt : cur;
};
IA.util.deepSet = function (obj, path, val) {
    var parts = String(path).split("."), cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
        if (typeof cur[parts[i]] !== "object" || cur[parts[i]] === null) cur[parts[i]] = {};
        cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = val;
};
IA.util.globalVar = function (name) {
    try { var g = (typeof globalThis !== "undefined") ? globalThis : this; return g[name]; } catch (_) { return undefined; }
};

// ---- registries -----------------------------------------------------------
function makeRegistry(kind) {
    var list = [];
    return {
        kind: kind,
        list: list,
        register: function (def) {
            if (!def || !def.id || typeof def.id !== "string") { IA.util.say(kind + ": registration without id ignored"); return false; }
            for (var i = 0; i < list.length; i++) if (list[i].id === def.id) { IA.util.say(kind + ": duplicate id " + def.id); return false; }
            list.push(def);
            return true;
        },
        get: function (id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; },
        ids: function () { var r = []; for (var i = 0; i < list.length; i++) r.push(list[i].id); return r; }
    };
}
// Channel def:  { id, label, group, experimental?, configSchema:{field:{type,label,secret?,default?}},
//                 validate(cfg) -> [problem strings], send(ev, cfg, ctx) -> {ok:bool, detail:string} }
IA.channels = makeRegistry("channel");
// Effect def:   { id, label, experimental?, maxSeconds, configSchema, run(ev, cfg, ctx) -> {ok, detail}, stop() }
IA.effects = makeRegistry("effect");
// Register a param->config mapping (so settings UI values flow into IA.config).
IA.registerParam = function (varName, path, kind, isInt, getter) { IA.paramMap.push({ v: varName, path: path, kind: kind || "text", int: !!isInt, get: getter }); };
