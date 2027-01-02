// Mock-runtime tests for the jinsb port. They check logic and the calling conventions of jinsb's resident.js
// (plain JS values for NSString/NSNumber, handles for other objects, struct -> array, the `with` scope of a tweak);
// nothing here proves device behaviour.
const fs = require("fs"), assert = require("assert"), crypto = require("crypto");
const ROOT = __dirname + "/..";
const SRC = fs.readFileSync(ROOT + "/jinsb/source/tweaks/IntruderAlert/tweak.js", "utf8");
let passed = 0;
const DEFAULTS = { enabled: true, verbose: true, template: "{deviceName}: {failedAttemptCount} wrong", alertAfter: 1, resetAlert: true, cooldown: 30, reactAfter: 1, haptic: false, torch: false, torchSeconds: 3, alarm: false, alarmAfter: 3, alarmSeconds: 10, override: true, alarmSound: "System alarm", testAlarm: false, dance: false, danceSeconds: 2, clipboard: false, discord: "", ntfy: "", webhook: "" };
const WEBHOOK = "https://discord.com/api/webhooks/1/abc";

function run(prefs, scenario, extra) {
  extra = extra || {};
  const logs = [], calls = [], timers = [], http = [], errors = [], anims = [], viewQ = [];
  const flags = Object.assign({}, extra.flags);
  const reads = { count: 0, max: 0, blocked: 0 }, torchStat = { locks: 0, unlocks: 0, sets: 0 };
  let count = 0, now = 1798823000000, torch = 0, locked = false, category = "AVAudioSessionCategorySoloAmbient", eventAttempts = 0;
  let scene = { isKindOfClass_: () => true, activationState: () => 0, session: () => ({ role: () => "UIWindowSceneSessionRoleApplication" }) };
  const sw = [], pr = [];
  const P = Object.assign({}, DEFAULTS, prefs);
  if (extra.intBools) for (const k of Object.keys(P)) if (typeof P[k] === "boolean") P[k] = P[k] ? 1 : 0;      // jinsb boxes a default switch as int
  const fakeDate = Date; global.Date = class extends fakeDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
  const obj = (name, m) => new Proxy({}, { get: (t, k) => k === "toString" ? () => name : (...a) => { calls.push(name + "." + String(k)); return m && k in m ? m[k](...a) : obj(name + "." + String(k)); } });
  const kbState = {
    failedAttemptCount: () => { reads.count++; if (flags.nanOnStart && reads.count === 1) return NaN; if (flags.countThrows) throw new Error("no method failedAttemptCount"); if (flags.slow) now += 250; return count; },
    permanentlyBlocked: () => { reads.blocked++; if (flags.blockedThrows) throw new Error("no method permanentlyBlocked"); return !!flags.blocked; }
  };
  const classes = {
    SBFMobileKeyBag: { sharedInstance: () => obj("kb", { state: () => obj("st", kbState), maxUnlockAttempts: () => { reads.max++; if (flags.maxThrows) throw new Error("no method maxUnlockAttempts"); return 10; } }) },
    // names and strings are plain JS strings, exactly as resident.js hands them over
    UIDevice: { currentDevice: () => ({ name: () => "ZiPhone" }) },
    NSURL: { URLWithString_: (s) => { if (flags.urlThrows) throw new Error("bad url " + s); if (flags.urlThrowsPath) throw new Error("invalid component " + s.replace(/^https?:\/\/[^/]+/, "")); return flags.nilUrl ? null : { url: s }; }, fileURLWithPath_: (s) => ({ path: s }) },
    NSMutableURLRequest: { requestWithURL_: (u) => { const r = { headers: {} }; return obj("req", {
      setValue_forHTTPHeaderField_: (v, k) => { assert.strictEqual(typeof v, "string"); r.headers[k] = v; },
      setHTTPBody_: (b) => { if (!b || !b.__nsdata) throw new TypeError("setHTTPBody: needs NSData"); http.push({ url: u.url, body: b.__nsdata.toString("utf8"), headers: r.headers }); } }); } },
    NSData: { alloc: () => ({ initWithBase64EncodedString_options_: (b, o) => { assert.strictEqual(o, 0); return flags.noData || !/^[A-Za-z0-9+/]*={0,2}$/.test(b) || b.length % 4 ? null : { __nsdata: Buffer.from(b, "base64") }; } }) },
    NSURLSession: { sharedSession: () => ({ dataTaskWithRequest_: () => { calls.push("NSURLSession.dataTaskWithRequest_"); if (flags.failFirstTaskLong && calls.filter(s => s === "NSURLSession.dataTaskWithRequest_").length === 1) throw Error("bridge " + "x".repeat(180)); if (flags.failThirdTask && calls.filter(s => s === "NSURLSession.dataTaskWithRequest_").length === 3) return null; return flags.noTask ? null : obj("task", { resume: () => { if (flags.resumeThrows) throw Error("resume failed"); flags.resumed = (flags.resumed || 0) + 1; } }); } }) },
    UIApplication: { sharedApplication: () => ({ openURL_options_completionHandler_: (u, o, c) => { calls.push("open " + u.url); assert.strictEqual(c, null); }, connectedScenes: () => ({ allObjects: () => scene ? [scene] : [] }) }) },
    UIWindowScene: {}, UIScreen: { mainScreen: () => ({ bounds: () => [0, 0, 390, 844] }) },
    UIWindow: { alloc: () => ({ initWithWindowScene_: s => { flags.popupCreated = (flags.popupCreated || 0) + 1; return obj("popupWindow", { windowScene: () => s, setUserInteractionEnabled_: v => { flags.popupInteractive = v; }, setHidden_: v => { if (v && flags.popupHideThrows) throw Error("popup hide failed"); flags.popupVisible = !v; } }); } }) },
    UIViewController: { alloc: () => ({ init: () => ({ view: () => obj("popupPage") }) }) },
    UILabel: { alloc: () => ({ init: () => obj("popupLabel", { setText_: v => { flags.popupText = v; } }) }) },
    UIColor: { clearColor: () => "clear", whiteColor: () => "white", blackColor: () => "black" },
    UIFont: { boldSystemFontOfSize_: n => ({ size: n }) },
    NSFileManager: { defaultManager: () => ({ fileExistsAtPath_: (p) => (extra.availableSounds || ["alarm.caf", "low_power.caf", "sms-received1.caf"]).some(n => p.endsWith(n)) }) },
    AVAudioSession: { sharedInstance: () => ({ category: () => category, setCategory_error_: (c) => { if (flags.categoryRestoreThrows && c === "AVAudioSessionCategorySoloAmbient") throw Error("restore failed"); category = flags.overrideCategoryMismatch && c === "AVAudioSessionCategoryPlayback" ? "AVAudioSessionCategorySoloAmbient" : c; return true; }, setActive_error_: (a) => { assert.strictEqual(typeof a, "boolean"); if (flags.activeThrows) throw new Error("no method setActive"); return true; } }) },
    AVAudioPlayer: { alloc: () => ({ initWithContentsOfURL_error_: (u) => { flags.selectedPath = u.path; if (flags.playerInitThrows) throw Error("init failed"); return flags.playerNil ? null : obj("player", { play: () => !flags.playFalse, stop: () => { if (flags.playerStopThrows) throw Error("stop failed"); }, duration: () => extra.duration === undefined ? 3 : extra.duration, setNumberOfLoops_: n => { flags.loops = n; }, prepareToPlay: () => { if (flags.playerPrepareThrows) throw Error("prepare failed"); } }); } }) },
    AVCaptureDevice: { defaultDeviceWithMediaType_: (t) => { assert.strictEqual(t, "vide"); return obj("torch", {
      hasTorch: () => true, isTorchAvailable: () => !flags.torchUnavailable, isTorchModeSupported_: () => true,
      lockForConfiguration_: () => { torchStat.locks++; if (flags.lockFail) return false; locked = true; return true; },
      unlockForConfiguration: () => { torchStat.unlocks++; locked = false; },
      setTorchMode_: (m) => { if (!locked) throw new Error("NSGenericException: torch needs lockForConfiguration"); if (flags.failBlinkOnce && torchStat.sets === 1 && m === 0) { flags.failBlinkOnce = false; throw Error("blink failed"); } if (flags.setThrows) throw new Error("NSInvalidArgumentException"); torchStat.sets++; torch = m; if (m && flags.setThrowsOnceAfterOn) { flags.setThrowsOnceAfterOn = false; throw Error("read back failed after light on"); } },
      torchMode: () => torch }); } },
    UINotificationFeedbackGenerator: { new: () => obj("haptic", { notificationOccurred_: () => { if (flags.hapticThrows) throw Error("haptic failed"); } }) },
    UIPasteboard: { generalPasteboard: () => obj("pb") },
    CAKeyframeAnimation: { animationWithKeyPath_: (k) => { const a = { k, vals: null, additive: null, setValues_(v) { a.vals = v; }, setDuration_() {}, setRepeatCount_() {}, setAdditive_(v) { a.additive = v; } }; anims.push(a); return a; } }
  };
  const env = {
    cls: (n) => classes[n] || null, pref: (k) => { if ((k === "verbose" && flags.verbosePrefThrows) || (k === "ntfy" && flags.ntfyPrefThrows)) throw Error("preference bridge error"); return P[k] === undefined ? null : P[k]; },
    log: (s) => { if (s.includes("EVENT")) { eventAttempts++; if (flags.logThrowsOnce) { flags.logThrowsOnce = false; throw new Error("boom"); } } logs.push(s); },
    device: { model: "iPhone18,2", system: extra.system || "27.0.1" },
    post: () => calls.push("darwin-post"),
    every: (s, f) => { if (flags.everyThrows && s === 0.3) throw new Error("timer unavailable"); const t = { s, f, live: true }; timers.push(t); return () => { t.live = false; }; },
    after: (s, f) => { if (flags.afterThrows) throw new Error("timer unavailable"); timers.push({ s, f, live: true, once: true }); },
    views: (n) => { viewQ.push(n); return (extra.views || {})[n] || []; },
    onSwitch: (f) => sw.push(f), onPrefs: (f) => pr.push(f)
  };
  // the scope of a tweak in resident.js: its own variables, the jinsb functions, and every name the real global does not have
  const scope = new Proxy(Object.create(null), {
    has: (t, k) => typeof k === "string" && k !== "__code" && k !== "__scope" && (k in t || k in env || !(k in globalThis)),
    get: (t, k) => typeof k !== "string" ? undefined : k in t ? t[k] : env[k], set: (t, k, v) => { t[k] = v; return true; } });
  new Function("__scope", "with (__scope) {" + SRC + "\n__scope.logProbe = say;\n}")(scope);
  const live = () => timers.filter(t => t.live && !t.once);
  const api = { anims, logs, calls, http, P, errors, viewQ, flags, reads, torchStat, timers, sw, pr, live,
    logProbe: s => scope.logProbe(s),
    eventAttempts: () => eventAttempts, setCount: (n) => { count = n; }, setScene: s => { scene = s; },
    tick: () => { live().forEach(t => { try { t.f(); } catch (e) { errors.push(e); } }); }, advance: (ms) => { now += ms; },
    flush: () => { let n = 0; while (n++ < 200) { const t = timers.find(t => t.live && t.once); if (!t) break; t.live = false; t.f(); } },
    torch: () => torch, category: () => category };
  try { scenario(api); } finally { global.Date = fakeDate; }
  return api;
}
function check(name, f) { try { f(); passed++; } catch (e) { console.log("FAIL " + name + "\n  " + e.stack.split("\n").slice(0, 4).join("\n  ")); process.exitCode = 1; } }
const has = (a, s) => a.logs.some(l => l.includes(s));
const wrong = (a, n) => { a.setCount(n === undefined ? 1 : n); a.tick(); };

check("arms and polls once a second", () => run({}, a => { assert.ok(has(a, "armed")); assert.strictEqual(a.live()[0].s, 1); }));
check("no timers when disabled", () => run({ enabled: false }, a => { assert.ok(has(a, "disabled in settings")); assert.strictEqual(a.timers.length, 0); }));
check("wrong attempt fires an event and a reset alerts after a queued channel alert", () => run({ discord: WEBHOOK }, a => { wrong(a); assert.ok(has(a, "EVENT failed-attempt count 1")); a.advance(40000); a.setCount(0); a.tick(); assert.ok(has(a, "EVENT counter-reset")); }));
check("cooldown suppresses but the threshold attempt gets through", () => run({ alarmAfter: 3, alarm: true, cooldown: 600, discord: WEBHOOK }, a => {
  wrong(a, 1); a.advance(1000); wrong(a, 2); assert.ok(has(a, "channels skipped: cooldown"));
  a.advance(1000); wrong(a, 3); assert.ok(has(a, "effect alarm:"), a.logs.join("\n"));
  a.advance(1000); a.logs.length = 0; wrong(a, 4); assert.ok(has(a, "effect alarm:"), "alarm must repeat on every attempt past its threshold");
}));
check("discord card is ASCII JSON with an embed", () => run({ discord: WEBHOOK }, a => {
  wrong(a); const b = a.http[0].body; assert.ok(/^[\x20-\x7e]*$/.test(b), b);
  const e = JSON.parse(b).embeds[0]; assert.strictEqual(e.color, 15021915); assert.strictEqual(e.title, "\uD83D\uDEA8 Wrong passcode attempt");
  assert.strictEqual(e.fields[1].value, "1 of 10"); assert.ok(a.calls.includes("NSURLSession.dataTaskWithRequest_")); assert.ok(a.calls.includes("task.resume"));
  assert.strictEqual(a.http[0].headers["Content-Type"], "application/json");
}));
check("discord card is cut to Discord's embed limits, no split emoji", () => run({ discord: "https://discord.com/api/webhooks/1/abc", template: "a".repeat(4094) + "\uD83D\uDE00".repeat(50) }, a => {
  wrong(a); const b = a.http[0].body; assert.ok(/^[\x20-\x7e]*$/.test(b), "non-ASCII on the wire");
  const card = JSON.parse(b), e = card.embeds[0], lone = s => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
  assert.strictEqual(e.description.length, 4095); assert.ok(e.description.endsWith("\u2026") && !lone(e.description));
  assert.ok(e.title.length <= 256 && e.footer.text.length <= 2048 && card.username.length <= 80 && e.fields.length <= 25 && Number.isInteger(e.color));
  for (const f of e.fields) assert.ok(f.name.length > 0 && f.name.length <= 256 && f.value.length > 0 && f.value.length <= 1024);
  assert.ok(e.title.length + e.description.length + e.footer.text.length + e.fields.reduce((n, f) => n + f.name.length + f.value.length, 0) <= 6000);
  assert.ok(!isNaN(Date.parse(e.timestamp)));
}));
check("a normal discord message passes through unchanged", () => run({ discord: "https://discord.com/api/webhooks/1/abc" }, a => {
  wrong(a); assert.strictEqual(JSON.parse(a.http[0].body).embeds[0].description, "ZiPhone: 1 wrong");
}));
check("a non-Discord URL is refused, not sent", () => run({ discord: "https://example.com/x" }, a => { wrong(a); assert.strictEqual(a.http.length, 0); assert.ok(has(a, "not a Discord webhook URL")); }));
check("ntfy and webhook send", () => run({ ntfy: "https://ntfy.sh/t", webhook: "https://example.com/h" }, a => { wrong(a); assert.strictEqual(a.http.length, 2); }));
check("alarm overrides the silent category and restores it", () => run({ alarm: true, alarmAfter: 1, alarmSeconds: 5 }, a => {
  wrong(a); assert.ok(has(a, "silent switch overridden"), a.logs.join("\n")); assert.strictEqual(a.category(), "AVAudioSessionCategoryPlayback");
  a.flush(); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient");
}));
check("torch ends confirmed off", () => run({ torch: true, torchSeconds: 2 }, a => {
  wrong(a); assert.ok(has(a, "torch confirmed on")); for (let i = 0; i < 12; i++) a.tick(); a.flush(); assert.strictEqual(a.torch(), 0);
}));
check("reset never triggers reactions", () => run({ haptic: true, torch: true, alarm: true }, a => { wrong(a, 2); a.advance(60000); a.logs.length = 0; a.setCount(0); a.tick(); assert.ok(!has(a, "effect")); }));
check("switching off stops the poll", () => run({}, a => { a.sw[0](false); wrong(a); assert.ok(!has(a, "EVENT")); }));
const btn = (cn) => { const layers = []; return { class: () => cn, layer: () => ({ addAnimation_forKey_: (a, k) => layers.push(k) }), layers }; };
const pad = (n, cn) => Array.from({ length: n }, () => btn(cn || "SBUIPasscodeNumberPadButton"));
check("dance animates verified digit buttons on a wrong attempt", () => { const b = pad(10); run({ dance: true }, a => { wrong(a); assert.ok(has(a, "animated 10 digit buttons")); assert.strictEqual(a.anims.length, 30); assert.ok(b.every(x => x.layers.join() === "ia.x,ia.y,ia.r")); assert.ok(a.anims.every(n => n.vals[n.vals.length - 1] === 0)); }, { views: { SBUIPasscodeNumberPadButton: b } }); });
check("dance without keypad reports absence without dumping the view class map", () => run({ dance: true }, a => { wrong(a); assert.ok(has(a, "no keypad buttons on screen")); assert.ok(!has(a, "SBUIPasscodeLockNumberPad") && !has(a, "{")); }, { views: { UIView: [btn("SBUIPasscodeLockNumberPad"), btn("UILabel")] } }));
check("dance is off by default and polls faster only when on", () => { run({}, a => { wrong(a); assert.ok(!has(a, "effect dance")); assert.strictEqual(a.timers[0].s, 1); }, { views: { UIControl: pad(10) } }); run({ dance: true }, a => assert.strictEqual(a.timers[0].s, 0.4)); });
check("1 network body is NSData built from base64, not a message sent to a JS string", () => run({ discord: WEBHOOK, ntfy: "https://ntfy.sh/t", webhook: "https://example.com/h", template: "\u00DCberfall \u00E9 {failedAttemptCount}" }, a => {
  wrong(a); assert.strictEqual(a.http.length, 3, a.logs.join("\n")); assert.ok(!has(a, "FAILED"), a.logs.join("\n"));
  const ntfy = a.http.find(h => h.url === "https://ntfy.sh/t"); assert.strictEqual(ntfy.body, "\u00DCberfall \u00E9 1"); assert.strictEqual(ntfy.headers["Content-Type"], "text/plain; charset=utf-8");
  assert.strictEqual(ntfy.headers.Priority, "high");
  const hook = JSON.parse(a.http.find(h => h.url === "https://example.com/h").body); assert.strictEqual(hook.text, "\u00DCberfall \u00E9 1"); assert.strictEqual(hook.trigger, "failed-attempt");
  assert.ok(a.http.every(h => /^[\x20-\x7e]*$/.test(h.body) || h === ntfy));
}));
check("1 base64 body is exact for every length modulo 3", () => { for (const t of ["", "a", "ab", "abc", "abcd", "emoji \uD83D\uDEA8 \u00E9"]) run({ ntfy: "https://ntfy.sh/t", template: t || "x" }, a => { wrong(a); assert.strictEqual(a.http[0].body, t || "x"); }); });
check("1 channel failures are reported and never log the webhook URL", () => {
  const secret = "TOKENSECRET";
  for (const flags of [{ urlThrows: true }, { nilUrl: true }, { noData: true }, { noTask: true }]) run({ discord: "https://discord.com/api/webhooks/1/" + secret, webhook: "https://example.com/" + secret }, a => {
    wrong(a); assert.ok(has(a, "FAILED"), JSON.stringify(flags)); assert.ok(!a.logs.join("\n").includes(secret), a.logs.join("\n")); if (!flags.noTask) assert.strictEqual(a.http.length, 0);
  }, { flags });
});
check("1 a successful send says queued, not sent", () => run({ ntfy: "https://ntfy.sh/t" }, a => { wrong(a); assert.ok(has(a, "queued")); assert.ok(!has(a, " sent")); }));
check("2 the detector survives a keybag without maxUnlockAttempts or permanentlyBlocked", () => run({}, a => {
  assert.ok(has(a, "armed; count 0")); wrong(a); assert.ok(has(a, "EVENT failed-attempt count 1"), a.logs.join("\n")); assert.strictEqual(a.errors.length, 0);
}, { flags: { maxThrows: true, blockedThrows: true } }));
check("2 a poll reads only the count; the maximum once, the blocked flag only on an event", () => run({}, a => {
  for (let i = 0; i < 5; i++) a.tick(); assert.strictEqual(a.reads.count, 6); assert.strictEqual(a.reads.max, 1); assert.strictEqual(a.reads.blocked, 0);
  wrong(a); assert.strictEqual(a.reads.blocked, 1);
}));
check("2 an unreadable count is logged once and the poll recovers", () => run({}, a => {
  assert.ok(has(a, "detector unavailable")); for (let i = 0; i < 4; i++) a.tick(); assert.strictEqual(a.logs.filter(l => l.includes("poll cannot read")).length, 1);
  a.flags.countThrows = false; a.tick(); wrong(a, 1); assert.ok(has(a, "EVENT failed-attempt count 1"));
}, { flags: { countThrows: true } }));
check("2 a continuously slow keybag read is reported once per episode", () => run({}, a => { for (let i = 0; i < 8; i++) a.tick(); assert.strictEqual(a.logs.filter(l => l.includes("slow poll")).length, 1); }, { flags: { slow: true } }));
check("3 a settings change keeps the baseline and the timer (a slider move must not swallow an attempt)", () => run({}, a => {
  a.setCount(1); const timers = a.timers.length; a.pr[0](); assert.strictEqual(a.timers.length, timers); assert.ok(a.live().length === 1);
  a.tick(); assert.ok(has(a, "EVENT failed-attempt count 1")); assert.strictEqual(a.logs.filter(l => l.includes("armed")).length, 1);
}));
check("3 turning the dance on re-times the poll without resetting the baseline", () => run({}, a => {
  a.setCount(2); a.P.dance = true; a.pr[0](); assert.strictEqual(a.live().length, 1); assert.strictEqual(a.live()[0].s, 0.4); a.tick(); assert.ok(has(a, "EVENT failed-attempt count 2"));
  a.P.dance = false; a.pr[0](); assert.strictEqual(a.live().length, 1); assert.strictEqual(a.live()[0].s, 1);
}));
check("3 disabling in settings halts and enabling again arms", () => run({}, a => {
  a.P.enabled = false; a.pr[0](); assert.strictEqual(a.live().length, 0); a.setCount(1); a.tick(); assert.ok(!has(a, "EVENT"));
  a.P.enabled = true; a.pr[0](); assert.strictEqual(a.live().length, 1); assert.ok(has(a, "armed; count 1"));
}));
check("3 a logging failure cannot stop dispatch or repeat an attempt", () => run({ discord: WEBHOOK }, a => {
  wrong(a); assert.strictEqual(a.errors.length, 0); a.tick(); a.tick(); assert.strictEqual(a.http.length, 1);
}, { flags: { logThrowsOnce: true } }));
check("4 a player that cannot open or play puts the audio category back", () => { for (const flags of [{ playerNil: true }, { playFalse: true }]) run({ alarm: true, alarmAfter: 1 }, a => {
  wrong(a); assert.ok(has(a, "effect alarm:"), a.logs.join("\n")); assert.ok(has(a, "silent switch overridden")); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient", JSON.stringify(flags));
}, { flags }); });
check("4 the audio session gets real booleans and the play length is restored on stop", () => run({ alarm: true, alarmAfter: 1 }, a => { wrong(a); assert.strictEqual(a.category(), "AVAudioSessionCategoryPlayback"); a.flush(); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient"); }));
check("5 a failed camera lock never reaches setTorchMode (it raises in SpringBoard)", () => run({ torch: true }, a => {
  wrong(a); assert.ok(has(a, "effect torch FAILED: bridge error (details hidden)"), a.logs.join("\n")); assert.strictEqual(a.torchStat.sets, 0); assert.strictEqual(a.errors.length, 0);
}, { flags: { lockFail: true } }));
check("5 the camera is unlocked even when setTorchMode raises", () => run({ torch: true }, a => {
  wrong(a); assert.ok(has(a, "effect torch FAILED")); assert.ok(a.torchStat.locks > 0); assert.strictEqual(a.torchStat.unlocks, a.torchStat.locks);
}, { flags: { setThrows: true } }));
check("5 an unavailable torch is reported, not switched", () => run({ torch: true }, a => { wrong(a); assert.ok(has(a, "torch is not available right now")); assert.strictEqual(a.torchStat.locks, 0); }, { flags: { torchUnavailable: true } }));
check("6 the OS line reads 'iOS 27.0.1' (jinsb's device.system has no prefix) and is not doubled", () => {
  run({ discord: WEBHOOK }, a => { wrong(a); assert.strictEqual(JSON.parse(a.http[0].body).embeds[0].fields[0].value, "ZiPhone\niOS 27.0.1"); });
  run({ webhook: "https://example.com/h" }, a => { wrong(a); const b = JSON.parse(a.http[0].body); assert.strictEqual(b.os, "iOS 27.0.1"); assert.strictEqual(b.device, "iPhone18,2"); });
  run({ webhook: "https://example.com/h" }, a => { wrong(a); assert.strictEqual(JSON.parse(a.http[0].body).os, "iOS 27.0.1"); }, { system: "iOS 27.0.1" });
});
check("7 the keypad is looked up by its class, not by scanning up to 512 UIControls", () => { const b = pad(10, "TPNumberPadButton"); run({ dance: true }, a => {
  wrong(a); assert.ok(has(a, "animated 10 digit buttons (TPNumberPadButton)") || has(a, "animated 10 digit buttons for 2s (TPNumberPadButton)"), a.logs.join("\n"));
  assert.ok(a.viewQ.includes("TPNumberPadButton")); assert.ok(!a.viewQ.includes("UIControl")); assert.ok(a.anims.every(n => n.additive === true));
}, { views: { TPNumberPadButton: b } }); });
check("7 an unknown keypad class is not animated through broad UIControl search", () => run({ dance: true }, a => { wrong(a); assert.ok(!a.viewQ.includes("UIControl")); assert.ok(!has(a, "animated")); }, { views: { UIControl: [...pad(3, "SBUIPasscodeLockNumberPadButton"), btn("UIButton")] } }));
check("8 the reset alert only follows an alert that was queued", () => run({ alertAfter: 3, discord: WEBHOOK }, a => {
  wrong(a, 1); a.advance(60000); a.setCount(0); a.tick(); assert.ok(!has(a, "EVENT counter-reset"), a.logs.join("\n"));
  a.advance(60000); wrong(a, 3); a.advance(60000); a.setCount(0); a.tick(); assert.ok(has(a, "EVENT counter-reset"));
}));
check("9 Discord webhook URL shapes", () => {
  for (const [u, ok] of [["https://discord.com/api/webhooks/1/a", true], ["https://discordapp.com/api/webhooks/1/a", true], ["https://ptb.discord.com/api/webhooks/1/a?thread_id=2", true], ["https://canary.discord.com/api/v10/webhooks/1/a", true],
    ["http://discord.com/api/webhooks/1/a", false], ["https://evil.example/discord.com/api/webhooks/1/a", false], ["https://discord.com.evil.example/api/webhooks/1/a", false]])
    run({ discord: u }, a => { wrong(a); assert.strictEqual(a.http.length, ok ? 1 : 0, u); });
});
check("10 switches boxed as 1/0 by jinsb behave like true/false", () => run({ haptic: true, alarm: false, resetAlert: true, discord: WEBHOOK }, a => {
  assert.ok(has(a, "armed")); wrong(a); assert.ok(has(a, "effect haptic")); assert.ok(!has(a, "effect alarm")); assert.strictEqual(a.http.length, 1);
  a.advance(60000); a.setCount(0); a.tick(); assert.ok(has(a, "EVENT counter-reset"));
}, { intBools: true }));
check("10 a disabled switch boxed as 0 arms nothing", () => run({ enabled: false }, a => { assert.ok(has(a, "disabled in settings")); assert.strictEqual(a.timers.length, 0); }, { intBools: true }));
check("12 the tweak declares no name that shadows a jinsb function", () => {
  const api = ["cls", "hook", "always", "filter", "views", "after", "every", "pref", "onPrefs", "setPref", "onSwitch", "whenGone", "traffic", "post", "quit", "newClass", "onPost", "callback", "log", "device"];
  const declared = [...SRC.matchAll(/^(?:function|const|let)\s+(\w+)/gm)].map(m => m[1]);
  assert.deepStrictEqual(declared.filter(n => api.includes(n)), []);
});
check("13 version is the same in tweak.js, package.json, repo.json and the built package", () => {
  const v = /const VERSION = "([^"]+)"/.exec(SRC)[1], pkg = JSON.parse(fs.readFileSync(ROOT + "/jinsb/source/tweaks/IntruderAlert/package.json", "utf8"));
  const repo = JSON.parse(fs.readFileSync(ROOT + "/jinsb/repo.json", "utf8")).packages.find(x => x.id === "izip.intruder-alert");
  assert.strictEqual(pkg.version, v); assert.strictEqual(repo.version, v); assert.strictEqual(repo.file, "packages/izip.intruder-alert-" + v + ".json");
  const data = fs.readFileSync(ROOT + "/jinsb/" + repo.file); assert.strictEqual(crypto.createHash("sha256").update(data).digest("hex"), repo.sha256);
  const built = JSON.parse(data.toString("utf8")); assert.strictEqual(built.script, SRC); assert.strictEqual(built.version, v);
  assert.ok(fs.readdirSync(ROOT + "/jinsb/packages").includes("izip.intruder-alert-" + v + ".json")); assert.strictEqual(fs.readdirSync(ROOT + "/jinsb/packages").filter(f => f.startsWith("izip.intruder-alert-")).length, 1);
});
check("13 link switches open their address once when turned on", () => {
  const a = run({ enabled: true }, () => {});
  const opens = () => a.calls.filter(c => typeof c === "string" && c.startsWith("open "));
  a.pr[0](); assert.strictEqual(opens().length, 0, "nothing opens without a flip");
  a.P.openSite = true; a.pr[0](); assert.deepStrictEqual(opens(), ["open https://isaaczipperstein.com/"]);
  a.pr[0](); assert.strictEqual(opens().length, 1, "a later settings change does not open it again (no setPref here, the switch stays on)");
  a.P.openSite = false; a.pr[0](); assert.strictEqual(opens().length, 1, "turning it off opens nothing");
  a.P.openX = true; a.pr[0](); assert.deepStrictEqual(opens().slice(1), ["open https://x.com/AplAddict"]);
  assert.deepStrictEqual(a.errors, []);
});
check("13 every preference the tweak reads exists in package.json", () => {
  const pkg = JSON.parse(fs.readFileSync(ROOT + "/jinsb/source/tweaks/IntruderAlert/package.json", "utf8")), keys = new Set(pkg.prefs.map(p => p.key));
  const used = new Set([...SRC.matchAll(/(?:bool|num|str|pref)\("(\w+)"/g)].map(m => m[1]));
  assert.deepStrictEqual([...used].filter(k => !keys.has(k)), []);
});
check("14 an SBGlass passcode keypad (seen on iOS 27.0.1) is found by its class without scanning UIControl", () => { const b = pad(10, "SBGlassPasscodeNumberPadButton"); run({ dance: true, danceSeconds: 6, cooldown: 0 }, a => {
  wrong(a); assert.ok(has(a, "animated 10 digit buttons for 6s (SBGlassPasscodeNumberPadButton)"), a.logs.join("\n")); assert.ok(!a.viewQ.includes("UIControl"));
  a.advance(1000); wrong(a, 2); assert.strictEqual(a.anims.length, 60);      // count 1 and count 2 both animate
}, { views: { SBGlassPasscodeNumberPadButton: b } }); });
check("14 the first wrong attempt animates on the very next poll tick", () => { const b = pad(10, "SBGlassPasscodeNumberPadButton"); run({ dance: true }, a => { a.setCount(1); assert.strictEqual(a.anims.length, 0); a.tick(); assert.strictEqual(a.anims.length, 30); }, { views: { SBGlassPasscodeNumberPadButton: b } }); });
check("16 an enabled effect that waits for its threshold says so", () => run({ alarm: true, alarmAfter: 3, haptic: true, reactAfter: 1 }, a => {
  wrong(a, 1); assert.ok(has(a, "effect alarm skipped: waits for attempt 3 (now 1)"), a.logs.join("\n")); assert.ok(!has(a, "effect haptic skipped"));
  a.advance(1000); wrong(a, 2); assert.ok(has(a, "effect alarm skipped: waits for attempt 3 (now 2)")); assert.ok(has(a, "effect haptic:") && !has(a, "effect haptic skipped"), "reactions are not held back by the cooldown");
  a.advance(1000); wrong(a, 3); assert.ok(has(a, "effect alarm:")); assert.strictEqual(a.logs.filter(l => l.includes("effect alarm skipped")).length, 2);
}));
check("16 below every threshold the log says so instead of blaming the cooldown", () => run({ alertAfter: 2, reactAfter: 2, alarmAfter: 3 }, a => { wrong(a, 1); assert.ok(has(a, "no threshold reached (count 1)")); }));
check("17 the dance happens on every quick wrong attempt, not only the first", () => run({ dance: true, cooldown: 600, discord: WEBHOOK }, a => { wrong(a, 1); a.advance(2000); a.logs.length = 0; wrong(a, 2); assert.ok(has(a, "effect dance:")); assert.ok(has(a, "channels skipped: cooldown")); }, { views: { SBGlassPasscodeNumberPadButton: Array.from({ length: 10 }, () => ({ class: () => "SBGlassPasscodeNumberPadButton", layer: () => ({ addAnimation_forKey_() {} }) })) } }));
// ---- audit of 1.1.2: safety, secrets, bounds (tests written before the fixes) ----
const SECRETS = { discord: "https://discord.com/api/webhooks/123456789/TOKENSECRET", ntfy: "https://ntfy.sh/NTFYTOPICSECRET", webhook: "https://example.com/hook/HOOKSECRET?k=QUERYSECRET" };
const FRAGMENTS = ["TOKENSECRET", "NTFYTOPICSECRET", "HOOKSECRET", "QUERYSECRET", "123456789"];
const leaks = a => FRAGMENTS.filter(f => a.logs.join("\n").includes(f));
check("18 channel errors and a URL in the template never log a secret fragment", () => {
  for (const flags of [{}, { urlThrows: true }, { urlThrowsPath: true }, { noData: true }, { noTask: true }])
    run(Object.assign({ clipboard: true, template: "see " + SECRETS.discord + " {failedAttemptCount}" }, SECRETS), a => {
      wrong(a); assert.deepStrictEqual(leaks(a), [], a.logs.join("\n"));
    }, { flags });
});
check("18 a bare token inside an exception text (no scheme) is redacted from the log", () => run(SECRETS, a => {
  wrong(a); assert.ok(has(a, "FAILED")); assert.deepStrictEqual(leaks(a), [], a.logs.join("\n"));
}, { flags: { urlThrowsPath: true } }));
check("19 only https URLs are used: plain http and a URL without a host are refused, nothing is sent", () => {
  for (const u of ["http://ntfy.sh/t", "https://", "https:///x", "ftp://x/y", "https://a b/c"]) run({ ntfy: u, webhook: u }, a => { wrong(a); assert.strictEqual(a.http.length, 0, u); assert.ok(has(a, "ntfy FAILED") && has(a, "webhook FAILED"), u); });
  run({ ntfy: "https://ntfy.sh/t", webhook: "https://example.com/h" }, a => { wrong(a); assert.strictEqual(a.http.length, 2); });
});
check("19 an http Discord URL is refused as before", () => run({ discord: "http://discord.com/api/webhooks/1/a" }, a => { wrong(a); assert.strictEqual(a.http.length, 0); }));
check("20 the ntfy body is cut to 1000 characters", () => run({ ntfy: "https://ntfy.sh/t", template: "x".repeat(3000) }, a => { wrong(a); assert.ok(a.http[0].body.length <= 1000 && a.http[0].body.endsWith("\u2026")); }));
check("21 sliders are clamped to the range package.json declares", () => {
  const pkg = JSON.parse(fs.readFileSync(ROOT + "/jinsb/source/tweaks/IntruderAlert/package.json", "utf8"));
  run({ alarm: true, alarmAfter: 1, alarmSeconds: 9999 }, a => { wrong(a); assert.ok(has(a, "for 60s;"), a.logs.join("\n")); });
  run({ alarm: true, alarmAfter: 1, alarmSeconds: -4 }, a => { wrong(a); assert.ok(has(a, "alarm sound duration exceeds limit"), a.logs.join("\n")); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient"); });
  run({ torch: true, torchSeconds: 99 }, a => { wrong(a); assert.ok(has(a, "blinking for 10s"), a.logs.join("\n")); });
  run({ dance: true, danceSeconds: 99 }, a => { wrong(a); assert.ok(has(a, "for 6s ("), a.logs.join("\n")); }, { views: { SBGlassPasscodeNumberPadButton: pad(10, "SBGlassPasscodeNumberPadButton") } });
  run({ alertAfter: 0, discord: WEBHOOK }, a => { wrong(a, 1); assert.strictEqual(a.http.length, 1); });
  run({ alertAfter: 99, discord: WEBHOOK }, a => { wrong(a, 9); assert.strictEqual(a.http.length, 0); a.advance(40000); wrong(a, 10); assert.strictEqual(a.http.length, 1); });
  const src = /const RANGE = (\{[^;]*\});/.exec(SRC); assert.ok(src, "RANGE table missing");
  const range = new Function("return " + src[1])();
  for (const p of pkg.prefs.filter(p => p.kind === "slider")) assert.deepStrictEqual(range[p.key], [p.min, p.max], p.key);
});
check("21 a negative cooldown means no cooldown, a huge one means 600 s", () => {
  run({ cooldown: -50, discord: WEBHOOK }, a => { wrong(a, 1); a.advance(1000); wrong(a, 2); assert.strictEqual(a.http.length, 2); });
  run({ cooldown: 99999, discord: WEBHOOK }, a => { wrong(a, 1); a.advance(599000); wrong(a, 2); assert.strictEqual(a.http.length, 1, "still inside 600 s"); a.advance(2000); wrong(a, 3); assert.strictEqual(a.http.length, 2); });
});
check("22 a clock set backwards does not silence the alerts until it catches up", () => run({ cooldown: 600, discord: WEBHOOK }, a => {
  wrong(a, 1); a.advance(-100000); wrong(a, 2); assert.strictEqual(a.http.length, 2, a.logs.join("\n"));
}));
check("23 switching off undoes every running effect and cancels pending ones", () => {
  const b = pad(10, "SBGlassPasscodeNumberPadButton"), removed = [];
  for (const x of b) { const lay = x.layer; x.layer = () => Object.assign(lay(), { removeAnimationForKey_: k => removed.push(k) }); }
  run({ haptic: true, torch: true, dance: true, alarm: true, alarmAfter: 1, discord: WEBHOOK }, a => {
    wrong(a); assert.strictEqual(a.category(), "AVAudioSessionCategoryPlayback"); const sent = a.http.length;
    a.sw[0](false);
    assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient"); assert.ok(a.calls.includes("player.stop")); assert.strictEqual(a.torch(), 0);
    assert.ok(["ia.x", "ia.y", "ia.r"].every(k => removed.includes(k)), removed.join());
    a.tick(); assert.strictEqual(a.live().length, 0, "no repeating timer may survive");
    const pulses = a.calls.filter(c => c === "haptic.notificationOccurred_").length; a.flush();
    assert.strictEqual(a.calls.filter(c => c === "haptic.notificationOccurred_").length, pulses, "queued haptic pulses must not fire after switch-off");
    assert.strictEqual(a.http.length, sent); assert.strictEqual(a.torch(), 0);
  }, { views: { SBGlassPasscodeNumberPadButton: b } });
});
check("23 a later alert switched on again works after a switch-off", () => run({ discord: WEBHOOK }, a => { a.sw[0](false); a.sw[0](true); assert.strictEqual(a.live().length, 1); wrong(a, 1); assert.strictEqual(a.http.length, 1); }));
check("24 a failure while opening the audio session puts the category back", () => run({ alarm: true, alarmAfter: 1 }, a => {
  wrong(a); assert.ok(has(a, "effect alarm FAILED"), a.logs.join("\n")); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient");
}, { flags: { activeThrows: true } }));
check("audit: first three-attempt crossing escapes earlier cooldown, once per streak", () => run({ discord: WEBHOOK, cooldown: 600 }, a => {
  wrong(a, 1); a.advance(1000); wrong(a, 3); assert.strictEqual(a.http.length, 2, "3 is a critical crossing");
  a.advance(1000); wrong(a, 4); assert.strictEqual(a.http.length, 2, "4 should not bypass cooldown");
  a.setCount(0); a.tick(); a.advance(1000); wrong(a, 3); assert.strictEqual(a.http.length, 4, "reset then 3 is new streak");
}));
check("audit: only exact known digit-button classes animate", () => run({ dance: true }, a => {
  wrong(a); assert.strictEqual(a.anims.length, 0); assert.ok(!has(a, "animated"));
}, { views: { UIControl: pad(10, "SBUIPasscodeLockNumberPadButton") } }));
check("audit: known digit animation stays close to real touch targets", () => run({ dance: true }, a => {
  wrong(a); assert.ok(a.anims.length > 0);
  assert.ok(a.anims.every(x => x.vals.every(v => Math.abs(v) <= (x.k === "transform.rotation.z" ? 0.12 : 8))));
}, { views: { SBGlassPasscodeNumberPadButton: pad(10, "SBGlassPasscodeNumberPadButton") } }));
check("audit: a failed blink timer immediately restores the torch", () => run({ torch: true }, a => {
  wrong(a); assert.strictEqual(a.torch(), 0); assert.ok(has(a, "effect torch FAILED"));
}, { flags: { everyThrows: true } }));
check("audit: timer failure restores audio category and stops player", () => run({ alarm: true, alarmAfter: 1 }, a => {
  wrong(a); assert.ok(a.calls.includes("player.stop")); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient");
}, { flags: { afterThrows: true } }));
check("audit: alarm never loops without bound", () => run({ alarm: true, alarmAfter: 1, alarmSeconds: 60 }, a => {
  wrong(a); assert.ok(Number.isInteger(a.flags.loops) && a.flags.loops >= 0 && a.flags.loops < 25, String(a.flags.loops));
}));
check("review: escalation rearms after disabled zero, even without reset alerts", () => run({ discord: WEBHOOK, cooldown: 600, resetAlert: false }, a => {
  wrong(a, 1); a.advance(1000); wrong(a, 3); assert.strictEqual(a.http.length, 2);
  a.sw[0](false); a.setCount(0); a.sw[0](true); a.advance(1000);
  wrong(a, 1); a.advance(1000); wrong(a, 3); assert.strictEqual(a.http.length, 4, "second 3 must be sent");
}));
check("review3: unseen zero followed by count 1 starts a new alerted streak", () => run({ discord: WEBHOOK, cooldown: 600, resetAlert: false }, a => {
  wrong(a, 1); a.advance(1000); wrong(a, 3); assert.strictEqual(a.http.length, 2);
  a.setCount(0); a.setCount(1); a.advance(1000); a.tick();
  assert.strictEqual(a.http.length, 3, "the first observed count in a new streak must alert");
  a.advance(1000); wrong(a, 3); assert.strictEqual(a.http.length, 4, "new critical crossing must bypass old cooldown");
}));
check("review3: a missed zero during read failure still rearms the next streak", () => run({ discord: WEBHOOK, cooldown: 600, resetAlert: false }, a => {
  wrong(a, 1); a.advance(1000); wrong(a, 3); assert.strictEqual(a.http.length, 2);
  a.setCount(0); a.flags.countThrows = true; a.tick(); a.flags.countThrows = false;
  a.setCount(1); a.advance(1000); a.tick(); a.advance(1000); wrong(a, 3);
  assert.strictEqual(a.http.length, 4, "read failure must not preserve the old escalation after a lower count");
}));
check("review3: disabled across unseen zero and rearmed at count 1 permits the next critical crossing", () => run({ discord: WEBHOOK, cooldown: 600, resetAlert: false }, a => {
  wrong(a, 1); a.advance(1000); wrong(a, 3); assert.strictEqual(a.http.length, 2);
  a.sw[0](false); a.setCount(0); a.setCount(1); a.sw[0](true);
  a.advance(1000); wrong(a, 3); assert.strictEqual(a.http.length, 3, "rearmed nonzero baseline must not retain old escalation");
}));
check("review: failed request queues never consume critical escalation", () => run({ discord: WEBHOOK, cooldown: 600 }, a => {
  wrong(a, 1); a.flags.noTask = true; a.advance(1000); wrong(a, 3);
  assert.ok(!has(a, "channels: discord queued" ) || a.logs.filter(x => x.includes("channels: discord queued")).length === 1);
  a.flags.noTask = false; a.advance(10000); a.tick();
  assert.strictEqual(a.calls.filter(x => x === "task.resume").length, 2, "failed 3 must retry same count");
}));
check("review: initial torch exception rolls back after setting light", () => run({ torch: true }, a => {
  wrong(a); assert.strictEqual(a.torch(), 0);
}, { flags: { setThrowsOnceAfterOn: true } }));
check("review: player setup exception restores shared audio category", () => run({ alarm: true, alarmAfter: 1 }, a => {
  wrong(a); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient"); assert.ok(a.calls.includes("player.stop"));
}, { flags: { playerPrepareThrows: true } }));
check("review: a sound longer than the requested alarm duration is refused", () => run({ alarm: true, alarmAfter: 1, alarmSeconds: 10 }, a => {
  wrong(a); assert.ok(!a.calls.includes("player.play")); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient");
}, { duration: 120 }));
check("review2: player initialization exception restores shared audio category", () => run({ alarm: true, alarmAfter: 1 }, a => {
  wrong(a); assert.ok(has(a, "effect alarm FAILED")); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient");
}, { flags: { playerInitThrows: true } }));
check("review2: native playback never exceeds alarmSeconds (six-second sound, ten-second limit)", () => run({ alarm: true, alarmAfter: 1, alarmSeconds: 10 }, a => {
  wrong(a); assert.strictEqual(a.flags.loops, 0, "one 6 s play = 6 s <= 10 s; a second loop would be 12 s");
}, { duration: 6 }));
check("review2: a reset alert needs a queued alert in that streak", () => run({ discord: WEBHOOK, cooldown: 0 }, a => {
  a.flags.noTask = true; wrong(a, 1); a.flags.noTask = false; a.advance(1000);
  a.setCount(0); a.tick(); assert.strictEqual(a.flags.resumed || 0, 0, "no alert was ever queued, so no reset notice either");
}));
check("review2: a resume exception is a failed queue and the critical crossing retries", () => run({ discord: WEBHOOK, cooldown: 600 }, a => {
  wrong(a, 1); a.flags.resumeThrows = true; a.advance(1000); wrong(a, 3);
  a.flags.resumeThrows = false; a.advance(11000); a.tick();
  assert.strictEqual(a.flags.resumed, 2, "first alert plus the retried critical alert");
}));
check("review3: no-channel event cannot later send an orphan reset", () => run({}, a => {
  wrong(a, 1); a.P.discord = WEBHOOK; a.advance(1000); a.setCount(0); a.tick();
  assert.strictEqual(a.flags.resumed || 0, 0);
}));
check("peer: a lower nonzero count after an unseen reset begins a new critical streak", () => run({ discord: WEBHOOK, cooldown: 600, resetAlert: false }, a => {
  wrong(a, 1); a.advance(1000); wrong(a, 3); assert.strictEqual(a.flags.resumed, 2);
  a.advance(1000); wrong(a, 1); assert.strictEqual(a.flags.resumed, 3, a.logs.join("\n"));
  a.advance(1000); wrong(a, 3);
  assert.strictEqual(a.flags.resumed, 4, "new 1 and new 3 both bypass cooldown after a missed zero");
}));
check("review: a failed rearm read preserves old count for missed-zero detection", () => run({ discord: WEBHOOK, cooldown: 600, resetAlert: false }, a => {
  wrong(a, 1); a.advance(1000); wrong(a, 3); assert.strictEqual(a.flags.resumed, 2);
  a.sw[0](false); a.flags.countThrows = true; a.sw[0](true);
  a.setCount(1); a.flags.countThrows = false; a.advance(1000); a.tick();
  a.advance(1000); wrong(a, 3); assert.strictEqual(a.flags.resumed, 4);
}));
check("user: removed settings cannot send test alerts or location", () => {
  const p = JSON.parse(fs.readFileSync(ROOT + "/jinsb/source/tweaks/IntruderAlert/package.json", "utf8"));
  const keys = p.prefs.map(x => x.key);
  for (const k of ["location", "test", "alarmFile"]) assert.ok(!keys.includes(k));
  assert.ok(!/CLLocationManager|requestWhenInUseAuthorization|trigger:\s*"location"|fire\("test"/.test(SRC));
  run({ test: true, location: true, discord: WEBHOOK }, a => { assert.strictEqual(a.http.length, 0); wrong(a); assert.strictEqual(a.http.length, 1); });
});
check("user: removed popup has no setting or overlay even with stored legacy preferences", () => {
  const p = JSON.parse(fs.readFileSync(ROOT + "/jinsb/source/tweaks/IntruderAlert/package.json", "utf8"));
  const keys = p.prefs.map(x => x.key);
  assert.ok(!keys.includes("popup") && !keys.includes("popupText"));
  assert.ok(!/function popup\(|function popupStop\(|bool\("popup"\)/.test(SRC));
  run({ popup: true, popupText: "Legacy stored text", discord: WEBHOOK }, a => {
    wrong(a, 1);
    assert.ok(!a.flags.popupCreated && !a.flags.popupVisible);
    assert.strictEqual(a.http.length, 1, "removal must not suppress the ordinary alert");
  });
});
check("user: alarm preview plays the selected sound without sending an alert", () => run({ alarm: false, alarmSound: "Low power tone" }, a => {
  a.P.testAlarm = true; a.pr[0](); assert.ok(a.flags.selectedPath.endsWith("low_power.caf"));
  assert.ok(has(a, "effect alarm preview (Low power tone):")); assert.strictEqual(a.flags.resumed || 0, 0);
  assert.strictEqual(a.category(), "AVAudioSessionCategoryPlayback");
  a.pr[0](); assert.strictEqual(a.calls.filter(c => c === "player.play").length, 1, "other setting changes do not replay");
  a.P.alarmSound = "Text tone"; a.pr[0](); assert.ok(a.flags.selectedPath.endsWith("sms-received1.caf"));
  a.P.testAlarm = false; a.pr[0](); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient");
  a.P.testAlarm = true; a.pr[0](); assert.strictEqual(a.calls.filter(c => c === "player.play").length, 3);
}));
check("user: unavailable selected sound does not silently play a different sound", () => run({ alarm: true, alarmAfter: 1, alarmSound: "Text tone" }, a => {
  wrong(a); assert.ok(has(a, "selected sound unavailable: Text tone")); assert.ok(!a.calls.includes("player.play"));
}, { availableSounds: ["alarm.caf"] }));
check("audit: preview-off never stops a genuine wrong-passcode alarm", () => run({ alarm: true, alarmAfter: 1 }, a => {
  a.P.testAlarm = true; a.pr[0](); assert.strictEqual(a.category(), "AVAudioSessionCategoryPlayback");
  wrong(a, 1); const stops = a.calls.filter(x => x === "player.stop").length;
  a.P.testAlarm = false; a.pr[0](); assert.strictEqual(a.calls.filter(x => x === "player.stop").length, stops);
  assert.strictEqual(a.category(), "AVAudioSessionCategoryPlayback"); a.flush(); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient");
}));
check("audit: inactive preference changes cannot unexpectedly preview on reactivation", () => run({}, a => {
  a.sw[0](false); a.P.testAlarm = true; a.sw[0](true);
  a.P.template = "changed"; a.pr[0](); assert.ok(!a.calls.includes("player.play"));
  a.P.testAlarm = false; a.pr[0](); a.P.testAlarm = true; a.pr[0](); assert.strictEqual(a.calls.filter(x => x === "player.play").length, 1);
}));
check("audit2: preference changes cannot restart a tweak switched off by jinsb", () => run({ discord: WEBHOOK }, a => {
  a.sw[0](false); assert.strictEqual(a.live().length, 0);
  a.P.template = "updated"; a.pr[0](); assert.strictEqual(a.live().length, 0, "off switch must still gate polling");
  wrong(a, 1); assert.strictEqual(a.http.length, 0, "off switch must still gate alerts");
  a.sw[0](true); assert.strictEqual(a.live().length, 1, "explicit switch-on should rearm");
}));
check("audit2: alarm preview preference while tweak switch is off is inert", () => run({}, a => {
  a.sw[0](false); a.P.testAlarm = true; a.pr[0]();
  assert.strictEqual(a.live().length, 0); assert.ok(!a.calls.includes("player.play"));
  a.sw[0](true); a.P.template = "updated"; a.pr[0]();
  assert.ok(!a.calls.includes("player.play"), "the off-state preference is the new preview baseline");
}));
check("log: a scripted quiet session stays under 15 lines and keeps the real events", () => run({ verbose: false, discord: WEBHOOK, haptic: true, alarm: true, alarmAfter: 3, cooldown: 600 }, a => {
  for (let i = 0; i < 100; i++) { a.advance(1000); a.tick(); }
  for (let i = 0; i < 20; i++) a.pr[0]();
  for (let i = 0; i < 5; i++) a.sw[0](true);
  for (const n of [1, 2, 3]) { a.advance(1500); wrong(a, n); for (let i = 0; i < 15; i++) { a.advance(1000); a.tick(); } }
  a.setCount(0); a.advance(1500); a.tick();
  for (let i = 0; i < 100; i++) { a.advance(1000); a.tick(); }
  for (let i = 0; i < 20; i++) a.pr[0]();
  a.logProbe("channel FAILED: simulated logging failure");
  assert.ok(a.logs.length < 15, a.logs.length + " lines:\n" + a.logs.join("\n"));
  assert.ok(has(a, "channel FAILED:"));
  assert.ok(has(a, "armed; count 0") && has(a, "EVENT failed-attempt count 3") && has(a, "EVENT counter-reset"), a.logs.join("\n"));
  assert.ok(!has(a, "skipped") && !has(a, "suppressed by cooldown") && !has(a, "poll: count"), "verbose-only lines stay out of the quiet log");
  assert.strictEqual(a.logs.filter(l => l.includes("armed;")).length, 1, "five re-arms with nothing changed say nothing");
}));
check("log: verbose on brings back the per-event diagnostics", () => run({ verbose: true, discord: WEBHOOK, alarm: true, alarmAfter: 3, cooldown: 600 }, a => {
  for (let i = 0; i < 3; i++) { a.advance(1100); a.sw[0](true); }
  wrong(a, 1); a.advance(1000); wrong(a, 2);
  assert.strictEqual(a.logs.filter(l => l.includes("armed;")).length, 4, "every re-arm is logged");
  assert.ok(has(a, "effect alarm skipped: waits for attempt 3 (now 2)") && has(a, "channels skipped: cooldown") && has(a, "poll: count 0 -> 1"), a.logs.join("\n"));
}));
check("log: unchanged verbose re-arms stay bounded like diagnostics", () => run({ verbose: true }, a => {
  for (let i = 0; i < 50; i++) a.sw[0](true);
  assert.ok(a.logs.filter(l => l.includes("armed; count")).length <= 2, a.logs.join("\n"));
  a.advance(1100); a.sw[0](true);
  assert.ok(a.logs.filter(l => l.includes("armed; count")).length <= 3, a.logs.join("\n"));
}));
check("log: errors are never hidden or rate-limited with verbose off", () => {
  run({ verbose: false, discord: WEBHOOK, webhook: "https://example.com/h" }, a => { wrong(a, 1); assert.ok(has(a, "FAILED"), a.logs.join("\n")); }, { flags: { noTask: true } });
  run({ verbose: false }, a => { a.flags.countThrows = true; a.tick(); assert.ok(has(a, "poll cannot read the count")); a.tick(); a.tick(); assert.strictEqual(a.logs.filter(l => l.includes("cannot read")).length, 1); a.flags.countThrows = false; }, {});
  run({ verbose: false, alarm: true, alarmAfter: 1, alarmSound: "Text tone" }, a => { wrong(a, 1); a.advance(100); wrong(a, 2); assert.strictEqual(a.logs.filter(l => l.includes("selected sound unavailable")).length, 2, "an error inside the one-second window is still logged"); }, { availableSounds: ["alarm.caf"] });
});
check("log: identical ordinary repeats fold into one note and flush on stop", () => run({ verbose: false }, a => {
  a.logProbe("diagnostic idle"); a.logProbe("diagnostic idle"); a.logProbe("diagnostic idle");
  assert.strictEqual(a.logs.filter(l => l.includes("diagnostic idle")).length, 1);
  a.sw[0](false);
  assert.strictEqual(a.logs.filter(l => l.includes("last line repeated x2")).length, 1, a.logs.join("\n"));
}));
check("log: one line per second per tag and 20 per session, then a suppressed note", () => run({ verbose: false, discord: WEBHOOK, alertAfter: 1, cooldown: 0 }, a => {
  for (let n = 1; n <= 3; n++) { a.advance(100); wrong(a, n); }
  assert.strictEqual(a.logs.filter(l => l.includes("EVENT failed")).length, 1, "100 ms apart: one EVENT line per second");
  a.sw[0](false); assert.ok(has(a, "suppressed 2 EVENT lines") && has(a, "disarmed"), a.logs.join("\n"));
  a.sw[0](true);
  for (let n = 1; n <= 30; n++) { a.advance(1500); wrong(a, n); }
  assert.ok(a.logs.filter(l => l.includes("EVENT failed")).length <= 20 && has(a, "suppressed further EVENT lines (limit 20 per session)"), a.logs.join("\n"));
}));
check("log: verbose detail still respects per-tag rate and session cap", () => run({ verbose: true }, a => {
  for (let i = 0; i < 25; i++) a.logProbe("diagnostic " + i);
  assert.strictEqual(a.logs.filter(l => l.startsWith("[IntruderAlert] diagnostic ")).length, 1, a.logs.join("\n"));
  for (let i = 25; i < 55; i++) { a.advance(1100); a.logProbe("diagnostic " + i); }
  assert.strictEqual(a.logs.filter(l => l.startsWith("[IntruderAlert] diagnostic ")).length, 20, a.logs.join("\n"));
  assert.ok(has(a, "suppressed further diagnostic lines (limit 20 per session)"), a.logs.join("\n"));
}));
check("log: below-threshold count changes stay visible in quiet mode", () => run({ verbose: false, alertAfter: 9, reactAfter: 9, alarmAfter: 9, resetAlert: false }, a => {
  wrong(a, 1);
  assert.ok(has(a, "count changed 0 -> 1"), a.logs.join("\n"));
  a.setCount(0); a.advance(1100); a.tick();
  assert.ok(has(a, "count changed 1 -> 0"), a.logs.join("\n"));
}));
check("log: every line is at most 160 characters and carries no URL", () => run({ verbose: false, discord: WEBHOOK, template: "x ".repeat(300) + WEBHOOK }, a => {
  wrong(a, 1); for (const l of a.logs) { assert.ok(l.length <= 160, l.length); assert.ok(!l.includes("discord.com"), l); }
}));
check("log: verbose is a declared, default-off setting", () => {
  const p = JSON.parse(fs.readFileSync(ROOT + "/jinsb/source/tweaks/IntruderAlert/package.json", "utf8")).prefs.find(x => x.key === "verbose");
  assert.ok(p && p.kind === "switch" && p.default === false);
});
check("log: repeated channel errors are all preserved despite quiet dedupe and cap", () => run({ verbose: false, discord: WEBHOOK, alertAfter: 1, cooldown: 0 }, a => {
  for (let n = 1; n <= 3; n++) { a.advance(1500); wrong(a, n); }
  assert.strictEqual(a.logs.filter(l => l.includes("discord FAILED:")).length, 3, a.logs.join("\n"));
}, { flags: { noTask: true } }));
check("log: identical consecutive errors remain visible", () => run({ verbose: false }, a => {
  for (let n = 0; n < 3; n++) a.logProbe("channel FAILED: bridge call");
  assert.strictEqual(a.logs.filter(l => l.includes("channel FAILED: bridge call")).length, 3, a.logs.join("\n"));
}));
check("log: error marker after 160 chars is still exempt from throttling", () => run({ verbose: false }, a => {
  const late = "diagnostic ".repeat(18) + "FAILED: bridge call";
  a.logProbe(late); a.logProbe(late);
  assert.strictEqual(a.logs.filter(l => l.includes("diagnostic")).length, 2, a.logs.join("\n"));
}));
check("log: many actual on/off transitions remain visible after a category cap", () => run({ verbose: false }, a => {
  for (let n = 0; n < 12; n++) { a.sw[0](false); a.sw[0](true); }
  assert.strictEqual(a.logs.filter(l => l.includes("disarmed")).length, 12, a.logs.join("\n"));
  assert.strictEqual(a.logs.filter(l => l.includes("armed;")).length, 13, a.logs.join("\n"));
}));
check("log: a late channel failure is shown even after earlier successful statuses", () => run({ verbose: false, discord: WEBHOOK, ntfy: "https://ntfy.sh/t", webhook: "https://example.com/h", alertAfter: 1 }, a => {
  wrong(a, 1);
  assert.ok(a.logs.some(l => l.includes("webhook FAILED:")), a.logs.join("\n"));
}, { flags: { failFirstTaskLong: true, failThirdTask: true } }));
check("log: effect-returned failures bypass the rate limit", () => run({ verbose: false, torch: true, reactAfter: 1 }, a => {
  wrong(a, 1); a.advance(100); wrong(a, 2);
  assert.strictEqual(a.logs.filter(l => l.includes("torch is not available")).length, 2, a.logs.join("\n"));
}, { flags: { torchUnavailable: true } }));
check("log: event templates and short URL tokens never enter lines", () => run({ verbose: false, discord: WEBHOOK, template: "private-abc example.org" }, a => {
  wrong(a, 1);
  assert.ok(has(a, "EVENT failed-attempt count 1"));
  assert.ok(!a.logs.join("\n").includes("private-abc") && !a.logs.join("\n").includes("example.org"), a.logs.join("\n"));
}));
check("log: bare hostnames in diagnostics are removed", () => run({ verbose: false }, a => {
  a.logProbe("diagnostic example.org unavailable");
  assert.ok(!a.logs.join("\n").includes("example.org"), a.logs.join("\n"));
}));
check("log: short webhook secret in a bridge exception is not logged", () => run({ verbose: false, discord: WEBHOOK }, a => {
  wrong(a, 1);
  assert.ok(has(a, "discord FAILED:"));
  assert.ok(!a.logs.join("\n").includes("/abc"), a.logs.join("\n"));
}, { flags: { urlThrowsPath: true } }));
check("log: a playing alarm with failed silent override stays an uncapped warning", () => run({ verbose: false, alarm: true, alarmAfter: 1, cooldown: 0 }, a => {
  for (let n = 1; n <= 22; n++) { a.advance(1500); wrong(a, n); }
  assert.strictEqual(a.logs.filter(l => l.includes("silent override FAILED")).length, 22, a.logs.join("\n"));
}, { flags: { overrideCategoryMismatch: true } }));
check("log: a failed torch blink is reported after the initial success", () => run({ verbose: false, torch: true, reactAfter: 1 }, a => {
  wrong(a, 1); assert.ok(has(a, "torch confirmed on"));
  a.tick(); assert.ok(has(a, "torch blink FAILED:"), a.logs.join("\n"));
  assert.strictEqual(a.torch(), 0);
}, { flags: { failBlinkOnce: true } }));
check("log: separate slow-poll episodes each get a warning", () => run({ verbose: false }, a => {
  for (let i = 0; i < 5; i++) { a.flags.slow = true; a.tick(); a.flags.slow = false; a.tick(); }
  assert.strictEqual(a.logs.filter(l => l.includes("slow poll:")).length, 5, a.logs.join("\n"));
}));
check("log: rate-dropped lines do not create false repeat notes", () => run({ verbose: false }, a => {
  a.logProbe("diagnostic A"); a.logProbe("diagnostic B"); a.logProbe("diagnostic B");
  a.sw[0](false);
  assert.ok(!has(a, "last line repeated"), a.logs.join("\n"));
  assert.ok(has(a, "suppressed 2 diagnostic lines"), a.logs.join("\n"));
}));
check("log: a pending repeat is flushed after 30 seconds of idle polling", () => run({ verbose: false }, a => {
  a.logProbe("diagnostic idle"); a.logProbe("diagnostic idle"); a.advance(31000); a.tick();
  assert.ok(has(a, "last line repeated x1"), a.logs.join("\n"));
}));
check("log: dropped line counts are summarized during an armed session", () => run({ verbose: false }, a => {
  a.logProbe("diagnostic A"); a.logProbe("diagnostic B"); a.logProbe("diagnostic C");
  a.advance(31000); a.tick();
  assert.ok(has(a, "suppressed 2 diagnostic lines"), a.logs.join("\n"));
  a.sw[0](false);
  assert.strictEqual(a.logs.filter(l => l.includes("suppressed 2 diagnostic lines")).length, 1, a.logs.join("\n"));
}));
check("log: failed verbose-pref reads fall back to quiet and still report errors", () => run({ verbose: false, discord: WEBHOOK }, a => {
  a.flags.verbosePrefThrows = true;
  wrong(a, 1);
  assert.ok(has(a, "verbose setting read FAILED") && has(a, "discord FAILED:"), a.logs.join("\n"));
  assert.strictEqual(a.logs.filter(l => l.includes("verbose setting read FAILED")).length, 1, a.logs.join("\n"));
}, { flags: { noTask: true } }));
check("log: failed URL-pref reads cannot hide detector errors", () => run({ verbose: false }, a => {
  a.flags.ntfyPrefThrows = true; a.flags.countThrows = true; a.tick();
  assert.ok(has(a, "poll cannot read the count") && has(a, "redaction preference read FAILED"), a.logs.join("\n"));
  a.tick(); assert.strictEqual(a.logs.filter(l => l.includes("redaction preference read FAILED")).length, 1, a.logs.join("\n"));
}));
check("log: turning verbose on flushes the prior quiet repeat before the new line", () => run({ verbose: false }, a => {
  a.logProbe("diagnostic A"); a.logProbe("diagnostic A");
  a.advance(1100); a.P.verbose = true; a.logProbe("diagnostic B");
  const note = a.logs.findIndex(l => l.includes("last line repeated x1")), b = a.logs.findIndex(l => l.includes("diagnostic B"));
  assert.ok(note >= 0 && b > note, a.logs.join("\n"));
  a.P.verbose = false; a.advance(31000); a.tick(); a.logProbe("diagnostic C"); a.sw[0](false);
  assert.strictEqual(a.logs.filter(l => l.includes("last line repeated x1")).length, 1, a.logs.join("\n"));
}));
check("log: expected keypad absence stays bounded in quiet mode", () => run({ verbose: false, dance: true, cooldown: 0 }, a => {
  for (let n = 1; n <= 25; n++) { a.advance(100); wrong(a, n); }
  assert.ok(a.logs.filter(l => l.includes("no keypad buttons on screen")).length <= 3, a.logs.join("\n"));
}));
check("log: unrecognized alarm selection cannot echo a short webhook token", () => run({ verbose: false, webhook: "https://example.com/abc", alarmSound: "abc" }, a => {
  a.P.testAlarm = true; a.pr[0]();
  assert.ok(has(a, "unknown alarm selection"), a.logs.join("\n"));
  assert.ok(!a.logs.join("\n").includes("(abc)"), a.logs.join("\n"));
}));
check("log: haptic callback exceptions are visible without changing pulses", () => run({ verbose: false, haptic: true }, a => {
  wrong(a, 1); a.flush();
  assert.strictEqual(a.logs.filter(l => l.includes("haptic pulse FAILED:")).length, 3, a.logs.join("\n"));
}, { flags: { hapticThrows: true } }));
check("log: audio stop and category restoration errors are visible", () => run({ verbose: false, alarm: true, alarmAfter: 1 }, a => {
  wrong(a, 1); a.flags.playerStopThrows = true; a.flags.categoryRestoreThrows = true; a.sw[0](false);
  assert.ok(has(a, "alarm stop FAILED:") && has(a, "audio category restore FAILED:"), a.logs.join("\n"));
}));
check("log: keybag metadata read failures are visible", () => {
  run({ verbose: false }, a => { wrong(a, 1); assert.ok(has(a, "blocked-state read FAILED:"), a.logs.join("\n")); }, { flags: { blockedThrows: true } });
  run({ verbose: false }, a => { assert.ok(has(a, "max-attempts read FAILED:"), a.logs.join("\n")); }, { flags: { maxThrows: true } });
});
check("log: failed cleanup of UI effects is visible", () => {
  const brokenLayer = { removeAnimationForKey_: () => { throw Error("remove failed"); }, addAnimation_forKey_: () => {} };
  const b = { class: () => "SBUIPasscodeNumberPadButton", layer: () => brokenLayer };
  run({ verbose: false, dance: true }, a => { wrong(a, 1); a.sw[0](false); assert.ok(has(a, "dance cleanup FAILED:"), a.logs.join("\n")); }, { views: { SBUIPasscodeNumberPadButton: [b] } });
});
check("log: a torch stop-timer failure is visible", () => run({ verbose: false, torch: true, torchSeconds: 1 }, a => {
  wrong(a, 1); a.flags.afterThrows = true; for (let i = 0; i < 4; i++) a.tick();
  assert.ok(has(a, "torch stop timer FAILED:"), a.logs.join("\n"));
}));
check("log: a dropped intervening line breaks the repeat run", () => run({ verbose: false }, a => {
  a.logProbe("diagnostic A"); a.logProbe("diagnostic B"); a.logProbe("diagnostic A"); a.sw[0](false);
  assert.ok(!has(a, "last line repeated"), a.logs.join("\n"));
  assert.ok(has(a, "suppressed 2 diagnostic lines"), a.logs.join("\n"));
}));
check("log: non-finite counts report a detector outage, once per episode", () => run({ verbose: false }, a => {
  a.setCount(NaN); a.tick(); a.tick();
  assert.strictEqual(a.logs.filter(l => l.includes("non-finite count")).length, 1, a.logs.join("\n"));
  a.setCount(0); a.tick(); a.setCount(NaN); a.tick();
  assert.strictEqual(a.logs.filter(l => l.includes("non-finite count")).length, 2, a.logs.join("\n"));
}));
check("log: non-finite count at start is reported", () => run({ verbose: false }, a => {
  assert.ok(has(a, "detector unavailable: non-finite count"), a.logs.join("\n"));
}, { flags: { nanOnStart: true } }));
console.log("all " + passed + " passed");
