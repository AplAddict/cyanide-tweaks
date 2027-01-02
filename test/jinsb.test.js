// Mock-runtime tests for the jinsb port. They check logic and the calling conventions of jinsb's resident.js
// (plain JS values for NSString/NSNumber, handles for other objects, struct -> array, the `with` scope of a tweak);
// nothing here proves device behaviour.
const fs = require("fs"), assert = require("assert"), crypto = require("crypto");
const ROOT = __dirname + "/..";
const SRC = fs.readFileSync(ROOT + "/jinsb/source/tweaks/IntruderAlert/tweak.js", "utf8");
let passed = 0;
const DEFAULTS = { enabled: true, test: false, template: "{deviceName}: {failedAttemptCount} wrong", alertAfter: 1, resetAlert: true, cooldown: 30, reactAfter: 1, haptic: false, torch: false, torchSeconds: 3, alarm: false, alarmAfter: 3, alarmSeconds: 10, override: true, alarmFile: "", dance: false, danceSeconds: 2, location: false, clipboard: false, discord: "", ntfy: "", webhook: "" };
const WEBHOOK = "https://discord.com/api/webhooks/1/abc";

function run(prefs, scenario, extra) {
  extra = extra || {};
  const logs = [], calls = [], timers = [], http = [], errors = [], anims = [], viewQ = [];
  const flags = Object.assign({}, extra.flags);
  const reads = { count: 0, max: 0, blocked: 0 }, torchStat = { locks: 0, unlocks: 0, sets: 0 };
  let count = 0, now = 1798823000000, torch = 0, locked = false, category = "AVAudioSessionCategorySoloAmbient", eventAttempts = 0;
  const sw = [], pr = [];
  const P = Object.assign({}, DEFAULTS, prefs);
  if (extra.intBools) for (const k of Object.keys(P)) if (typeof P[k] === "boolean") P[k] = P[k] ? 1 : 0;      // jinsb boxes a default switch as int
  const fakeDate = Date; global.Date = class extends fakeDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
  const obj = (name, m) => new Proxy({}, { get: (t, k) => k === "toString" ? () => name : (...a) => { calls.push(name + "." + String(k)); return m && k in m ? m[k](...a) : obj(name + "." + String(k)); } });
  const kbState = {
    failedAttemptCount: () => { reads.count++; if (flags.countThrows) throw new Error("no method failedAttemptCount"); if (flags.slow) now += 250; return count; },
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
    NSURLSession: { sharedSession: () => ({ dataTaskWithRequest_: () => { calls.push("NSURLSession.dataTaskWithRequest_"); return flags.noTask ? null : obj("task"); } }) },
    UIApplication: { sharedApplication: () => ({ openURL_options_completionHandler_: (u, o, c) => { calls.push("open " + u.url); assert.strictEqual(c, null); } }) },
    NSFileManager: { defaultManager: () => ({ fileExistsAtPath_: (p) => p.endsWith("alarm.caf") }) },
    AVAudioSession: { sharedInstance: () => ({ category: () => category, setCategory_error_: (c) => { category = c; return true; }, setActive_error_: (a) => { assert.strictEqual(typeof a, "boolean"); if (flags.activeThrows) throw new Error("no method setActive"); return true; } }) },
    AVAudioPlayer: { alloc: () => ({ initWithContentsOfURL_error_: () => flags.playerNil ? null : obj("player", { play: () => !flags.playFalse }) }) },
    AVCaptureDevice: { defaultDeviceWithMediaType_: (t) => { assert.strictEqual(t, "vide"); return obj("torch", {
      hasTorch: () => true, isTorchAvailable: () => !flags.torchUnavailable, isTorchModeSupported_: () => true,
      lockForConfiguration_: () => { torchStat.locks++; if (flags.lockFail) return false; locked = true; return true; },
      unlockForConfiguration: () => { torchStat.unlocks++; locked = false; },
      setTorchMode_: (m) => { if (!locked) throw new Error("NSGenericException: torch needs lockForConfiguration"); if (flags.setThrows) throw new Error("NSInvalidArgumentException"); torchStat.sets++; torch = m; },
      torchMode: () => torch }); } },
    UINotificationFeedbackGenerator: { new: () => obj("haptic") },
    UIPasteboard: { generalPasteboard: () => obj("pb") },
    CAKeyframeAnimation: { animationWithKeyPath_: (k) => { const a = { k, vals: null, additive: null, setValues_(v) { a.vals = v; }, setDuration_() {}, setRepeatCount_() {}, setAdditive_(v) { a.additive = v; } }; anims.push(a); return a; } },
    CLLocationManager: extra.noLoc ? undefined : (() => {
      const mgr = (auth, fix, tag) => obj("mgr" + tag, { authorizationStatus: () => auth(), location: () => (auth() === 3 || auth() === 4) && fix ? obj("loc", { coordinate: () => fix, horizontalAccuracy: () => 12, timestamp: () => extra.fixAge === undefined ? null : new Date(now - extra.fixAge * 1000) }) : null,
        requestWhenInUseAuthorization: () => { if (flags.requestThrows) throw new Error("no method requestWhenInUseAuthorization"); } });
      const defAuth = flags.auth === undefined ? 3 : flags.auth;
      return { new: () => { calls.push("CLLocationManager.new"); return mgr(() => defAuth, extra.fix, ""); }, alloc: () => ({ initWithEffectiveBundleIdentifier_: (b) => { calls.push("effective " + b); if (flags.effThrows) throw new Error("no method"); return mgr(() => flags.effAuth === undefined ? 0 : flags.effAuth, extra.effFix, "-eff"); } }) };
    })()
  };
  if (extra.lateLoc) { const late = classes.CLLocationManager; delete classes.CLLocationManager; classes.NSBundle = { bundleWithPath_: (p) => { calls.push("bundle " + p); return { load: () => { classes.CLLocationManager = late; return true; } }; } }; }
  const env = {
    cls: (n) => classes[n] || null, pref: (k) => P[k] === undefined ? null : P[k],
    log: (s) => { if (s.includes("EVENT")) { eventAttempts++; if (flags.logThrowsOnce) { flags.logThrowsOnce = false; throw new Error("boom"); } } logs.push(s); },
    device: { model: "iPhone18,2", system: extra.system || "27.0.1" },
    post: () => calls.push("darwin-post"),
    every: (s, f) => { const t = { s, f, live: true }; timers.push(t); return () => { t.live = false; }; },
    after: (s, f) => { timers.push({ s, f, live: true, once: true }); },
    views: (n) => { viewQ.push(n); return (extra.views || {})[n] || []; },
    onSwitch: (f) => sw.push(f), onPrefs: (f) => pr.push(f)
  };
  // the scope of a tweak in resident.js: its own variables, the jinsb functions, and every name the real global does not have
  const scope = new Proxy(Object.create(null), {
    has: (t, k) => typeof k === "string" && k !== "__code" && (k in t || k in env || !(k in globalThis)),
    get: (t, k) => typeof k !== "string" ? undefined : k in t ? t[k] : env[k], set: (t, k, v) => { t[k] = v; return true; } });
  new Function("__scope", "with (__scope) {" + SRC + "\n}")(scope);
  const live = () => timers.filter(t => t.live && !t.once);
  const api = { anims, logs, calls, http, P, errors, viewQ, flags, reads, torchStat, timers, sw, pr, live,
    eventAttempts: () => eventAttempts, setCount: (n) => { count = n; },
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
check("wrong attempt fires an event and a reset alerts", () => run({}, a => { wrong(a); assert.ok(has(a, "EVENT failed-attempt count 1")); a.advance(40000); a.setCount(0); a.tick(); assert.ok(has(a, "EVENT counter-reset")); }));
check("cooldown suppresses but the threshold attempt gets through", () => run({ alarmAfter: 3, alarm: true, cooldown: 600 }, a => {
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
check("test alert on start reports without a wrong attempt", () => run({ test: true, haptic: true }, a => { assert.ok(has(a, "EVENT test")); assert.ok(has(a, "effect haptic")); }));
check("switching off stops the poll", () => run({}, a => { a.sw[0](false); wrong(a); assert.ok(!has(a, "EVENT")); }));
const btn = (cn) => { const layers = []; return { class: () => cn, layer: () => ({ addAnimation_forKey_: (a, k) => layers.push(k) }), layers }; };
const pad = (n, cn) => Array.from({ length: n }, () => btn(cn || "SBUIPasscodeNumberPadButton"));
check("dance animates every digit button on a wrong attempt", () => { const b = pad(10); run({ dance: true }, a => { wrong(a); assert.ok(has(a, "animated 10 digit buttons")); assert.strictEqual(a.anims.length, 30); assert.ok(b.every(x => x.layers.join() === "ia.x,ia.y,ia.r")); assert.ok(a.anims.every(n => n.vals[n.vals.length - 1] === 0)); }, { views: { UIControl: b } }); });
check("dance with no keypad on screen logs the passcode views it did find", () => run({ dance: true }, a => { wrong(a); assert.ok(has(a, "no keypad buttons on screen")); assert.ok(has(a, "SBUIPasscodeLockNumberPad")); }, { views: { UIView: [btn("SBUIPasscodeLockNumberPad"), btn("UILabel")] } }));
check("dance is off by default and polls faster only when on", () => { run({}, a => { wrong(a); assert.ok(!has(a, "effect dance")); assert.strictEqual(a.timers[0].s, 1); }, { views: { UIControl: pad(10) } }); run({ dance: true }, a => assert.strictEqual(a.timers[0].s, 0.4)); });
check("location follow-up is sent once a fix arrives", () => run({ location: true, discord: WEBHOOK }, a => {
  wrong(a); assert.ok(has(a, "effect location: updating")); const before = a.http.length; a.flush();
  assert.ok(has(a, "location fix 25.50,-80.25")); assert.strictEqual(a.http.length, before + 1);
  const e = JSON.parse(a.http[a.http.length - 1].body).embeds[0]; assert.ok(e.description.includes("maps.google.com/?q=25.5,-80.25")); assert.strictEqual(e.color, 10181046);
}, { fix: [25.5, -80.25] }));
check("location says so when no fix ever arrives, and when the class is missing", () => { run({ location: true }, a => { wrong(a); a.flush(); assert.ok(has(a, "no fix after 12s")); }, {}); run({ location: true }, a => { wrong(a); assert.ok(has(a, "CLLocationManager missing")); }, { noLoc: true }); });
check("location is off by default", () => run({}, a => { wrong(a); assert.ok(!has(a, "location")); }, { fix: [1, 2] }));

// ---- defects found by auditing against resident.js (1.1.1) ----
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
check("2 a slow keybag read is reported at most three times", () => run({}, a => { for (let i = 0; i < 8; i++) a.tick(); assert.strictEqual(a.logs.filter(l => l.includes("slow poll")).length, 3); }, { flags: { slow: true } }));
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
check("3 an error inside fire() does not make the same attempt fire on every poll", () => run({}, a => {
  wrong(a); assert.strictEqual(a.errors.length, 1); a.tick(); a.tick(); assert.strictEqual(a.eventAttempts(), 1);
}, { flags: { logThrowsOnce: true } }));
check("4 a player that cannot open or play puts the audio category back", () => { for (const flags of [{ playerNil: true }, { playFalse: true }]) run({ alarm: true, alarmAfter: 1 }, a => {
  wrong(a); assert.ok(has(a, "effect alarm:"), a.logs.join("\n")); assert.ok(has(a, "silent switch overridden")); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient", JSON.stringify(flags));
}, { flags }); });
check("4 the audio session gets real booleans and the play length is restored on stop", () => run({ alarm: true, alarmAfter: 1 }, a => { wrong(a); assert.strictEqual(a.category(), "AVAudioSessionCategoryPlayback"); a.flush(); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient"); }));
check("5 a failed camera lock never reaches setTorchMode (it raises in SpringBoard)", () => run({ torch: true }, a => {
  wrong(a); assert.ok(has(a, "effect torch FAILED: Error: could not lock"), a.logs.join("\n")); assert.strictEqual(a.torchStat.sets, 0); assert.strictEqual(a.errors.length, 0);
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
check("7 a keypad class the tweak does not know is still found through UIControl", () => run({ dance: true }, a => { wrong(a); assert.ok(a.viewQ.includes("UIControl")); assert.ok(has(a, "animated 3 digit buttons")); }, { views: { UIControl: [...pad(3, "SBUIPasscodeLockNumberPadButton"), btn("UIButton")] } }));
check("8 the reset alert only follows an alert that was sent", () => run({ alertAfter: 3 }, a => {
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
check("11 a framework that is not loaded yet is loaded once before giving up on its class", () => run({ location: true }, a => {
  wrong(a); assert.ok(a.calls.some(c => c.includes("AVFoundation") || c.includes("CoreLocation.framework")), a.calls.join("\n")); assert.ok(has(a, "effect location: updating"), a.logs.join("\n"));
}, { lateLoc: true }));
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
check("15 location: an unauthorized manager tries the request and a manager for another bundle, and logs each", () => run({ location: true, discord: WEBHOOK }, a => {
  wrong(a); assert.ok(has(a, "effect location: updating (authorization 0; requestWhenInUseAuthorization -> 0; manager for com.apple.Maps -> 3)"), a.logs.join("\n"));
  assert.ok(a.calls.includes("mgr.requestWhenInUseAuthorization")); assert.ok(a.calls.includes("effective com.apple.Maps")); assert.ok(a.calls.includes("mgr-eff.startUpdatingLocation")); assert.ok(!a.calls.includes("mgr.startUpdatingLocation"));
  const n = a.http.length; a.flush(); assert.ok(has(a, "location fix 1.50,2.50")); assert.strictEqual(a.http.length, n + 1);
}, { fix: null, effFix: [1.5, 2.5], flags: { auth: 0, effAuth: 3 } }));
check("15 location: nothing authorizes, the log says which status and that it is not authorized", () => run({ location: true }, a => {
  wrong(a); assert.ok(has(a, "authorization 0; requestWhenInUseAuthorization -> 0; manager for com.apple.Maps -> 0")); a.flush(); assert.ok(has(a, "no fix after 12s (authorization 0, not authorized)"), a.logs.join("\n"));
}, { fix: [1, 2], flags: { auth: 0, effAuth: 0 } }));
check("15 location: missing private methods are caught and logged", () => run({ location: true }, a => {
  wrong(a); assert.ok(has(a, "request failed: Error: no method requestWhenInUseAuthorization")); assert.ok(has(a, "effective bundle failed")); assert.strictEqual(a.errors.length, 0);
}, { flags: { auth: 0, requestThrows: true, effThrows: true } }));
check("15 location: an authorized manager is used as is", () => run({ location: true }, a => { wrong(a); assert.ok(has(a, "updating (authorization 3)")); assert.ok(!a.calls.includes("mgr.requestWhenInUseAuthorization")); a.flush(); assert.ok(has(a, "location fix 5.00,6.00")); }, { fix: [5, 6] }));
check("16 an enabled effect that waits for its threshold says so", () => run({ alarm: true, alarmAfter: 3, haptic: true, reactAfter: 1 }, a => {
  wrong(a, 1); assert.ok(has(a, "effect alarm skipped: waits for attempt 3 (now 1)"), a.logs.join("\n")); assert.ok(!has(a, "effect haptic skipped"));
  a.advance(1000); wrong(a, 2); assert.ok(has(a, "effect alarm skipped: waits for attempt 3 (now 2)")); assert.ok(has(a, "effect haptic:") && !has(a, "effect haptic skipped"), "reactions are not held back by the cooldown");
  a.advance(1000); wrong(a, 3); assert.ok(has(a, "effect alarm:")); assert.strictEqual(a.logs.filter(l => l.includes("effect alarm skipped")).length, 2);
}));
check("16 disabled effects and the test alert never log a skip", () => run({ test: true }, a => { assert.ok(!has(a, "skipped")); wrong(a); assert.ok(!has(a, "skipped")); }));
check("16 below every threshold the log says so instead of blaming the cooldown", () => run({ alertAfter: 2, reactAfter: 2, alarmAfter: 3 }, a => { wrong(a, 1); assert.ok(has(a, "no threshold reached (count 1)")); }));
check("17 the dance happens on every quick wrong attempt, not only the first", () => run({ dance: true, cooldown: 600 }, a => { const b = []; wrong(a, 1); a.advance(2000); a.logs.length = 0; wrong(a, 2); assert.ok(has(a, "effect dance:")); assert.ok(has(a, "channels skipped: cooldown")); }, { views: { SBGlassPasscodeNumberPadButton: Array.from({ length: 10 }, () => ({ class: () => "SBGlassPasscodeNumberPadButton", layer: () => ({ addAnimation_forKey_() {} }) })) } }));
// ---- audit of 1.1.2: safety, secrets, bounds (tests written before the fixes) ----
const SECRETS = { discord: "https://discord.com/api/webhooks/123456789/TOKENSECRET", ntfy: "https://ntfy.sh/NTFYTOPICSECRET", webhook: "https://example.com/hook/HOOKSECRET?k=QUERYSECRET" };
const FRAGMENTS = ["TOKENSECRET", "NTFYTOPICSECRET", "HOOKSECRET", "QUERYSECRET", "123456789"];
const leaks = a => FRAGMENTS.filter(f => a.logs.join("\n").includes(f));
check("18 a full run with every channel, location, errors and a URL in the template never logs a secret fragment", () => {
  for (const flags of [{}, { urlThrows: true }, { urlThrowsPath: true }, { noData: true }, { noTask: true }]) {
    run(Object.assign({ location: true, clipboard: true, template: "see " + SECRETS.discord + " {failedAttemptCount}" }, SECRETS), a => {
      wrong(a); a.flush(); a.advance(60000); a.setCount(0); a.tick(); assert.ok(a.logs.length > 3);
      assert.deepStrictEqual(leaks(a), [], JSON.stringify(flags) + "\n" + a.logs.join("\n"));
    }, { fix: [25.123456, -80.654321], flags });
  }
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
  run({ alarm: true, alarmAfter: 1, alarmSeconds: -4 }, a => { wrong(a); assert.ok(has(a, "for 1s;"), a.logs.join("\n")); });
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
  run({ haptic: true, torch: true, dance: true, alarm: true, alarmAfter: 1, location: true, discord: WEBHOOK }, a => {
    wrong(a); assert.strictEqual(a.category(), "AVAudioSessionCategoryPlayback"); const sent = a.http.length;
    a.sw[0](false);
    assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient"); assert.ok(a.calls.includes("player.stop")); assert.strictEqual(a.torch(), 0);
    assert.ok(a.calls.includes("mgr.stopUpdatingLocation")); assert.ok(["ia.x", "ia.y", "ia.r"].every(k => removed.includes(k)), removed.join());
    a.tick(); assert.strictEqual(a.live().length, 0, "no repeating timer may survive");
    const pulses = a.calls.filter(c => c === "haptic.notificationOccurred_").length; a.flush();
    assert.strictEqual(a.calls.filter(c => c === "haptic.notificationOccurred_").length, pulses, "queued haptic pulses must not fire after switch-off");
    assert.strictEqual(a.http.length, sent, "the location follow-up must not send after switch-off"); assert.strictEqual(a.torch(), 0);
  }, { views: { SBGlassPasscodeNumberPadButton: b }, fix: [1, 2] });
});
check("23 a later alert switched on again works after a switch-off", () => run({ discord: WEBHOOK }, a => { a.sw[0](false); a.sw[0](true); assert.strictEqual(a.live().length, 1); wrong(a, 1); assert.strictEqual(a.http.length, 1); }));
check("24 a failure while opening the audio session puts the category back", () => run({ alarm: true, alarmAfter: 1 }, a => {
  wrong(a); assert.ok(has(a, "effect alarm FAILED"), a.logs.join("\n")); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient");
}, { flags: { activeThrows: true } }));
check("25 the log holds a rounded location (2 decimals), the message to the channels the exact one", () => run({ location: true, discord: WEBHOOK }, a => {
  wrong(a); a.flush(); assert.ok(has(a, "location fix 25.12,-80.65"), a.logs.join("\n")); assert.ok(!a.logs.join("\n").includes("123456") && !a.logs.join("\n").includes("654321"));
  assert.ok(JSON.parse(a.http[a.http.length - 1].body).embeds[0].description.includes("25.123456,-80.654321"));
}, { fix: [25.123456, -80.654321] }));
check("26 a cached fix from long ago is not sent as the current location", () => run({ location: true, discord: WEBHOOK }, a => {
  wrong(a); const n = a.http.length; a.flush(); assert.strictEqual(a.http.length, n); assert.ok(has(a, "no fix after 12s"));
}, { fix: [1, 2], fixAge: 3600 }));
check("26 a fresh fix (or one whose age cannot be read) is sent", () => { run({ location: true }, a => { wrong(a); a.flush(); assert.ok(has(a, "location fix 1.00,2.00")); }, { fix: [1, 2], fixAge: 5 }); run({ location: true }, a => { wrong(a); a.flush(); assert.ok(has(a, "location fix 1.00,2.00")); }, { fix: [1, 2] }); });
check("26 every lookup uses a new location manager; two quick alerts give one follow-up", () => run({ location: true, discord: WEBHOOK, cooldown: 0 }, a => {
  wrong(a, 1); a.advance(1000); wrong(a, 2); const n = a.http.length; a.flush();
  assert.strictEqual(a.calls.filter(c => c === "CLLocationManager.new").length, 2); assert.strictEqual(a.http.length, n + 1, "one location message, not two");
}, { fix: [1, 2] }));
console.log("all " + passed + " passed");
