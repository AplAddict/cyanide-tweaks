// 94_channels_push.js — more HTTPS notification channels. Owner: CHANNELS lane.
// All share the HTTP capability gate in 40_http.js. Each validates its own URL
// shape so a typo fails at Apply time instead of silently dropping an alert.

IA.channels.register({
    id: "pushover", label: "Pushover", group: "http", activeWhen: ["userKey", "apiToken"],
    validate: function (cfg) {
        var p = [];
        if (!cfg.userKey || !/^[A-Za-z0-9]{30}$/.test(cfg.userKey)) p.push("user key must be 30 letters/digits");
        if (!cfg.apiToken || !/^[A-Za-z0-9]{30}$/.test(cfg.apiToken)) p.push("API token must be 30 letters/digits");
        return p;
    },
    send: function (ev, cfg) {
        var body = IA.format.query({ token: cfg.apiToken, user: cfg.userKey, title: "Intruder Alert",
            message: IA.format.render(IA.config.current.messageTemplate, ev), priority: cfg.priority || 0 });
        return IA.http.send({ method: "POST", url: "https://api.pushover.net/1/messages.json",
            headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body, timeoutSeconds: 15 }, "pushover");
    }
});

IA.channels.register({
    id: "telegram", label: "Telegram bot", group: "http", activeWhen: ["token", "chatId"],
    validate: function (cfg) {
        var p = [];
        if (!cfg.token || !/^[0-9]{6,12}:[A-Za-z0-9_-]{30,}$/.test(cfg.token)) p.push("bot token looks wrong");
        if (!cfg.chatId || !/^-?[0-9]{1,20}$/.test(String(cfg.chatId))) p.push("chat id must be a number");
        return p;
    },
    send: function (ev, cfg) {
        var body = IA.format.toJSON({ chat_id: cfg.chatId, text: IA.format.render(IA.config.current.messageTemplate, ev) });
        return IA.http.send({ method: "POST", url: "https://api.telegram.org/bot" + cfg.token + "/sendMessage",
            headers: { "Content-Type": "application/json" }, body: body, timeoutSeconds: 15 }, "telegram");
    }
});

IA.channels.register({
    id: "slack", label: "Slack webhook", group: "http", activeWhen: ["url"],
    validate: function (cfg) {
        var p = [];
        if (!cfg.url) p.push("URL is empty");
        else if (!/^https:\/\/hooks\.slack\.com\/services\//.test(cfg.url)) p.push("URL must start https://hooks.slack.com/services/");
        return p;
    },
    send: function (ev, cfg) {
        var body = IA.format.toJSON({ text: IA.format.render(IA.config.current.messageTemplate, ev) });
        return IA.http.send({ method: "POST", url: cfg.url, headers: { "Content-Type": "application/json" }, body: body, timeoutSeconds: 15 }, "slack");
    }
});

// Gotify: self-hosted, so the server is user-supplied and the token goes in the URL path.
IA.channels.register({
    id: "gotify", label: "Gotify", group: "http", activeWhen: ["server", "token"],
    validate: function (cfg) {
        var p = [];
        if (!cfg.server || !/^https:\/\/[^ ]+$/.test(cfg.server)) p.push("server must be https://");
        if (!cfg.token || !/^[A-Za-z0-9._-]{6,128}$/.test(cfg.token)) p.push("app token looks wrong");
        return p;
    },
    send: function (ev, cfg) {
        var server = cfg.server.replace(/\/+$/, "");
        var body = IA.format.toJSON({ title: "Intruder Alert", message: IA.format.render(IA.config.current.messageTemplate, ev), priority: cfg.priority || 8 });
        return IA.http.send({ method: "POST", url: server + "/message?token=" + cfg.token,
            headers: { "Content-Type": "application/json" }, body: body, timeoutSeconds: 15 }, "gotify");
    }
});
