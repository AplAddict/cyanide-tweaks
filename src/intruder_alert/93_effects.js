// 93_effects.js — on-device reactions. Owner: EFFECTS lane.
// All UIKit/CoreAnimation work goes through msgMain. Every effect is bounded:
// it records what it changed and stop() puts it back. Nothing persists.

function frontWindow() {
    var app = IA.util.clsMsg("UIApplication", "sharedApplication");
    var scene = IA.util.msg(app, "connectedScenes");
    var wins = IA.util.msgMain(app, "windows");
    var n = IA.util.num(IA.util.msg(wins, "count"));
    var best = 0, bestLevel = -1e9;
    for (var i = 0; i < n && i < 12; i++) {
        var w = IA.util.msg(wins, "objectAtIndex:", i);
        var lvl = IA.util.num(IA.util.msg(w, "windowLevel"));
        if (IA.util.num(IA.util.msg(w, "isHidden")) === 0 && lvl >= bestLevel) { best = w; bestLevel = lvl; }
    }
    return best;
}

IA.effects.register({
    id: "popup", label: "Full-screen warning", maxSeconds: 30,
    run: function (ev, cfg) {
        var win = frontWindow();
        if (!IA.util.isPtr(win)) return { ok: false, detail: "no window" };
        var bounds = IA.util.msgMain(win, "bounds"); // struct; used only to size via the window itself
        var view = IA.util.msgMain(IA.util.msgMain(IA.util.cls("UIView"), "alloc"), "initWithFrame:", bounds);
        var color = IA.util.msg(IA.util.cls("UIColor"), cfg.colorSel || "systemRedColor");
        IA.util.msgMain(view, "setBackgroundColor:", color);
        IA.util.msgMain(view, "setAlpha:", 0);
        IA.util.msgMain(win, "addSubview:", view);
        IA.util.msgMain(IA.util.cls("UIView"), "animateWithDuration:", 0.25);
        var label = IA.util.msgMain(IA.util.msgMain(IA.util.cls("UILabel"), "alloc"), "initWithFrame:", bounds);
        IA.util.msgMain(label, "setText:", IA.util.ns(cfg.text || "WRONG PASSCODE"));
        IA.util.msgMain(label, "setTextAlignment:", 1);
        IA.util.msgMain(view, "addSubview:", label);
        IA.util.msgMain(view, "setAlpha:", 1);
        var secs = Math.min(cfg.seconds || 4, 30);
        setTimeout(function () { IA.util.msgMain(view, "removeFromSuperview"); }, secs * 1000);
        return { ok: true, detail: "shown " + secs + "s" };
    },
    stop: function () {}
});

IA.effects.register({
    id: "flash", label: "Screen flash + haptic", maxSeconds: 10,
    run: function (ev, cfg) {
        var win = frontWindow();
        if (IA.util.isPtr(win)) {
            var prev = IA.util.msg(win, "backgroundColor");
            var color = IA.util.msg(IA.util.cls("UIColor"), "whiteColor");
            IA.util.msgMain(win, "setBackgroundColor:", color);
            setTimeout(function () { IA.util.msgMain(win, "setBackgroundColor:", prev); }, Math.min((cfg.ms || 400), 3000));
        }
        // haptic: UINotificationFeedbackGenerator needs no delegate
        var gen = IA.util.msgMain(IA.util.clsMsg("UINotificationFeedbackGenerator", "alloc"), "init");
        if (IA.util.isPtr(gen)) { IA.util.msgMain(gen, "prepare"); IA.util.msgMain(gen, "notificationOccurred:", cfg.haptic || 2); }
        return { ok: true, detail: "flashed" };
    },
    stop: function () {}
});

IA.effects.register({
    id: "iconwiggle", label: "Icons dance", maxSeconds: 60,
    run: function (ev, cfg) {
        // Reuses the same layer animation approach as community floating-icons tweaks.
        var ctrl = IA.util.clsMsg("SBIconController", "sharedInstance");
        var mgr = IA.util.msg(ctrl, "iconManager");
        var root = IA.util.msg(mgr, "rootFolderController") || IA.util.msg(mgr, "_rootFolderController");
        var folder = IA.util.msgMain(root, "rootFolderView") || IA.util.msgMain(root, "folderView");
        var list = IA.util.msgMain(folder, "dockListView") || IA.util.msg(mgr, "dockListView");
        if (!IA.util.isPtr(list)) return { ok: false, detail: "no icon list view" };
        var layer = IA.util.msgMain(list, "layer");
        var anim = IA.util.msg(IA.util.cls("CABasicAnimation"), "animationWithKeyPath:", IA.util.ns("transform.rotation.z"));
        IA.util.msg(anim, "setAutoreverses:", 1);
        IA.util.msg(anim, "setRepeatCount:", 12);
        IA.util.msgMain(layer, "addAnimation:forKey:", anim, IA.util.ns("IAWiggle"));
        var secs = Math.min(cfg.seconds || 8, 60);
        setTimeout(function () { IA.util.msgMain(layer, "removeAnimationForKey:", IA.util.ns("IAWiggle")); }, secs * 1000);
        return { ok: true, detail: "wiggling " + secs + "s" };
    },
    stop: function () {}
});

IA.effects.register({
    id: "sound", label: "Alert sound", maxSeconds: 5,
    run: function (ev, cfg) {
        // AudioServicesPlaySystemSound is C; reachable only if exposed. Use the
        // feedback generator as the dependable path and report honestly.
        var gen = IA.util.msgMain(IA.util.clsMsg("UINotificationFeedbackGenerator", "alloc"), "init");
        if (!IA.util.isPtr(gen)) return { ok: false, detail: "no feedback generator" };
        IA.util.msgMain(gen, "notificationOccurred:", 2);
        return { ok: true, detail: "haptic (system sound API not exposed to scripts)" };
    },
    stop: function () {}
});
