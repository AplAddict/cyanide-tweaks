// 91_channels_email.js — email via an HTTPS relay (web form / API), not raw SMTP.
// Owner: CHANNELS lane. Raw SMTP needs a socket API this runtime does not have,
// so mail goes through a provider that accepts HTTPS (e.g. a form endpoint or
// mailbox API). Validated as config; delivery shares the HTTP capability gate.

IA.channels.register({
    id: "email", label: "Email (HTTPS relay)", group: "http",
    validate: function (cfg) {
        var p = [];
        if (!cfg.relayUrl) p.push("relay URL is empty");
        else if (!/^https:\/\/[^ ]+$/.test(cfg.relayUrl)) p.push("relay URL must be https://");
        if (cfg.to && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cfg.to)) p.push("'to' is not an email address");
        if (!cfg.to) p.push("'to' is empty");
        return p;
    },
    send: function (ev, cfg) {
        var payload = {
            to: cfg.to, from: cfg.from || "", subject: cfg.subject || "Intruder Alert",
            text: IA.format.render(IA.config.current.messageTemplate, ev), event: ev
        };
        var headers = { "Content-Type": "application/json" };
        if (cfg.token) headers["Authorization"] = "Bearer " + cfg.token;
        return IA.http.send({ method: "POST", url: cfg.relayUrl, headers: headers, body: IA.format.toJSON(payload), timeoutSeconds: 20 }, "email");
    }
});
