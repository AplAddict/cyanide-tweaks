// 75_detector.js — the proven iOS 27 failed-passcode detector. Owner: DETECTOR lane.
//
// Verified on iPhone18,2 / iOS 27.0.1 (24A446) with Cyanide 2.0.12:
//   [[SBFMobileKeyBag sharedInstance] state] returns SBFMobileKeyBagState
//   which responds to failedAttemptCount, backOffTime, permanentlyBlocked.
//   maxUnlockAttempts lives on SBFMobileKeyBag itself (read as 10).
//   The count rose 0->1->2 on wrong passcodes and fell to 0 on the right one,
//   including while Cyanide was backgrounded.
//
// Selector names are overridable (selState / selCount) because other builds may
// differ; defaults match the verified device.

IA.detector = {
    holder: null, stateSel: "state", countSel: "failedAttemptCount", max: 0,
    label: "SBFMobileKeyBag.state.failedAttemptCount"
};

IA.detector.init = function (opts) {
    opts = opts || {};
    IA.detector.stateSel = opts.stateSel || "state";
    IA.detector.countSel = opts.countSel || "failedAttemptCount";
    var kb = IA.util.msgMain(IA.util.cls("SBFMobileKeyBag"), "sharedInstance");
    if (!IA.util.isPtr(kb)) { IA.util.say("detector: SBFMobileKeyBag unavailable"); return false; }
    if (!IA.util.responds(kb, IA.detector.stateSel)) { IA.util.say("detector: keybag has no -" + IA.detector.stateSel); return false; }
    var st = IA.util.msgMain(kb, IA.detector.stateSel);
    if (!IA.util.responds(st, IA.detector.countSel)) { IA.util.say("detector: state has no -" + IA.detector.countSel); return false; }
    IA.detector.holder = kb;
    if (IA.util.responds(kb, "maxUnlockAttempts")) IA.detector.max = IA.util.num(IA.util.msgMain(kb, "maxUnlockAttempts"));
    IA.util.say("detector ready: " + IA.detector.label + " (max " + IA.detector.max + ")");
    return true;
};

// Returns {count, blocked, max} or null when unreadable this tick.
IA.detector.read = function () {
    if (!IA.util.isPtr(IA.detector.holder)) return null;
    var st = IA.util.msgMain(IA.detector.holder, IA.detector.stateSel);
    if (!IA.util.responds(st, IA.detector.countSel)) return null;
    var blocked = false;
    if (IA.util.responds(st, "permanentlyBlocked")) blocked = (IA.util.num(IA.util.msgMain(st, "permanentlyBlocked")) & 0xff) !== 0;
    return { count: IA.util.num(IA.util.msgMain(st, IA.detector.countSel)), blocked: blocked, max: IA.detector.max };
};

IA.engine.setDetector({ read: function () { return IA.detector.read(); }, label: IA.detector.label });
