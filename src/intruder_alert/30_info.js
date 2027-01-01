// 30_info.js — device info + location. Owner: INFO lane.
// Every getter is guarded by respondsToSelector. Reads only; never writes a setting.

// One remote NSString -> JS string using UTF8String + a JS-side read is not
// available (no pointer dereference in the runtime), so fall back to
// characterAtIndex: only for short strings and cache within a run.
IA.info._cache = {};
IA.info.cachedStr = function (obj, sel, cap) {
    var key = sel;
    if (IA.info._cache[key] !== undefined) return IA.info._cache[key];
    var v = IA.util.str(IA.util.msg(obj, sel), cap);
    IA.info._cache[key] = v;
    return v;
};
IA.info.device = function () {
    var out = { model: "", name: "", systemName: "", systemVersion: "", bundleVersion: "" };
    var dev = IA.util.msg(IA.util.cls("UIDevice"), "currentDevice");
    if (IA.util.isPtr(dev)) {
        out.model = IA.info.cachedStr(dev, "model", 40);
        out.name = IA.info.cachedStr(dev, "name", 60);
        out.systemName = IA.info.cachedStr(dev, "systemName", 20);
        out.systemVersion = IA.info.cachedStr(dev, "systemVersion", 20);
    }
    var info = IA.util.msg(IA.util.cls("NSBundle"), "mainBundle");
    if (IA.util.isPtr(info)) {
        var dict = IA.util.msg(info, "infoDictionary");
        if (IA.util.isPtr(dict)) out.bundleVersion = IA.util.str(IA.util.msg(dict, "objectForKey:", IA.util.ns("CFBundleVersion")), 20);
    }
    return out;
};

// One-shot location read. Returns {ok, lat, lon, accuracy, source, detail}.
// CLLocationManager is created on the main thread; reading a cached location is
// the only path that needs no delegate callback, so that is what we do.
IA.info.location = function () {
    var none = { ok: false, lat: null, lon: null, accuracy: null, source: "none", detail: "" };
    var mgr = IA.util.msgMain(IA.util.cls("CLLocationManager"), "alloc");
    if (!IA.util.isPtr(mgr)) return { ok: false, lat: null, lon: null, accuracy: null, source: "none", detail: "CLLocationManager unavailable" };
    mgr = IA.util.msgMain(mgr, "init");
    var status = IA.util.num(IA.util.msg(IA.util.cls("CLLocationManager"), "authorizationStatus"));
    // 3 = authorizedAlways, 4 = authorizedWhenInUse
    if (status !== 3 && status !== 4) return { ok: false, lat: null, lon: null, accuracy: null, source: "none", detail: "location not authorized (status " + status + ")" };
    var loc = IA.util.msg(mgr, "location");
    if (!IA.util.isPtr(loc)) return { ok: false, lat: null, lon: null, accuracy: null, source: "none", detail: "no cached location" };
    var coord = IA.util.msg(loc, "coordinate"); // returns a struct; Cyanide returns structs as 0 — fallback below
    var lat = IA.util.num(IA.util.msg(loc, "coordinate.latitude"));
    var lon = IA.util.num(IA.util.msg(loc, "coordinate.longitude"));
    if (!lat && !lon) return { ok: false, lat: null, lon: null, accuracy: null, source: "none", detail: "coordinate read not supported by this runtime" };
    return { ok: true, lat: lat, lon: lon, accuracy: IA.util.num(IA.util.msg(loc, "horizontalAccuracy")), source: "cache", detail: "" };
};

// Build the event object every channel receives. `trigger` is {kind, count, prev}.
IA.info.event = function (trigger) {
    var d = IA.info.device();
    var ev = {
        app: IA.name, version: IA.version,
        time: IA.util.nowISO(),
        trigger: trigger.kind, failedAttemptCount: trigger.count, previousCount: trigger.prev,
        maxAttempts: trigger.max, permanentlyBlocked: !!trigger.blocked,
        device: d.model, deviceName: d.name, os: (d.systemName + " " + d.systemVersion).replace(/^\s+/, ""),
        location: null
    };
    if (IA.config.location && IA.config.location.enabled) {
        var loc = IA.info.location();
        ev.location = loc.ok ? { lat: loc.lat, lon: loc.lon, accuracy: loc.accuracy, source: loc.source } : null;
        ev.locationDetail = loc.detail;
    }
    return ev;
};
