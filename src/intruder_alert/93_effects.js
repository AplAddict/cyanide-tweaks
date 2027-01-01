// 93_effects.js — on-device reactions. Owner: EFFECTS lane.
//
// Cyanide's JS runtime only offers r_msg2 / r_msg2_main with four integer-register
// arguments. A CGRect, CGFloat or any other by-value struct/double cannot be passed,
// so anything that needs a view frame (an overlay, a flash, a moving icon) cannot be
// built from JS. 0.1.x-0.2.x shipped such effects; they "returned ok" while drawing
// nothing. The reactions below use only object pointers, integers and BOOLs.
// A reaction reports ok only when every step it can observe succeeded; whether the
// phone actually buzzed or lit up is still something only the person holding it can tell.

function probe(target, selectors) {
    var missing = [];
    for (var i = 0; i < selectors.length; i++) if (!IA.util.responds(target, selectors[i])) missing.push(selectors[i]);
    return missing;
}

IA.effects.register({
    id: "haptic", label: "Haptic buzz", maxSeconds: 10,
    run: function (ev, cfg) {
        var cls = IA.util.cls("UINotificationFeedbackGenerator");
        if (!IA.util.isPtr(cls)) return { ok: false, detail: "UINotificationFeedbackGenerator missing" };
        var gen = IA.util.msgMain(IA.util.msgMain(cls, "alloc"), "init");
        if (!IA.util.isPtr(gen)) return { ok: false, detail: "generator alloc/init returned nothing" };
        var missing = probe(gen, ["prepare", "notificationOccurred:"]);
        if (missing.length) return { ok: false, detail: "generator lacks " + missing.join(", ") };
        IA.util.msgMain(gen, "prepare");
        var pulses = Math.max(1, Math.min(cfg.pulses || 3, 10));
        for (var i = 0; i < pulses; i++) {
            (function (n) {
                setTimeout(function () { IA.util.msgMain(gen, "notificationOccurred:", 2); }, n * 400);
            })(i);
        }
        return { ok: true, detail: pulses + " error pulses queued" };
    },
    stop: function () {}
});

// No JS torch action until both changing it and turning it off can be
// verified. The 0.3.0 implementation could leave the torch on if a delayed
// configuration lock failed or the script was reapplied during callbacks.
IA.effects.register({
    id: "torch", label: "Flashlight blink", maxSeconds: 0,
    run: function () { return { ok: false, detail: "JS torch disabled: off/cleanup cannot be guaranteed" }; },
    stop: function () {}
});

var alarmState = { player: 0, timer: null };
var ALARM_FALLBACKS = [
    "/System/Library/Audio/UISounds/alarm.caf",
    "/System/Library/Audio/UISounds/low_power.caf",
    "/System/Library/Audio/UISounds/sms-received1.caf"
];

function alarmStop() {
    if (alarmState.player) { IA.util.msgMain(alarmState.player, "stop"); IA.util.msgMain(alarmState.player, "release"); }
    alarmState.player = 0;
}

IA.effects.register({
    id: "alarm", label: "Loud alarm", maxSeconds: 60,
    run: function (ev, cfg) {
        if (alarmState.player) return { ok: false, detail: "alarm already playing" };
        var fm = IA.util.clsMsg("NSFileManager", "defaultManager");
        if (!IA.util.isPtr(fm)) return { ok: false, detail: "NSFileManager missing" };
        var paths = (cfg.file ? [cfg.file] : []).concat(ALARM_FALLBACKS), path = "";
        for (var i = 0; i < paths.length; i++) {
            if (IA.util.num(IA.util.msg(fm, "fileExistsAtPath:", IA.util.ns(paths[i])))) { path = paths[i]; break; }
        }
        if (!path) return { ok: false, detail: "no sound file found (tried " + paths.length + "); set Alarm file path" };
        var url = IA.util.clsMsg("NSURL", "fileURLWithPath:", IA.util.ns(path));
        if (!IA.util.isPtr(url)) return { ok: false, detail: "could not build a file URL" };
        var pcls = IA.util.cls("AVAudioPlayer");
        if (!IA.util.isPtr(pcls)) return { ok: false, detail: "AVAudioPlayer missing" };
        var player = IA.util.msgMain(IA.util.msgMain(pcls, "alloc"), "initWithContentsOfURL:error:", url, 0);
        if (!IA.util.isPtr(player)) return { ok: false, detail: "AVAudioPlayer could not open " + path };
        var missing = probe(player, ["prepareToPlay", "setNumberOfLoops:", "play", "stop"]);
        if (missing.length) return { ok: false, detail: "player lacks " + missing.join(", ") };
        // Do not alter SpringBoard's global audio session or device volume.
        // AVAudioPlayer may be silent under the silent switch; phone proof required.
        var audioNote = "system audio session/volume unchanged";
        IA.util.msgMain(player, "setNumberOfLoops:", 1000);
        IA.util.msgMain(player, "prepareToPlay");
        if (!IA.util.num(IA.util.msgMain(player, "play"))) { IA.util.msgMain(player, "release"); return { ok: false, detail: "play returned NO for " + path }; }
        alarmState.player = player;
        var secs = Math.max(1, Math.min(cfg.seconds || 10, 60));
        setTimeout(alarmStop, secs * 1000);
        return { ok: true, detail: "playing " + path + " for " + secs + "s; " + audioNote };
    },
    stop: function () { alarmStop(); }
});
