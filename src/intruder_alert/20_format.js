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

// JSON with every non-ASCII character written as \uXXXX (UTF-16 units), so emoji survive
// the trip through r_nsstr and dataUsingEncoding: whatever the runtime does to wide text.
IA.format.asciiJSON = function (v) {
    var s = IA.format.toJSON(v), out = "";
    for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        out += c > 126 ? "\\u" + ("0000" + c.toString(16)).slice(-4) : s.charAt(i);
    }
    return out;
};

// Discord rejects the whole webhook call (HTTP 400) when any embed limit is exceeded, so every text is
// cut to its limit first. Limits count UTF-16 units here, which never undercounts what Discord counts.
IA.format.DISCORD = { username: 80, title: 256, description: 4096, fieldName: 256, fieldValue: 1024, footer: 2048, fields: 25, total: 6000 };

// Cut s to max units, ending in an ellipsis; never leaves half a surrogate pair.
IA.format.clamp = function (s, max) {
    s = String(s === undefined || s === null ? "" : s);
    if (s.length <= max) return s;
    if (max < 1) return "";
    var end = max - 1, c = s.charCodeAt(end - 1);
    if (c >= 0xD800 && c <= 0xDBFF) end--;
    return s.slice(0, end) + "\u2026";
};

// Discord refuses empty field names and values, and a bad timestamp.
IA.format.fitEmbed = function (card) {
    var L = IA.format.DISCORD, clamp = IA.format.clamp;
    var e = card.embeds[0], total = 0, i;
    card.username = clamp(card.username, L.username);
    e.title = clamp(e.title, L.title);
    e.fields = (e.fields || []).slice(0, L.fields);
    for (i = 0; i < e.fields.length; i++) {
        e.fields[i].name = clamp(e.fields[i].name, L.fieldName) || "-";
        e.fields[i].value = clamp(e.fields[i].value, L.fieldValue) || "-";
        total += e.fields[i].name.length + e.fields[i].value.length;
    }
    e.footer.text = clamp(e.footer.text, L.footer);
    total += e.title.length + e.footer.text.length;
    e.description = clamp(e.description, Math.max(0, Math.min(L.description, L.total - total)));
    if (typeof e.timestamp !== "string" || isNaN(Date.parse(e.timestamp))) delete e.timestamp;
    return card;
};

// Discord embed card for one event. Colors: red wrong attempt, amber lockout, green unlock, blue test.
IA.format.discordCard = function (ev, template) {
    var kinds = {
        "failed-attempt": { title: "\uD83D\uDEA8 Wrong passcode attempt", color: 15021915 },
        "device-blocked": { title: "\u26D4 Device locked out", color: 16098851 },
        "counter-reset": { title: "\u2705 Phone unlocked, counter reset", color: 3066993 },
        "test": { title: "\uD83E\uDDEA Test alert", color: 3447003 }
    };
    var k = kinds[ev.trigger] || { title: "Intruder Alert", color: 9807270 };
    var n = ev.failedAttemptCount, max = ev.maxAttempts;
    var when = Math.floor((Date.parse(ev.time) || Date.now()) / 1000);
    var fields = [
        { name: "Device", value: (ev.deviceName || ev.device || "iPhone") + "\n" + (ev.os || ""), inline: true },
        { name: "Wrong attempts", value: String(n) + (max ? " of " + max : ""), inline: true },
        { name: "When", value: "<t:" + when + ":T>\n<t:" + when + ":R>", inline: true }
    ];
    if (ev.location && ev.location.lat !== undefined && ev.location.lat !== null) {
        var ll = ev.location.lat + "," + ev.location.lon;
        fields.push({ name: "Location", value: "[" + ll + "](https://maps.google.com/?q=" + ll + ")", inline: false });
    }
    return IA.format.fitEmbed({
        username: "Intruder Alert",
        embeds: [{
            title: k.title,
            description: IA.format.render(template, ev),
            color: k.color,
            fields: fields,
            timestamp: ev.time,
            footer: { text: "IZIP Intruder Alert v" + ev.version + " \u00B7 " + ev.trigger }
        }]
    });
};
