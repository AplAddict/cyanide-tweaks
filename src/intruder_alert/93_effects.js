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

var torchState = { dev: 0, on: false };
function torchSet(dev, mode) {
    var locked = IA.util.num(IA.util.msgMain(dev, "lockForConfiguration:", 0));
    if (!locked) return false;
    IA.util.msgMain(dev, "setTorchMode:", mode);
    IA.util.msgMain(dev, "unlockForConfiguration");
    torchState.on = mode === 1;
    return true;
}

IA.effects.register({
    id: "torch", label: "Flashlight blink", maxSeconds: 10,
    run: function (ev, cfg) {
        var cls = IA.util.cls("AVCaptureDevice");
        if (!IA.util.isPtr(cls)) return { ok: false, detail: "AVCaptureDevice missing" };
        var dev = IA.util.msgMain(cls, "defaultDeviceWithMediaType:", IA.util.ns("vide"));
        if (!IA.util.isPtr(dev)) return { ok: false, detail: "no camera device" };
        var missing = probe(dev, ["hasTorch", "lockForConfiguration:", "setTorchMode:", "unlockForConfiguration"]);
        if (missing.length) return { ok: false, detail: "camera device lacks " + missing.join(", ") };
        if (!IA.util.num(IA.util.msgMain(dev, "hasTorch"))) return { ok: false, detail: "device reports no torch" };
        var secs = Math.max(1, Math.min(cfg.seconds || 3, 10));
        if (!torchSet(dev, 1)) return { ok: false, detail: "could not lock the camera device for configuration" };
        torchState.dev = dev;
        var steps = secs * 2;
        for (var i = 1; i <= steps; i++) {
            (function (n) {
                setTimeout(function () { torchSet(dev, (n % 2 === 0 && n < steps) ? 1 : 0); }, n * 500);
            })(i);
        }
        // last step (n == steps) always writes 0, so the torch is never left on.
        return { ok: true, detail: "torch on, blinking for " + secs + "s" };
    },
    stop: function () { if (torchState.dev && torchState.on) torchSet(torchState.dev, 0); }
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
        // Playback category plays through the silent switch. Failure here is reported, not fatal.
        var sessionNote = "session not set";
        var sess = IA.util.clsMsg("AVAudioSession", "sharedInstance");
        if (IA.util.isPtr(sess) && IA.util.responds(sess, "setCategory:error:")) {
            IA.util.msgMain(sess, "setCategory:error:", IA.util.ns("AVAudioSessionCategoryPlayback"), 0);
            IA.util.msgMain(sess, "setActive:error:", 1, 0);
            sessionNote = "playback session";
        }
        // r_msg2 cannot pass a float, so setVolume: is out of reach; step the hardware volume instead.
        var volNote = "volume unchanged";
        if (cfg.maxVolume) {
            var vc = IA.util.clsMsg("SBVolumeControl", "sharedInstance");
            if (IA.util.isPtr(vc) && IA.util.responds(vc, "increaseVolume")) {
                for (var v = 0; v < 16; v++) IA.util.msgMain(vc, "increaseVolume");
                volNote = "volume stepped up 16x";
            } else volNote = "volume unchanged (no SBVolumeControl.increaseVolume)";
        }
        IA.util.msgMain(player, "setNumberOfLoops:", 1000);
        IA.util.msgMain(player, "prepareToPlay");
        if (!IA.util.num(IA.util.msgMain(player, "play"))) { IA.util.msgMain(player, "release"); return { ok: false, detail: "play returned NO for " + path }; }
        alarmState.player = player;
        var secs = Math.max(1, Math.min(cfg.seconds || 10, 60));
        setTimeout(alarmStop, secs * 1000);
        return { ok: true, detail: "playing " + path + " for " + secs + "s; " + sessionNote + "; " + volNote };
    },
    stop: function () { alarmStop(); }
});
