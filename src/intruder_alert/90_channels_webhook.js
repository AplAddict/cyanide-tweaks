// 90_channels_webhook.js — generic webhook + Discord + ntfy. Owner: CHANNELS lane.

function webhookProblems(cfg) {
    var p = [];
    if (!cfg.url) p.push("URL is empty");
    else if (!/^https:\/\/[^ ]+$/.test(cfg.url)) p.push("URL must be https:// with no spaces");
    if (cfg.format && ["json", "form", "text"].indexOf(cfg.format) === -1) p.push("format must be json, form or text");
    if (cfg.header && !/^[A-Za-z0-9-]+:\s*\S.*$/.test(cfg.header)) p.push("header must look like Name: value");
    return p;
}

IA.channels.register({
    id: "webhook", label: "Generic webhook", group: "http", activeWhen: ["url"],
    validate: webhookProblems,
    send: function (ev, cfg) {
        var fmt = cfg.format || "json";
        var body, ctype;
        if (fmt === "form") { body = IA.format.query(ev); ctype = "application/x-www-form-urlencoded"; }
        else if (fmt === "text") { body = IA.format.render(cfg.template || IA.config.current.messageTemplate, ev); ctype = "text/plain"; }
        else { body = IA.format.toJSON(ev); ctype = "application/json"; }
        var headers = { "Content-Type": ctype, "User-Agent": "IZIP-IntruderAlert/" + IA.version };
        if (cfg.header) {
            var hi = cfg.header.indexOf(":");
            headers[cfg.header.slice(0, hi).replace(/\s+/g, "")] = cfg.header.slice(hi + 1).replace(/^\s+/, "");
        }
        return IA.http.send({ method: cfg.method || "POST", url: cfg.url, headers: headers, body: body, timeoutSeconds: 15 }, "webhook");
    }
});

IA.channels.register({
    id: "discord", label: "Discord webhook", group: "http", activeWhen: ["url"],
    validate: function (cfg) {
        var p = webhookProblems(cfg);
        if (cfg.url && cfg.url.indexOf("discord.com/api/webhooks/") === -1 && cfg.url.indexOf("discordapp.com/api/webhooks/") === -1)
            p.push("URL does not look like a Discord webhook");
        return p;
    },
    send: function (ev, cfg) {
        var content = IA.format.render(cfg.template || IA.config.current.messageTemplate, ev);
        var body = IA.format.toJSON({ content: content, username: "Intruder Alert" });
        return IA.http.send({ method: "POST", url: cfg.url + (cfg.url.indexOf("?") === -1 ? "?wait=true" : ""), headers: { "Content-Type": "application/json" }, body: body, expect: /^\{"(id|type|content)"/ }, "discord");
    }
});

IA.channels.register({
    id: "ntfy", label: "ntfy", group: "http", activeWhen: ["topic"],
    validate: function (cfg) {
        var p = [];
        if (!cfg.topic) p.push("topic is empty");
        else if (!/^[A-Za-z0-9_-]{1,64}$/.test(cfg.topic)) p.push("topic must be letters, digits, _ or -");
        if (cfg.server && !/^https:\/\/[^ ]+$/.test(cfg.server)) p.push("server must be https://");
        return p;
    },
    send: function (ev, cfg) {
        var server = (cfg.server || "https://ntfy.sh").replace(/\/+$/, "");
        var headers = { "Title": "Intruder Alert", "Priority": "4" };
        if (cfg.token) headers["Authorization"] = "Bearer " + cfg.token;
        return IA.http.send({ method: "POST", url: server + "/" + cfg.topic, headers: headers,
            body: IA.format.render(IA.config.current.messageTemplate, ev), timeoutSeconds: 15 }, "ntfy");
    }
});
