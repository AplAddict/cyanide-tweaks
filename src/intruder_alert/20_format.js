// 20_format.js — JSON / querystring / template rendering. Owner: FORMAT lane.
// No remote calls. Pure functions over plain objects.

IA.format.escapeJson = function (s) {
    var out = "";
    s = String(s === undefined || s === null ? "" : s);
    for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c === 34) out += '\\"';
        else if (c === 92) out += "\\\\";
        else if (c === 10) out += "\\n";
        else if (c === 13) out += "\\r";
        else if (c === 9) out += "\\t";
        else if (c < 32) out += "\\u00" + (c < 16 ? "0" : "") + c.toString(16);
        else out += s.charAt(i);
    }
    return out;
};
IA.format.quote = function (s) { return '"' + IA.format.escapeJson(s) + '"'; };

// JSON.stringify-compatible for plain objects/arrays/strings/numbers/bools/null.
IA.format.toJSON = function (v) {
    if (v === null || v === undefined) return "null";
    var t = typeof v;
    if (t === "string") return IA.format.quote(v);
    if (t === "number") return isFinite(v) ? String(v) : "null";
    if (t === "boolean") return v ? "true" : "false";
    if (Object.prototype.toString.call(v) === "[object Array]") {
        var parts = [];
        for (var i = 0; i < v.length; i++) parts.push(IA.format.toJSON(v[i]));
        return "[" + parts.join(",") + "]";
    }
    if (t === "object") {
        var keys = [], k;
        for (k in v) if (Object.prototype.hasOwnProperty.call(v, k)) keys.push(k);
        var fields = [];
        for (var j = 0; j < keys.length; j++) {
            if (v[keys[j]] === undefined) continue;
            fields.push(IA.format.quote(keys[j]) + ":" + IA.format.toJSON(v[keys[j]]));
        }
        return "{" + fields.join(",") + "}";
    }
    return IA.format.quote(String(v));
};

// RFC 3986 percent-encoding for query strings.
IA.format.encodeURIComponent = function (s) {
    var safe = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~";
    s = String(s === undefined || s === null ? "" : s);
    var out = "";
    for (var i = 0; i < s.length; i++) {
        var ch = s.charAt(i);
        if (safe.indexOf(ch) !== -1) out += ch;
        else {
            var c = s.charCodeAt(i);
            if (c < 128) out += "%" + ("0" + c.toString(16).toUpperCase()).slice(-2);
            else out += encodeURIComponent(ch); // multibyte fallback (engine supports it)
        }
    }
    return out;
};
IA.format.query = function (obj) {
    var parts = [], k;
    for (k in obj) if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined && obj[k] !== null) {
        parts.push(IA.format.encodeURIComponent(k) + "=" + IA.format.encodeURIComponent(obj[k]));
    }
    return parts.join("&");
};

// {key} / {key.sub} template. Missing keys become "".
IA.format.render = function (tpl, ctx) {
    return String(tpl || "").replace(/\{([a-zA-Z0-9_.]+)\}/g, function (_, path) {
        var v = IA.util.deepGet(ctx, path, "");
        return (v === null || v === undefined) ? "" : String(v);
    });
};
