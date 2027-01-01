// 70_engine.js — detection, dedupe, cooldown, dispatch. Owner: ENGINE lane.
//
// Detector contract: an object with read() -> {count:number, blocked:bool, max:number}|null
// and a label string. The default detector is registered by 75_detector.js.

IA.engine = { detector: null, timer: null, lastCount: null, lastFireAt: 0, armed: false };

IA.engine.setDetector = function (d) { IA.engine.detector = d; };

IA.engine.dispatch = function (ev) {
    var cfg = IA.config.current;
    var fired = [];
    var anyChannel = false;
    for (var k = 0; k < IA.channels.list.length; k++) { var cc0 = cfg.channels[IA.channels.list[k].id]; if (cc0 && cc0.enabled) anyChannel = true; }
    if (!anyChannel && IA.channels.get("log")) { try { IA.channels.get("log").send(ev, {}); } catch (_) {} }
    for (var i = 0; i < IA.channels.list.length; i++) {
        var ch = IA.channels.list[i];
        var cc = cfg.channels[ch.id];
        if (!cc || !cc.enabled) continue;
        if (ch.id !== "log" && ev.trigger === "failed-attempt" && ev.failedAttemptCount < cfg.alertAfter) continue;
        var res;
        try { res = ch.send(ev, cc, { config: cfg }); }
        catch (e) { res = { ok: false, detail: String(e && e.message || e) }; }
        fired.push(ch.id + ":" + (res && res.ok ? "ok" : "FAIL"));
        if (!res || !res.ok) IA.util.say("channel " + ch.id + " failed: " + (res && res.detail));
    }
    for (var j = 0; j < IA.effects.list.length; j++) {
        var ef = IA.effects.list[j];
        var ec = cfg.effects[ef.id];
        if (!ec || !ec.enabled) continue;
        // Reactions answer a wrong attempt, never a correct unlock (counter-reset).
        if (ev.trigger === "counter-reset") { IA.util.say("effect " + ef.id + " skipped: counter reset is not an attack"); continue; }
        var need = ef.id === "alarm" ? cfg.alarmAfter : cfg.reactAfter;
        if (ev.trigger !== "test" && ev.trigger !== "device-blocked" && ev.failedAttemptCount < need) {
            IA.util.say("effect " + ef.id + " waits for attempt " + need + " (now " + ev.failedAttemptCount + ")");
            continue;
        }
        try {
            var effectResult = ef.run(ev, ec, { config: cfg });
            if (!effectResult || !effectResult.ok) IA.util.say("effect " + ef.id + " failed: " + (effectResult && effectResult.detail || "no result"));
            else IA.util.say("effect " + ef.id + " returned ok: " + (effectResult.detail || "no detail") + " (visibility not verified)");
        }
        catch (e2) { IA.util.say("effect " + ef.id + " threw: " + (e2 && e2.message)); }
    }
    IA.state.events++;
    IA.util.say("event #" + IA.state.events + " (" + ev.trigger + ", count " + ev.failedAttemptCount + ") -> " + fired.join(", "));
};

IA.engine.tick = function () {
    if (!IA.engine.armed || !IA.engine.detector) return;
    var reading;
    try { reading = IA.engine.detector.read(); } catch (e) { IA.util.say("detector error: " + (e && e.message)); return; }
    if (!reading) return;
    var prev = IA.engine.lastCount;
    IA.engine.lastCount = reading.count;
    if (prev === null) return;                       // first sample establishes baseline, never alerts
    if (reading.count === prev) return;
    var c = IA.config.current;
    var kind = null;
    if (reading.count > prev) kind = "failed-attempt";
    else if (reading.count === 0 && c.resetAlert && prev >= c.alertAfter) kind = "counter-reset";
    if (reading.blocked && c.blockedAlert) kind = "device-blocked";
    if (!kind) return;
    // Escalation: the attempt that reaches a reaction or alarm threshold always gets through the cooldown.
    var crossing = kind === "failed-attempt" && (reading.count === c.reactAfter || reading.count === c.alarmAfter);
    var anyReaction = false;
    for (var q = 0; q < IA.effects.list.length; q++) { var qe = c.effects[IA.effects.list[q].id]; if (qe && qe.enabled) anyReaction = true; }
    if (kind === "failed-attempt" && reading.count < c.alertAfter && !(anyReaction && crossing)) {
        IA.util.say("attempt " + reading.count + " is below the alert threshold (" + c.alertAfter + ")");
        return;
    }
    var now = Date.now();
    if (kind === "failed-attempt" && (now - IA.engine.lastFireAt) < c.cooldownSeconds * 1000 && !(anyReaction && crossing)) {
        IA.util.say("suppressed by cooldown (" + reading.count + " attempts)");
        return;
    }
    IA.engine.lastFireAt = now;
    IA.engine.dispatch(IA.info.event({ kind: kind, count: reading.count, prev: prev, max: reading.max, blocked: reading.blocked }));
};

IA.engine.start = function () {
    var cfg = IA.config.current;
    if (IA.engine.timer) { clearInterval(IA.engine.timer); IA.engine.timer = null; }
    IA.engine.armed = true;
    IA.state.startedAt = Date.now();
    IA.engine.timer = setInterval(function () { IA.engine.tick(); }, cfg.pollMs);
    IA.util.say("armed. " + IA.config.summary(cfg));
};

IA.engine.stop = function () {
    IA.engine.armed = false;
    for (var s = 0; s < IA.effects.list.length; s++) { try { if (IA.effects.list[s].stop) IA.effects.list[s].stop(); } catch (_) {} }
    if (IA.engine.timer) { clearInterval(IA.engine.timer); IA.engine.timer = null; }
    IA.util.say("stopped.");
};

// Manual fire, for the "Send test alert" switch. Bypasses cooldown.
IA.engine.testFire = function () {
    IA.engine.dispatch(IA.info.event({ kind: "test", count: IA.engine.lastCount || 0, prev: 0, max: 0, blocked: false }));
};
