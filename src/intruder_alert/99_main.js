// 99_main.js — entry point. Owner: CORE lane. Runs last.
(function main() {
    IA.version = (typeof IA_VERSION === "string") ? IA_VERSION : IA.version;
    var cfg = IA.config.load();
    IA.util.say("v" + IA.version + " starting");
    if (!cfg.masterEnabled) { IA.util.say("disabled in settings; nothing armed."); return; }

    var problems = IA.config.validate(cfg);
    if (problems.length) {
        for (var i = 0; i < problems.length; i++) IA.util.say("config: " + problems[i]);
        IA.util.say("not armed. Fix the settings above and Apply again.");
        return;
    }
    var httpOn = false;
    for (var h = 0; h < IA.channels.list.length; h++) {
        var hc = IA.channels.list[h], hcc = cfg.channels[hc.id];
        if (hc.group === "http" && hcc && hcc.enabled) httpOn = true;
    }
    if (httpOn && !IA.http.available()) {
        IA.util.say("WARNING: a network channel is filled in but this Cyanide build cannot run network completion handlers. It will log a failure instead of sending. Local channels and reactions still work.");
    }
    var ok = IA.detector.init({ stateSel: cfg.detectorStateSel, countSel: cfg.detectorCountSel });
    if (!ok) { IA.util.say("not armed: detector could not read the failed-attempt counter on this device."); return; }
    if (cfg.testOnApply) IA.engine.testFire();
    IA.engine.start();
})();
