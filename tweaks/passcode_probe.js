// passcode_probe.js
// Read-only probe for a failed-passcode counter on iOS 27 SpringBoard.
// It calls getters only. It logs which classes and selectors exist and what
// integer they return, then optionally watches the first counter that responds.
// @param: switch | watch | Watch for changes | true
// @param: number | pollMs | Poll interval (ms) | 1000

(function () {
    "use strict";

    function say(msg) {
        try { if (typeof log === "function") log("[PasscodeProbe] " + String(msg)); } catch (_) {}
    }

    function isPtr(v) {
        if (v === null || v === undefined) return false;
        if (typeof v === "number") return v !== 0;
        if (typeof v === "string") return v !== "" && v !== "0" && v !== "0x0";
        return true;
    }

    function cls(name) { try { return r_class(name); } catch (_) { return 0; } }
    function responds(obj, sel) {
        if (!isPtr(obj)) return false;
        try { return !!r_responds(obj, sel); } catch (_) { return false; }
    }
    function call(obj, sel) {
        try { return r_msg2_main(obj, sel, 0, 0, 0, 0); } catch (_) { return 0; }
    }

    // Getter-style selectors only. Nothing here has side effects.
    var COUNTER_SELS = [
        "failedAttempts", "failedAttemptCount", "failedPasscodeAttempts",
        "numberOfFailedAttempts", "failedUnlockAttempts", "unlockAttemptCount",
        "failedLockAttempts", "passcodeAttemptCount", "remainingAttempts"
    ];
    var STATE_SELS = [
        "isBlocked", "isPasscodeLockedOrBlocked", "isPasscodeLocked", "isLocked",
        "deviceLockState", "lockState", "blockedState", "biometricLockoutState",
        "isBiometricLockedOut", "isAuthenticated", "isUILocked"
    ];

    var targets = [];

    function addShared(className, selNames) {
        var c = cls(className);
        if (!isPtr(c)) { say(className + ": class not found"); return; }
        say(className + ": class found");
        for (var i = 0; i < selNames.length; i++) {
            if (responds(c, selNames[i])) {
                var inst = call(c, selNames[i]);
                if (isPtr(inst)) {
                    say(className + ": instance via +" + selNames[i]);
                    targets.push({ name: className, obj: inst });
                    return;
                }
            }
        }
        say(className + ": no shared instance selector responded");
    }

    addShared("SBDeviceLockController", ["sharedInstance"]);
    addShared("SBFMobileKeyBag", ["sharedInstance", "sharedInstanceForMainDisplay"]);
    addShared("SBUIBiometricResource", ["sharedInstance"]);
    addShared("SBLockScreenManager", ["sharedInstance"]);

    // SBFUserAuthenticationController has no +sharedInstance on iOS 27; reach it
    // through the lock screen manager instead.
    for (var t = 0; t < targets.length; t++) {
        if (targets[t].name === "SBLockScreenManager") {
            var mgr = targets[t].obj;
            if (responds(mgr, "userAuthController")) {
                var ua = call(mgr, "userAuthController");
                if (isPtr(ua)) {
                    say("SBFUserAuthenticationController: instance via manager.userAuthController");
                    targets.push({ name: "SBFUserAuthenticationController", obj: ua });
                }
            }
            break;
        }
    }

    var watchers = [];
    for (var k = 0; k < targets.length; k++) {
        var tg = targets[k];
        var all = COUNTER_SELS.concat(STATE_SELS);
        for (var s = 0; s < all.length; s++) {
            if (!responds(tg.obj, all[s])) continue;
            var val = call(tg.obj, all[s]);
            say(tg.name + "." + all[s] + " = " + String(val));
            if (COUNTER_SELS.indexOf(all[s]) >= 0) {
                watchers.push({ name: tg.name, obj: tg.obj, sel: all[s], last: String(val) });
            }
        }
    }

    if (watchers.length === 0) {
        say("no counter selector responded. Send this log back; the next step needs a different source.");
        return;
    }

    say("counter candidates: " + watchers.map(function (w) { return w.name + "." + w.sel; }).join(", "));

    if (typeof watch !== "undefined" && watch) {
        var ms = (typeof pollMs === "number" && pollMs >= 250) ? pollMs : 1000;
        say("watching every " + ms + " ms. Enter a wrong passcode on the lock screen to test.");
        setInterval(function () {
            for (var i = 0; i < watchers.length; i++) {
                var w = watchers[i];
                var now = String(call(w.obj, w.sel));
                if (now !== w.last) {
                    say("CHANGE " + w.name + "." + w.sel + ": " + w.last + " -> " + now);
                    w.last = now;
                }
            }
        }, ms);
    }
})();
