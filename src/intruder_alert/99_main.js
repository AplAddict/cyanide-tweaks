// 99_main.js — entry point. Owner: CORE lane. Runs last.
(function main() {
    IA.version = (typeof IA_VERSION === "string") ? IA_VERSION : IA.version;
    var cfg = IA.config.load();
    IA.util.say("v" + IA.version + " starting");
    if (!cfg.masterEnabled) { IA.util.say("disabled in settings; nothing armed."); return; }

    var problems = IA.config.validate(cfg);
    var onlyNoChannel = problems.length === 1 && problems[0] === "no notification channel is enabled";
    var anyEffect = false;
    for (var e = 0; e < IA.effects.list.length; e++) { var ec = cfg.effects[IA.effects.list[e].id]; if (ec && ec.enabled) anyEffect = true; }
    if (onlyNoChannel && anyEffect) problems = [];
    if (problems.length) {
        for (var i = 0; i < problems.length; i++) IA.util.say("config: " + problems[i]);
        IA.util.say("not armed. Fix the settings above and Apply again.");
        return;
    }
    if (cfg.channels && (cfg.channels.webhook && cfg.channels.webhook.enabled || cfg.channels.discord && cfg.channels.discord.enabled ||
        cfg.channels.ntfy && cfg.channels.ntfy.enabled || cfg.channels.email && cfg.channels.email.enabled) && !IA.http.available()) {
        IA.util.say("WARNING: an HTTP channel is enabled but this Cyanide build cannot run network completion handlers. Those channels will log a failure instead of sending. Local channels still work.");
    }
    var ok = IA.detector.init({ stateSel: cfg.detectorStateSel, countSel: cfg.detectorCountSel });
    if (!ok) { IA.util.say("not armed: detector could not read the failed-attempt counter on this device."); return; }
    if (cfg.testOnApply) IA.engine.testFire();
    IA.engine.start();
})();
