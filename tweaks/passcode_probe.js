// passcode_probe.js  v0.3.0
// Read-only. iOS 27.0.1 has SBFMobileKeyBagState.failedAttemptCount, so this
// looks for the object that hands out that state, reads the count, and watches
// it. It also lists every method on SBFMobileKeyBag and the lock-out controller.
// Getters only; nothing is changed.
// @param: switch | watch | Watch for changes | true
// @param: number | pollMs | Poll interval (ms) | 1000

(function () {
    "use strict";

    var charBudget = 60000;   // about 76 microseconds per remote call; the run is cut off at 15 s

    function say(msg) {
        try { if (typeof log === "function") log("[PasscodeProbe] " + String(msg)); } catch (_) {}
    }
    function isPtr(v) {
        if (v === null || v === undefined) return false;
        if (typeof v === "number") return v !== 0;
        if (typeof v === "string") return v !== "" && v !== "0" && v !== "0x0";
        return true;
    }
    function num(v) {
        if (typeof v === "string") return parseInt(v, 16) || 0;
        return Number(v) || 0;
    }
    function cls(name) { try { return r_class(name); } catch (_) { return 0; } }
    function responds(o, s) { if (!isPtr(o)) return false; try { return !!r_responds(o, s); } catch (_) { return false; } }
    function msg(o, s, a, b) { try { return r_msg2(o, s, a || 0, b || 0, 0, 0); } catch (_) { return 0; } }
    function msgMain(o, s, a) { try { return r_msg2_main(o, s, a || 0, 0, 0, 0); } catch (_) { return 0; } }

    function readNS(str, cap) {
        if (!isPtr(str)) return "";
        var n = num(msg(str, "length"));
        if (n > cap) n = cap;
        if (n > charBudget) n = charBudget;
        var out = "";
        for (var i = 0; i < n; i++) {
            out += String.fromCharCode(num(msg(str, "characterAtIndex:", i)));
        }
        charBudget -= n;
        return out;
    }

    // Every line of a remote NSString, read in full (capped).
    function dumpAll(label, remoteStr, maxLines) {
        if (!isPtr(remoteStr)) { say(label + ": no text returned"); return; }
        var lines = msg(remoteStr, "componentsSeparatedByString:", r_nsstr("\n"));
        var count = num(msg(lines, "count"));
        say(label + ": " + count + " lines");
        var shown = Math.min(count, maxLines);
        for (var i = 0; i < shown; i++) {
            if (charBudget <= 0) { say("(read budget used up)"); return; }
            var line = readNS(msg(lines, "objectAtIndex:", i), 170).replace(/\(0x[0-9a-f]+\);?\s*$/, "").replace(/^\s+/, "");
            if (line.length > 0) say(label + " | " + line);
        }
    }

    function describe(label, obj, maxLines) {
        if (!isPtr(obj)) { say(label + ": not available"); return; }
        if (responds(obj, "_shortMethodDescription")) {
            dumpAll(label + " methods", msgMain(obj, "_shortMethodDescription"), maxLines);
        }
    }

    function ivar(obj, name) {
        if (!isPtr(obj) || !responds(obj, "valueForKey:")) return 0;
        return msgMain(obj, "valueForKey:", r_nsstr(name));
    }

    function shared(name) {
        var c = cls(name);
        if (!isPtr(c)) { say(name + ": class not found"); return 0; }
        if (!responds(c, "sharedInstance")) { say(name + ": no +sharedInstance"); return 0; }
        var inst = msgMain(c, "sharedInstance");
        say(name + ": instance " + (isPtr(inst) ? "ok" : "nil"));
        return inst;
    }

    var kb  = shared("SBFMobileKeyBag");
    var mgr = shared("SBLockScreenManager");
    var userAuth = ivar(mgr, "_userAuthController");
    var lockOut  = ivar(mgr, "_lockOutController");
    say("userAuthController via KVC: " + (isPtr(userAuth) ? "ok" : "nil"));
    say("lockOutController via KVC: " + (isPtr(lockOut) ? "ok" : "nil"));

    // Whole method lists for the two small classes most likely to hand out the state.
    describe("SBFMobileKeyBag", kb, 80);
    describe("SBFDeviceLockOutController", lockOut, 80);

    // Try state-returning getters until one hands back an object with failedAttemptCount.
    var HOLDERS = [
        { name: "SBFMobileKeyBag", obj: kb },
        { name: "SBFDeviceLockOutController", obj: lockOut },
        { name: "SBFUserAuthenticationController", obj: userAuth },
        { name: "SBUIBiometricResource", obj: shared("SBUIBiometricResource") }
    ];
    var SELS = ["state", "keybagState", "keyBagState", "currentState", "extendedState", "lockState",
                "currentKeybagState", "lockOutState", "lockoutState", "currentLockOutState", "status"];

    var found = null;
    for (var h = 0; h < HOLDERS.length && !found; h++) {
        var holder = HOLDERS[h];
        if (!isPtr(holder.obj)) continue;
        for (var s = 0; s < SELS.length; s++) {
            if (!responds(holder.obj, SELS[s])) continue;
            var st = msgMain(holder.obj, SELS[s]);
            var hasCount = responds(st, "failedAttemptCount");
            say(holder.name + "." + SELS[s] + " -> " + (isPtr(st) ? "object" : "nil") +
                (hasCount ? ", has failedAttemptCount" : ", no failedAttemptCount"));
            if (hasCount) { found = { obj: holder.obj, sel: SELS[s], holder: holder.name }; break; }
        }
    }

    if (isPtr(kb) && responds(kb, "maxUnlockAttempts")) {
        say("SBFMobileKeyBag.maxUnlockAttempts = " + num(msgMain(kb, "maxUnlockAttempts")));
    }

    if (!found) {
        say("no getter returned an object with failedAttemptCount. Send this log back; the method lists above show what to try.");
        say("done. budget left: " + charBudget);
        return;
    }

    function readState() {
        var st = msgMain(found.obj, found.sel);
        if (!isPtr(st)) return null;
        return {
            count: num(msgMain(st, "failedAttemptCount")),
            blocked: responds(st, "permanentlyBlocked") ? (num(msgMain(st, "permanentlyBlocked")) & 0xff) : -1
        };
    }

    var first = readState();
    say("FOUND " + found.holder + "." + found.sel + " -> failedAttemptCount = " +
        (first ? first.count : "unreadable") + ", permanentlyBlocked = " + (first ? first.blocked : "?"));
    say("done. budget left: " + charBudget);

    if (first && typeof watch !== "undefined" && watch) {
        var ms = (typeof pollMs === "number" && pollMs >= 250) ? pollMs : 1000;
        var last = first.count;
        say("watching every " + ms + " ms. Lock the phone and enter a wrong passcode to test.");
        setInterval(function () {
            var now = readState();
            if (!now) return;
            if (now.count !== last) {
                say("CHANGE failedAttemptCount: " + last + " -> " + now.count + " (permanentlyBlocked=" + now.blocked + ")");
                last = now.count;
            }
        }, ms);
    }
})();
