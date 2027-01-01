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
