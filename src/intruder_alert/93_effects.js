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

// Flashlight. Every mode change is read back from the device (torchMode), the blink is
// driven by one generation counter so an older run can never relight after a newer run or
// stop(), and the last step is repeated three times to make "off" stick.
var torchState = { dev: 0, gen: 0 };
function torchSet(dev, mode) {
    if (!IA.util.num(IA.util.msgMain(dev, "lockForConfiguration:", 0))) return false;
    IA.util.msgMain(dev, "setTorchMode:", mode);
    var now = IA.util.num(IA.util.msgMain(dev, "torchMode"));
    IA.util.msgMain(dev, "unlockForConfiguration");
    return now === mode;
}
function torchOff() {
    torchState.gen++;
    if (!torchState.dev) return true;
    for (var i = 0; i < 3; i++) if (torchSet(torchState.dev, 0)) return true;
    IA.util.say("torch: could not confirm the light is off");
    return false;
}

IA.effects.register({
    id: "torch", label: "Flashlight blink", maxSeconds: 10,
    run: function (ev, cfg) {
        var cls = IA.util.cls("AVCaptureDevice");
        if (!IA.util.isPtr(cls)) return { ok: false, detail: "AVCaptureDevice missing" };
        var dev = IA.util.msgMain(cls, "defaultDeviceWithMediaType:", IA.util.ns("vide"));
        if (!IA.util.isPtr(dev)) return { ok: false, detail: "no camera device" };
        var missing = probe(dev, ["hasTorch", "lockForConfiguration:", "setTorchMode:", "unlockForConfiguration", "torchMode"]);
        if (missing.length) return { ok: false, detail: "camera device lacks " + missing.join(", ") };
        if (!IA.util.num(IA.util.msgMain(dev, "hasTorch"))) return { ok: false, detail: "device reports no torch" };
        var secs = Math.max(1, Math.min(cfg.seconds || 3, 10));
        torchState.dev = dev;
        var gen = ++torchState.gen;
        if (!torchSet(dev, 1)) { torchOff(); return { ok: false, detail: "could not turn the torch on (read-back mismatch)" }; }
        var steps = secs * 2;
        for (var i = 1; i <= steps; i++) {
            (function (n) {
                setTimeout(function () {
                    if (torchState.gen !== gen) return;               // superseded or stopped
                    var last = n >= steps;
                    var want = (!last && n % 2 === 0) ? 1 : 0;
                    if (!torchSet(dev, want) && want === 0) torchSet(dev, 0);
                    if (last) { setTimeout(function () { if (torchState.gen === gen) torchOff(); }, 700); }
                }, n * 500);
            })(i);
        }
        return { ok: true, detail: "torch confirmed on (read back), blinking for " + secs + "s" };
    },
    stop: function () { torchOff(); }
});

var alarmState = { player: 0, timer: null, sess: 0, prevCat: 0 };
var ALARM_FALLBACKS = [
    "/System/Library/Audio/UISounds/alarm.caf",
    "/System/Library/Audio/UISounds/low_power.caf",
    "/System/Library/Audio/UISounds/sms-received1.caf"
];

function alarmStop() {
    if (alarmState.player) { IA.util.msgMain(alarmState.player, "stop"); IA.util.msgMain(alarmState.player, "release"); }
    alarmState.player = 0;
    if (alarmState.sess) {
        IA.util.msgMain(alarmState.sess, "setActive:error:", 0, 0);
        if (IA.util.isPtr(alarmState.prevCat)) { IA.util.msgMain(alarmState.sess, "setCategory:error:", alarmState.prevCat, 0); IA.util.msgMain(alarmState.prevCat, "release"); }
        alarmState.sess = 0; alarmState.prevCat = 0;
    }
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
        // Silent switch: the ringer switch mutes every category except Playback. With "Override
        // silent" on, switch SpringBoard's shared session to Playback and put the old category
        // back when the alarm ends. Device volume is never changed (r_msg2 cannot pass a float).
        var audioNote = "silent switch respected";
        alarmState.sess = 0; alarmState.prevCat = 0;
        if (cfg.override) {
            var scls = IA.util.cls("AVAudioSession");
            var sess = IA.util.isPtr(scls) ? IA.util.msgMain(scls, "sharedInstance") : 0;
            if (!IA.util.isPtr(scls)) audioNote = "silent override unavailable (AVAudioSession class missing)";
            else if (!IA.util.isPtr(sess)) audioNote = "silent override unavailable (sharedInstance returned nothing)";
            else if (!IA.util.responds(sess, "setCategory:error:") || !IA.util.responds(sess, "category")) audioNote = "silent override unavailable (session lacks setCategory:error: or category)";
            else {
                var prev = IA.util.msgMain(sess, "category");
                if (IA.util.isPtr(prev)) IA.util.msgMain(prev, "retain");
                IA.util.msgMain(sess, "setCategory:error:", IA.util.ns("AVAudioSessionCategoryPlayback"), 0);
                IA.util.msgMain(sess, "setActive:error:", 1, 0);
                var nowCat = IA.util.str(IA.util.msgMain(sess, "category"), 40);
                if (nowCat === "AVAudioSessionCategoryPlayback") { alarmState.sess = sess; alarmState.prevCat = prev; audioNote = "silent switch overridden (playback session)"; }
                else audioNote = "silent override FAILED (category is " + (nowCat || "unknown") + ")";
            }
        }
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
