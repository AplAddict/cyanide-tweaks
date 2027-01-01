// 60_config.js — defaults, param ingestion, validation. Owner: CONFIG lane.

IA.config.defaults = function () {
    return {
        masterEnabled: true,
        pollMs: 1000,
        cooldownSeconds: 30,
        resetAlert: true,
        blockedAlert: true,
        location: { enabled: false },
        channels: {},
        effects: {},
        messageTemplate: "{deviceName}: {failedAttemptCount} wrong passcode attempt(s) at {time}"
    };
};

// Pull injected globals (from // @param lines) into IA.config via IA.paramMap.
IA.config.load = function () {
    var cfg = IA.config.defaults();
    for (var i = 0; i < IA.paramMap.length; i++) {
        var p = IA.paramMap[i];
        var raw = IA.util.globalVar(p.v);
        if (raw === undefined || raw === null || raw === "") continue;
        var val = raw;
        if (p.kind === "switch") val = (raw === true || raw === "true" || raw === 1 || raw === "1");
        else if (p.kind === "number" || p.kind === "slider") { val = Number(raw); if (!isFinite(val)) continue; }
        IA.util.deepSet(cfg, p.path, val);
    }
    IA.config.current = cfg;
    return cfg;
};

// Returns an array of human-readable problems. Empty = ok to arm.
IA.config.validate = function (cfg) {
    var problems = [];
    if (cfg.pollMs < 250 || cfg.pollMs > 60000) problems.push("poll interval must be 250-60000 ms");
    if (cfg.cooldownSeconds < 0 || cfg.cooldownSeconds > 3600) problems.push("cooldown must be 0-3600 s");
    var anyChannel = false;
    for (var i = 0; i < IA.channels.list.length; i++) {
        var ch = IA.channels.list[i];
        var cc = (cfg.channels && cfg.channels[ch.id]) || {};
        if (!cc.enabled) continue;
        anyChannel = true;
        var extra = (typeof ch.validate === "function") ? ch.validate(cc) : [];
        for (var j = 0; j < extra.length; j++) problems.push(ch.label + ": " + extra[j]);
    }
    if (!anyChannel) problems.push("no notification channel is enabled");
    return problems;
};

IA.config.summary = function (cfg) {
    var on = [], effectsOn = [];
    for (var i = 0; i < IA.channels.list.length; i++) {
        var cc = cfg.channels[IA.channels.list[i].id];
        if (cc && cc.enabled) on.push(IA.channels.list[i].id);
    }
    for (var j = 0; j < IA.effects.list.length; j++) {
        var ec = cfg.effects[IA.effects.list[j].id];
        if (ec && ec.enabled) effectsOn.push(IA.effects.list[j].id);
    }
    return "channels on: " + (on.join(", ") || "none") + "; effects on: " + (effectsOn.join(", ") || "none") + "; poll " + cfg.pollMs + "ms; cooldown " + cfg.cooldownSeconds + "s";
};
