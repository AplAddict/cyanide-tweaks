// Mock-runtime tests for the jinsb port. They check logic only; nothing here proves device behaviour.
const fs = require("fs"), assert = require("assert");
const SRC = fs.readFileSync(__dirname + "/../jinsb/source/tweaks/IntruderAlert/tweak.js", "utf8");
let passed = 0;
function run(prefs, scenario, extra) {
  extra = extra || {};
  const logs = [], calls = [], timers = [], http = [];
  let count = 0, now = 1798823000000, torch = 0, category = "AVAudioSessionCategorySoloAmbient";
  const sw = [], pr = [], anims = [];
  const P = Object.assign({ enabled: true, test: false, template: "{deviceName}: {failedAttemptCount} wrong", alertAfter: 1, resetAlert: true, cooldown: 30, reactAfter: 1, haptic: false, torch: false, torchSeconds: 3, alarm: false, alarmAfter: 3, alarmSeconds: 10, override: true, alarmFile: "", dance: false, danceSeconds: 2, location: false, clipboard: false, discord: "", ntfy: "", webhook: "" }, prefs);
  const fakeDate = Date; global.Date = class extends fakeDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
  const obj = (name, m) => new Proxy({}, { get: (t, k) => k === "toString" ? () => name : (...a) => { calls.push(name + "." + String(k)); return m && k in m ? m[k](...a) : obj(name + "." + String(k)); } });
  const kbState = { failedAttemptCount: () => count, permanentlyBlocked: () => false };
  const classes = {
    SBFMobileKeyBag: { sharedInstance: () => obj("kb", { state: () => obj("st", kbState), maxUnlockAttempts: () => 10 }) },
    UIDevice: { currentDevice: () => obj("dev", { name: () => "ZiPhone" }) },
    NSMutableURLRequest: { requestWithURL_: (u) => obj("req", { setHTTPBody_: (b) => { http.push({ url: u, body: b }); } }) },
    NSURL: { URLWithString_: (s) => s, fileURLWithPath_: (s) => s },
    NSString: { stringWithString_: (s) => ({ dataUsingEncoding_: () => s }) },
    NSURLSession: { sharedSession: () => obj("sess") },
    NSFileManager: { defaultManager: () => ({ fileExistsAtPath_: (p) => p.endsWith("alarm.caf") }) },
    AVAudioSession: { sharedInstance: () => ({ category: () => category, setCategory_error_: (c) => { category = c; }, setActive_error_: () => true }) },
    AVAudioPlayer: { alloc: () => ({ initWithContentsOfURL_error_: (u) => obj("player", { play: () => true }) }) },
    AVCaptureDevice: { defaultDeviceWithMediaType_: () => obj("torch", { hasTorch: () => true, setTorchMode_: (m) => { torch = m; }, torchMode: () => torch }) },
    UINotificationFeedbackGenerator: { new: () => obj("haptic") },
    UIPasteboard: { generalPasteboard: () => obj("pb") },
    CAKeyframeAnimation: { animationWithKeyPath_: (k) => { const a = { k, vals: null, setValues_(v) { a.vals = v; }, setDuration_() {}, setRepeatCount_() {}, setAdditive_() {} }; anims.push(a); return a; } },
    CLLocationManager: extra.noLoc ? undefined : { new: () => obj("mgr", { authorizationStatus: () => 3, location: () => extra.fix ? obj("loc", { coordinate: () => extra.fix, horizontalAccuracy: () => 12 }) : null }) }
  };
  const env = {
    cls: (n) => classes[n] || null, pref: (k) => P[k], log: (s) => logs.push(s), device: { model: "iPhone", system: "iOS 27.0.1" },
    every: (s, f) => { const t = { s, f, live: true }; timers.push(t); return () => { t.live = false; }; },
    after: (s, f) => { timers.push({ s, f, live: true, once: true }); },
    views: (n) => (extra.views || {})[n] || [],
    onSwitch: (f) => sw.push(f), onPrefs: (f) => pr.push(f)
  };
  new Function(...Object.keys(env), SRC)(...Object.values(env));
  const api = { anims, logs, calls, http, P, setCount: (n) => { count = n; }, tick: () => { timers.filter(t => t.live && !t.once).forEach(t => t.f()); }, advance: (ms) => { now += ms; }, flush: () => { let n = 0; while (n++ < 200) { const t = timers.find(t => t.live && t.once); if (!t) break; t.live = false; t.f(); } }, torch: () => torch, category: () => category, sw, timers };
  try { scenario(api); } finally { global.Date = fakeDate; }
  return api;
}
function check(name, f) { try { f(); passed++; } catch (e) { console.log("FAIL " + name + "\n  " + e.stack.split("\n").slice(0, 4).join("\n  ")); process.exitCode = 1; } }
const has = (a, s) => a.logs.some(l => l.includes(s));

check("arms and polls once a second", () => run({}, a => { assert.ok(has(a, "armed")); assert.strictEqual(a.timers.filter(t => t.live && !t.once)[0].s, 1); }));
check("no timers when disabled", () => run({ enabled: false }, a => { assert.ok(has(a, "disabled in settings")); assert.strictEqual(a.timers.length, 0); }));
check("wrong attempt fires an event and a reset alerts", () => run({}, a => { a.setCount(1); a.tick(); assert.ok(has(a, "EVENT failed-attempt count 1")); a.advance(40000); a.setCount(0); a.tick(); assert.ok(has(a, "EVENT counter-reset")); }));
check("cooldown suppresses but the threshold attempt gets through", () => run({ alarmAfter: 3, alarm: true, cooldown: 600 }, a => {
  a.setCount(1); a.tick(); a.advance(1000); a.setCount(2); a.tick(); assert.ok(has(a, "suppressed by cooldown"));
  a.advance(1000); a.setCount(3); a.tick(); assert.ok(has(a, "effect alarm:"), a.logs.join("\n"));
}));
check("discord card is ASCII JSON with an embed", () => run({ discord: "https://discord.com/api/webhooks/1/abc" }, a => {
  a.setCount(1); a.tick(); const b = a.http[0].body; assert.ok(/^[\x20-\x7e]*$/.test(b), b);
  const e = JSON.parse(b).embeds[0]; assert.strictEqual(e.color, 15021915); assert.strictEqual(e.title, "\uD83D\uDEA8 Wrong passcode attempt");
  assert.strictEqual(e.fields[1].value, "1 of 10"); assert.ok(a.calls.includes("sess.dataTaskWithRequest_".replace("sess", "sess.sharedSession").slice(5)) || a.calls.some(c => c.includes("dataTaskWithRequest_")));
}));
check("discord card is cut to Discord's embed limits, no split emoji", () => run({ discord: "https://discord.com/api/webhooks/1/abc", template: "a".repeat(4094) + "\uD83D\uDE00".repeat(50) }, a => {
  a.setCount(1); a.tick(); const b = a.http[0].body; assert.ok(/^[\x20-\x7e]*$/.test(b), "non-ASCII on the wire");
  const card = JSON.parse(b), e = card.embeds[0], lone = s => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
  assert.strictEqual(e.description.length, 4095); assert.ok(e.description.endsWith("\u2026") && !lone(e.description));
  assert.ok(e.title.length <= 256 && e.footer.text.length <= 2048 && card.username.length <= 80 && e.fields.length <= 25 && Number.isInteger(e.color));
  for (const f of e.fields) assert.ok(f.name.length > 0 && f.name.length <= 256 && f.value.length > 0 && f.value.length <= 1024);
  assert.ok(e.title.length + e.description.length + e.footer.text.length + e.fields.reduce((n, f) => n + f.name.length + f.value.length, 0) <= 6000);
  assert.ok(!isNaN(Date.parse(e.timestamp)));
}));
check("a normal discord message passes through unchanged", () => run({ discord: "https://discord.com/api/webhooks/1/abc" }, a => {
  a.setCount(1); a.tick(); assert.strictEqual(JSON.parse(a.http[0].body).embeds[0].description, "ZiPhone: 1 wrong");
}));
check("a non-Discord URL is refused, not sent", () => run({ discord: "https://example.com/x" }, a => { a.setCount(1); a.tick(); assert.strictEqual(a.http.length, 0); assert.ok(has(a, "not a Discord webhook URL")); }));
check("ntfy and webhook send", () => run({ ntfy: "https://ntfy.sh/t", webhook: "https://example.com/h" }, a => { a.setCount(1); a.tick(); assert.strictEqual(a.http.length, 2); }));
check("alarm overrides the silent category and restores it", () => run({ alarm: true, alarmAfter: 1, alarmSeconds: 5 }, a => {
  a.setCount(1); a.tick(); assert.ok(has(a, "silent switch overridden"), a.logs.join("\n")); assert.strictEqual(a.category(), "AVAudioSessionCategoryPlayback");
  a.flush(); assert.strictEqual(a.category(), "AVAudioSessionCategorySoloAmbient");
}));
check("torch ends confirmed off", () => run({ torch: true, torchSeconds: 2 }, a => {
  a.setCount(1); a.tick(); assert.ok(has(a, "torch confirmed on")); for (let i = 0; i < 12; i++) a.tick(); a.flush(); assert.strictEqual(a.torch(), 0);
}));
check("reset never triggers reactions", () => run({ haptic: true, torch: true, alarm: true }, a => { a.setCount(2); a.tick(); a.advance(60000); a.logs.length = 0; a.setCount(0); a.tick(); assert.ok(!has(a, "effect")); }));
check("test alert on start reports without a wrong attempt", () => run({ test: true, haptic: true }, a => { assert.ok(has(a, "EVENT test")); assert.ok(has(a, "effect haptic")); }));
check("switching off stops the poll", () => run({}, a => { a.sw[0](false); a.setCount(1); a.tick(); assert.ok(!has(a, "EVENT")); }));
const btn = (cn) => { const layers = []; return { class: () => cn, layer: () => ({ addAnimation_forKey_: (a, k) => layers.push(k) }), layers }; };
const pad = (n) => Array.from({ length: n }, () => btn("SBUIPasscodeNumberPadButton"));
check("dance animates every digit button on a wrong attempt", () => { const b = pad(10); run({ dance: true }, a => { a.setCount(1); a.tick(); assert.ok(has(a, "animated 10 digit buttons")); assert.strictEqual(a.anims.length, 30); assert.ok(b.every(x => x.layers.join() === "ia.x,ia.y,ia.r")); assert.ok(a.anims.every(n => n.vals[n.vals.length - 1] === 0)); }, { views: { UIControl: b } }); });
check("dance with no keypad on screen logs the passcode views it did find", () => run({ dance: true }, a => { a.setCount(1); a.tick(); assert.ok(has(a, "no keypad buttons on screen")); assert.ok(has(a, "SBUIPasscodeLockNumberPad")); }, { views: { UIView: [btn("SBUIPasscodeLockNumberPad"), btn("UILabel")] } }));
check("dance is off by default and polls faster only when on", () => { run({}, a => { a.setCount(1); a.tick(); assert.ok(!has(a, "effect dance")); assert.strictEqual(a.timers[0].s, 1); }, { views: { UIControl: pad(10) } }); run({ dance: true }, a => assert.strictEqual(a.timers[0].s, 0.4)); });
check("location follow-up is sent once a fix arrives", () => run({ location: true, discord: "https://discord.com/api/webhooks/1/abc" }, a => {
  a.setCount(1); a.tick(); assert.ok(has(a, "effect location: updating")); const before = a.http.length; a.flush();
  assert.ok(has(a, "location fix 25.5,-80.25")); assert.strictEqual(a.http.length, before + 1);
  const e = JSON.parse(a.http[a.http.length - 1].body).embeds[0]; assert.ok(e.description.includes("maps.google.com/?q=25.5,-80.25")); assert.strictEqual(e.color, 10181046);
}, { fix: [25.5, -80.25] }));
check("location says so when no fix ever arrives, and when the class is missing", () => { run({ location: true }, a => { a.setCount(1); a.tick(); a.flush(); assert.ok(has(a, "no fix after 12s")); }, {}); run({ location: true }, a => { a.setCount(1); a.tick(); assert.ok(has(a, "CLLocationManager missing")); }, { noLoc: true }); });
check("location is off by default", () => run({}, a => { a.setCount(1); a.tick(); assert.ok(!has(a, "location")); }, { fix: [1, 2] }));
console.log("all " + passed + " passed");
