// passcode_probe.js  v0.2.0
// Read-only discovery. Dumps only the SpringBoard method and ivar lines whose
// text mentions failed attempts, lockout, back-off or passcode, for the classes
// that might hold a failed-passcode counter on iOS 27. Nothing is changed.
// @param: number | maxLines | Max lines per object | 60

(function () {
    "use strict";

    var charBudget = 14000;   // remote calls are about 0.4 ms each; the run is cut off at 15 s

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
    function msgMain(o, s) { try { return r_msg2_main(o, s, 0, 0, 0, 0); } catch (_) { return 0; } }

    // Read an NSString one character at a time (no remote-memory read exists).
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

    var KEYS = ["fail", "attempt", "lockout", "backoff", "back off", "blocked", "wrong",
                "incorrect", "invalid", "passcode", "unlockwith", "authenticat"];
    var fmt = KEYS.map(function (k) { return "SELF CONTAINS[c] '" + k + "'"; }).join(" OR ");
    var predicate = 0;
    function getPredicate() {
        if (isPtr(predicate)) return predicate;
        var pc = cls("NSPredicate");
        if (!isPtr(pc)) return 0;
        predicate = msg(pc, "predicateWithFormat:", r_nsstr(fmt));
        return predicate;
    }

    // Split a remote NSString into lines, keep only keyword lines, then read those.
    function dumpFiltered(label, remoteStr, maxL) {
        if (!isPtr(remoteStr)) { say(label + ": no text returned"); return; }
        var total = num(msg(remoteStr, "length"));
        var pred = getPredicate();
        if (!isPtr(pred)) { say(label + ": NSPredicate unavailable"); return; }
        var lines = msg(remoteStr, "componentsSeparatedByString:", r_nsstr("\n"));
        var hits = msg(lines, "filteredArrayUsingPredicate:", pred);
        var count = num(msg(hits, "count"));
        say(label + ": " + total + " chars, " + count + " matching lines");
        var shown = Math.min(count, maxL);
        for (var i = 0; i < shown; i++) {
            if (charBudget <= 0) { say("(read budget used up)"); return; }
            var line = readNS(msg(hits, "objectAtIndex:", i), 200);
            say(label + " | " + line.replace(/^\s+/, ""));
        }
        if (count > shown) say(label + ": " + (count - shown) + " more lines not shown");
    }

    function probeObject(label, obj, maxL) {
        if (!isPtr(obj)) return;
        if (responds(obj, "_shortMethodDescription")) {
            dumpFiltered(label + " methods", msgMain(obj, "_shortMethodDescription"), maxL);
        } else if (responds(obj, "_methodDescription")) {
            dumpFiltered(label + " methods", msgMain(obj, "_methodDescription"), maxL);
        } else {
            say(label + ": no method-description helper");
        }
        if (responds(obj, "_ivarDescription")) {
            dumpFiltered(label + " ivars", msgMain(obj, "_ivarDescription"), maxL);
        }
    }

    var maxPer = (typeof maxLines === "number" && maxLines > 0) ? maxLines : 60;

    function shared(name, sels) {
        var c = cls(name);
        if (!isPtr(c)) { say(name + ": class not found"); return { cls: 0, obj: 0 }; }
        for (var i = 0; i < sels.length; i++) {
            if (responds(c, sels[i])) {
                var inst = msgMain(c, sels[i]);
                if (isPtr(inst)) { say(name + ": class found, instance via +" + sels[i]); return { cls: c, obj: inst }; }
            }
        }
        say(name + ": class found, no shared instance");
        return { cls: c, obj: 0 };
    }

    var kb = shared("SBFMobileKeyBag", ["sharedInstance"]);
    var mgr = shared("SBLockScreenManager", ["sharedInstance"]);
    var bio = shared("SBUIBiometricResource", ["sharedInstance"]);

    if (isPtr(kb.obj)) probeObject("SBFMobileKeyBag", kb.obj, maxPer);
    if (isPtr(mgr.obj)) probeObject("SBLockScreenManager", mgr.obj, maxPer);
    if (isPtr(bio.obj)) probeObject("SBUIBiometricResource", bio.obj, maxPer);

    // Classes that may exist under iOS 27. Class-side methods only.
    var OTHERS = ["SBFUserAuthenticationController", "SBFMobileKeyBagState", "SBFPasscodeAttemptTracker",
                  "SBFLockoutController", "SBDeviceLockController", "CSPasscodeViewController",
                  "SBUIPasscodeLockViewBase", "SBFAuthenticationRequest"];
    for (var k = 0; k < OTHERS.length; k++) {
        var c = cls(OTHERS[k]);
        if (!isPtr(c)) { say(OTHERS[k] + ": class not found"); continue; }
        say(OTHERS[k] + ": class found");
        probeObject(OTHERS[k], c, 30);
    }

    say("done. budget left: " + charBudget);
})();
