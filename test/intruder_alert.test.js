"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const SCRIPT = fs.readFileSync(path.join(__dirname, "..", "tweaks", "intruder_alert.js"), "utf8");

function boot(globals, deviceOpts) {
    for (const k of Object.keys(global)) if (["r_class","r_sel","r_nsstr","r_responds","r_msg2","r_msg2_main","log","setInterval","clearInterval","setTimeout","calls","__heap"].includes(k) || k.startsWith("ia")) delete global[k];
    delete require.cache[require.resolve("./mock_runtime.js")];
    require("./mock_runtime.js");
    const dev = global.__heap.makeDevice(deviceOpts);
    if (globals && globals.__install) globals.__install();
    const lexical = globals && globals.__lexical;
    const vars = Object.assign({}, globals); delete vars.__install; delete vars.__lexical;
    let prefix = "";
    if (lexical) for (const k of Object.keys(vars)) prefix += "let " + k + " = " + JSON.stringify(vars[k]) + ";\n";
    else Object.assign(global, vars);
    const exposed = {};
    const wrapped = SCRIPT.replace(/\}\)\(\);\s*$/, "exposed.IA = IA; })();");
    eval(prefix + wrapped);
    return { dev: dev, IA: exposed.IA };
}
const results = [];
function check(name, fn) { try { fn(); results.push("ok  " + name); } catch (e) { results.push("FAIL " + name + " :: " + e.message); } }

check("arms with defaults: log channel only, no settings touched", () => {
    boot({});
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("detector ready"), logs);
    assert.ok(logs.includes("channels on: log; effects on: none"), logs);
    assert.ok(global.calls.some(c => c.timer && c.timer.ms === 1000));
});

check("arms on the verified selector and honours the poll interval", () => {
    boot({ iaPollMs: 500 });
    assert.ok(global.calls.some(c => c.timer && c.timer.ms === 500));
});

check("slider values are rounded to whole numbers", () => {
    boot({ iaPollMs: 1000.6, iaCooldown: 29.7 });
    assert.ok(global.calls.some(c => c.timer && c.timer.ms === 1001), JSON.stringify(global.calls.filter(c => c.timer).map(c => c.timer.ms)));
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("cooldown 30s"), logs);
});

check("bad counter selector does not arm", () => {
    boot({ iaCountSel: "noSuchSelector" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("not armed"), logs);
    assert.ok(!global.calls.some(c => c.timer));
});

check("disabled master switch does nothing", () => {
    boot({ iaEnabled: false });
    assert.ok(!global.calls.some(c => c.sel === "sharedInstance"));
});

check("a filled URL turns its channel on; blank channels stay off", () => {
    boot({ iaDiscordUrl: "https://discord.com/api/webhooks/1/abc" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(/channels on: [^;]*discord/.test(logs), logs);
    assert.ok(!/channels on: [^;]*(slack|telegram|ntfy|gotify|pushover|email|webhook)/.test(logs), logs);
});

check("discord channel rejects a non-discord URL before arming", () => {
    boot({ iaDiscordUrl: "https://example.com/hook" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("does not look like a Discord webhook"), logs);
    assert.ok(!global.calls.some(c => c.timer));
});

check("discord channel accepts a real webhook URL and warns about HTTP", () => {
    boot({ iaDiscordUrl: "https://discord.com/api/webhooks/1/abc" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("detector ready"), logs);
    assert.ok(logs.includes("sendSynchronousRequest is missing"), logs);
});

check("ntfy topic is validated and its server defaults to ntfy.sh", () => {
    boot({ iaNtfyTopic: "bad topic!" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("topic must be"), logs);
    const ctx = boot({ iaNtfyTopic: "good-topic" });
    assert.strictEqual(ctx.IA.config.current.channels.ntfy.server, "https://ntfy.sh");
});

check("email relay must be https and addressed", () => {
    boot({ iaEmailRelay: "http://x", iaEmailTo: "not-an-email" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("relay URL must be https"), logs);
    assert.ok(logs.includes("not an email address"), logs);
});

check("webhook header must be 'Name: value'", () => {
    boot({ iaWebhookUrl: "https://hooks.example.com/x", iaWebhookHeader: "no colon here" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("header must look like Name: value"), logs);
});

check("webhook URL token never reaches the log", () => {
    boot({ iaWebhookUrl: "https://hooks.example.com/x/SUPERSECRETTOKEN", iaTestOnApply: true });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(!logs.includes("SUPERSECRETTOKEN"), logs);
    assert.ok(logs.includes("hooks.example.com"), logs);
});

check("template renders device + count", () => {
    boot({ iaTestOnApply: true, iaTemplate: "{deviceName}|{failedAttemptCount}|{trigger}" });
    const logged = global.calls.filter(c => c.log && c.log.includes("LOG")).map(c => c.log).join("\n");
    assert.ok(logged.includes('"deviceName":"Test Phone"'), logged);
    assert.ok(logged.includes('"trigger":"test"'), logged);
});

check("clipboard channel writes the pasteboard", () => {
    boot({ iaClipboard: true, iaTestOnApply: true,
        __install: () => {
            const put = global.__heap.put;
            const pb = put({ kind: "UIPasteboard", responds: ["setString:"], handlers: { "setString:": () => 1 } });
            global.__classes.UIPasteboard = { __ptr: put({ cls: "UIPasteboard", responds: ["generalPasteboard"], handlers: { "generalPasteboard": () => pb } }) };
        } });
    assert.ok(global.calls.some(c => c.sel === "setString:"), JSON.stringify(global.calls.filter(c=>c.sel)));
});

check("poll interval out of range is rejected", () => {
    boot({ iaPollMs: 10 });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("poll interval must be"), logs);
});

check("tick alerts once per rise and respects cooldown", () => {
    const ctx = boot({ iaCooldown: 30, iaPollMs: 1000 });
    const timer = global.calls.filter(c => c.timer).pop().timer;
    ctx.dev.setFails(1); timer.fn();   // baseline
    ctx.dev.setFails(2); timer.fn();   // first rise -> alerts
    ctx.dev.setFails(3); timer.fn();   // inside cooldown
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("event #1 (failed-attempt, count 2)"), logs);
    assert.ok(logs.includes("suppressed by cooldown"), logs);
    assert.ok(!logs.includes("event #2"), logs);
});

check("counter reset alerts", () => {
    const ctx = boot({ iaResetAlert: true });
    const timer = global.calls.filter(c => c.timer).pop().timer;
    ctx.dev.setFails(3); timer.fn();
    ctx.dev.setFails(0); timer.fn();
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("counter-reset"), logs);
});

check("format helpers escape JSON and encode queries", () => {
    const ctx = boot({ iaEnabled: false });
    const j = ctx.IA.format.toJSON({ a: 'he said "hi"', b: [1, null, true] });
    assert.strictEqual(JSON.parse(j).a, 'he said "hi"');
    assert.deepStrictEqual(JSON.parse(j).b, [1, null, true]);
    assert.strictEqual(ctx.IA.format.query({ q: "a b", n: 2 }), "q=a%20b&n=2");
    assert.strictEqual(ctx.IA.format.render("{a.b}-{c}", { a: { b: 5 } }), "5-");
});

check("pushover, telegram, slack and gotify each reject bad credentials", () => {
    const cases = [
        [{ iaPushoverUser: "short", iaPushoverToken: "x" }, "user key must be 30"],
        [{ iaTelegramToken: "nope", iaTelegramChat: "abc" }, "bot token looks wrong"],
        [{ iaSlackUrl: "https://example.com/hook" }, "hooks.slack.com"],
        [{ iaGotifyServer: "http://g", iaGotifyToken: "tok" }, "server must be https"],
    ];
    for (const [g, needle] of cases) {
        boot(g);
        const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
        assert.ok(logs.includes(needle), needle + " not found in:\n" + logs);
        assert.ok(!global.calls.some(c => c.timer), "armed despite bad config");
    }
});

check("a half-filled channel is reported, not silently ignored", () => {
    boot({ iaTelegramToken: "123456:ABCDEFghijklmnopqrstuvwxyz0123456789" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("chat id must be a number"), logs);
});

check("a valid pushover config arms", () => {
    boot({ iaPushoverUser: "u".repeat(30), iaPushoverToken: "a".repeat(30) });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("detector ready"), logs);
});

function installHaptic(opts) {
    opts = opts || {};
    const put = global.__heap.put;
    const gen = put({ kind: "Gen", responds: opts.genResponds || ["prepare", "notificationOccurred:"], handlers: {} });
    const raw = put({ kind: "GenRaw", responds: ["init"], handlers: { "init": () => gen } });
    global.__classes.UINotificationFeedbackGenerator = { __ptr: put({ cls: "UINotificationFeedbackGenerator", responds: ["alloc"], handlers: { "alloc": () => raw } }) };
}
function installTorch(opts) {
    opts = opts || {};
    const put = global.__heap.put;
    const dev = put({ kind: "Cam", responds: opts.responds || ["hasTorch", "lockForConfiguration:", "setTorchMode:", "unlockForConfiguration"],
        handlers: { "hasTorch": () => opts.noTorch ? "0x0" : "0x1", "lockForConfiguration:": () => opts.lockFails ? "0x0" : "0x1" } });
    global.__classes.AVCaptureDevice = { __ptr: put({ cls: "AVCaptureDevice", responds: ["defaultDeviceWithMediaType:"], handlers: { "defaultDeviceWithMediaType:": () => dev } }) };
}

check("haptic reports missing class instead of claiming success", () => {
    const ctx = boot({ iaHaptic: true });
    const r = ctx.IA.effects.get("haptic").run({}, {}, {});
    assert.strictEqual(r.ok, false);
    assert.ok(/missing/.test(r.detail), r.detail);
});

check("haptic sends integer-only pulses, capped at 10", () => {
    const ctx = boot({ iaHaptic: true, __install: installHaptic });
    const before = global.calls.length;
    const r = ctx.IA.effects.get("haptic").run({}, { pulses: 999 }, {});
    assert.strictEqual(r.ok, true, r.detail);
    assert.ok(/10 error pulses/.test(r.detail), r.detail);
    assert.ok(global.calls.some(c => c.sel === "prepare"), JSON.stringify(global.calls.slice(before)));
    assert.strictEqual(global.calls.slice(before).filter(c => c.timeout !== undefined).length, 10);
});

check("haptic refuses a generator that lacks a selector", () => {
    const ctx = boot({ iaHaptic: true, __install: () => installHaptic({ genResponds: ["prepare"] }) });
    const r = ctx.IA.effects.get("haptic").run({}, {}, {});
    assert.strictEqual(r.ok, false);
    assert.ok(r.detail.includes("notificationOccurred:"), r.detail);
});

// Stateful fake camera: torchMode follows setTorchMode: only while configuration is locked.
function fakeTorch(opts) {
    opts = opts || {};
    const st = { mode: 0, locked: false, lockFails: !!opts.lockFails, stuckOn: !!opts.stuckOn, history: [] };
    const put = global.__heap.put;
    const dev = put({ kind: "Cam", responds: ["hasTorch", "lockForConfiguration:", "setTorchMode:", "unlockForConfiguration", "torchMode"], handlers: {
        "hasTorch": () => "0x1",
        "lockForConfiguration:": () => { if (st.lockFails) return "0x0"; st.locked = true; return "0x1"; },
        "setTorchMode:": (m) => { const v = parseInt(m); if (st.locked && !(st.stuckOn && v === 0)) st.mode = v; st.history.push(v); return 0; },
        "unlockForConfiguration": () => { st.locked = false; return 0; },
        "torchMode": () => "0x" + st.mode.toString(16) } });
    global.__classes.AVCaptureDevice = { __ptr: put({ cls: "AVCaptureDevice", responds: ["defaultDeviceWithMediaType:"], handlers: { "defaultDeviceWithMediaType:": () => dev } }) };
    return st;
}
function runTimeouts(from) { global.calls.slice(from).filter(c => c.timeout !== undefined).sort((a, b) => a.timeout - b.timeout).forEach(c => c.fn()); }

check("torch turns on only when read-back confirms, and ends off", () => {
    let st; const ctx = boot({ iaTorch: true, __install: () => { st = fakeTorch(); } });
    const before = global.calls.length;
    const r = ctx.IA.effects.get("torch").run({}, { seconds: 2 }, {});
    assert.strictEqual(r.ok, true, r.detail);
    assert.strictEqual(st.mode, 1);
    runTimeouts(before);
    assert.strictEqual(st.mode, 0, "torch left on: " + st.history.join(","));
});

check("torch fails honestly when the camera will not lock or turn on", () => {
    let st; let ctx = boot({ iaTorch: true, __install: () => { st = fakeTorch({ lockFails: true }); } });
    let r = ctx.IA.effects.get("torch").run({}, {}, {});
    assert.strictEqual(r.ok, false); assert.ok(/read-back mismatch/.test(r.detail), r.detail);
    assert.strictEqual(st.mode, 0);
});

check("a newer torch run or stop() cancels stale callbacks and leaves it off", () => {
    let st; const ctx = boot({ iaTorch: true, __install: () => { st = fakeTorch(); } });
    const t0 = global.calls.length;
    ctx.IA.effects.get("torch").run({}, { seconds: 5 }, {});
    const t1 = global.calls.length;
    ctx.IA.effects.get("torch").stop();
    assert.strictEqual(st.mode, 0);
    runTimeouts(t0);                       // old callbacks fire after stop(): must not relight
    assert.strictEqual(st.mode, 0, st.history.join(","));
    assert.ok(t1 > t0);
});

check("torch cleanup is retried and a stuck light is reported", () => {
    let st; const ctx = boot({ iaTorch: true, __install: () => { st = fakeTorch({ stuckOn: true }); } });
    ctx.IA.effects.get("torch").run({}, {}, {});
    ctx.IA.effects.get("torch").stop();
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("could not confirm the light is off"), logs);
});

check("disarming stops running effects", () => {
    let st; const ctx = boot({ iaTorch: true, __install: () => { st = fakeTorch(); } });
    ctx.IA.effects.get("torch").run({}, {}, {});
    ctx.IA.engine.stop();
    assert.strictEqual(st.mode, 0);
});

function installAlarm(opts) {
    opts = opts || {};
    const put = global.__heap.put;
    const exists = opts.exists || ["/System/Library/Audio/UISounds/alarm.caf"];
    const fm = put({ kind: "FM", responds: ["fileExistsAtPath:"], handlers: { "fileExistsAtPath:": (p) => exists.indexOf(global.__heap.get(p).str) !== -1 ? "0x1" : "0x0" } });
    global.__classes.NSFileManager = { __ptr: put({ cls: "NSFileManager", responds: ["defaultManager"], handlers: { "defaultManager": () => fm } }) };
    global.__classes.NSURL = { __ptr: put({ cls: "NSURL", responds: ["fileURLWithPath:"], handlers: { "fileURLWithPath:": () => put({ kind: "URL" }) } }) };
    const player = put({ kind: "Player", responds: opts.playerResponds || ["prepareToPlay", "setNumberOfLoops:", "play", "stop"],
        handlers: { "play": () => opts.playFails ? "0x0" : "0x1" } });
    const raw = put({ kind: "PlayerRaw", responds: ["initWithContentsOfURL:error:"], handlers: { "initWithContentsOfURL:error:": () => opts.openFails ? 0 : player } });
    global.__classes.AVAudioPlayer = { __ptr: put({ cls: "AVAudioPlayer", responds: ["alloc"], handlers: { "alloc": () => raw } }) };
    const sess = put({ kind: "Sess", responds: ["setCategory:error:", "setActive:error:"], handlers: {} });
    global.__classes.AVAudioSession = { __ptr: put({ cls: "AVAudioSession", responds: ["sharedInstance"], handlers: { "sharedInstance": () => sess } }) };
    if (opts.volume) {
        const vc = put({ kind: "VC", responds: ["increaseVolume"], handlers: {} });
        global.__classes.SBVolumeControl = { __ptr: put({ cls: "SBVolumeControl", responds: ["sharedInstance"], handlers: { "sharedInstance": () => vc } }) };
    }
}
function run(name, ctx, cfg) { return ctx.IA.effects.get(name).run({}, cfg || {}, {}); }

check("alarm fails honestly when no sound file exists", () => {
    const ctx = boot({ iaAlarm: true, __install: () => installAlarm({ exists: [] }) });
    const r = run("alarm", ctx);
    assert.strictEqual(r.ok, false);
    assert.ok(/no sound file/.test(r.detail), r.detail);
});

check("alarm prefers the user's file, plays it, and is time-capped", () => {
    const ctx = boot({ iaAlarm: true, __install: () => installAlarm({ exists: ["/var/mobile/mine.m4a", "/System/Library/Audio/UISounds/alarm.caf"], volume: true }) });
    const before = global.calls.length;
    const r = run("alarm", ctx, { file: "/var/mobile/mine.m4a", seconds: 9999, maxVolume: true });
    assert.strictEqual(r.ok, true, r.detail);
    assert.ok(r.detail.includes("/var/mobile/mine.m4a") && /60s/.test(r.detail), r.detail);
    assert.ok(/system audio session\/volume unchanged/.test(r.detail), r.detail);
    const c = global.calls.slice(before);
    assert.strictEqual(c.filter(k => k.sel === "increaseVolume").length, 0);
    assert.ok(c.some(k => k.sel === "play"));
    assert.ok(c.filter(k => k.timeout !== undefined).every(k => k.timeout <= 60000));
});

check("alarm does not claim success when play fails, and does not stack", () => {
    let ctx = boot({ iaAlarm: true, __install: () => installAlarm({ playFails: true }) });
    let r = run("alarm", ctx);
    assert.strictEqual(r.ok, false); assert.ok(/play returned NO/.test(r.detail), r.detail);
    ctx = boot({ iaAlarm: true, __install: () => installAlarm({ openFails: true }) });
    r = run("alarm", ctx); assert.ok(/could not open/.test(r.detail), r.detail);
    ctx = boot({ iaAlarm: true, __install: () => installAlarm({}) });
    assert.strictEqual(run("alarm", ctx).ok, true);
    assert.ok(/already playing/.test(run("alarm", ctx).detail));
});

check("alarm leaves SpringBoard audio session and device volume alone", () => {
    const ctx = boot({ iaAlarm: true, __install: () => installAlarm({ volume: true }) });
    const before = global.calls.length;
    const r = run("alarm", ctx);
    assert.strictEqual(r.ok, true);
    assert.ok(/system audio session\/volume unchanged/.test(r.detail), r.detail);
    assert.ok(!global.calls.slice(before).some(c => ["increaseVolume", "setCategory:error:", "setActive:error:"].includes(c.sel)));
});

function bootTick(globals) {
    const ctx = boot(globals);
    const timer = global.calls.filter(c => c.timer).pop().timer;
    return { ctx, timer, logs: () => global.calls.filter(c => c.log).map(c => c.log).join("\n") };
}

check("alert threshold: attempts below it are not alerted, the one that reaches it is", () => {
    const { ctx, timer, logs } = bootTick({ iaAlertAfter: 3, iaCooldown: 0 });
    ctx.dev.setFails(0); timer.fn();
    ctx.dev.setFails(1); timer.fn();
    ctx.dev.setFails(2); timer.fn();
    assert.ok(!logs().includes("event #1"), logs());
    assert.ok(logs().includes("below the alert threshold (3)"), logs());
    ctx.dev.setFails(3); timer.fn();
    assert.ok(logs().includes("event #1 (failed-attempt, count 3)"), logs());
});

check("reset alert only follows an alerted streak", () => {
    const { ctx, timer, logs } = bootTick({ iaAlertAfter: 3, iaResetAlert: true });
    ctx.dev.setFails(0); timer.fn();
    ctx.dev.setFails(1); timer.fn();
    ctx.dev.setFails(0); timer.fn();
    assert.ok(!logs().includes("counter-reset"), logs());
});

check("alarm waits for its own threshold, and it gets through the cooldown", () => {
    const { ctx, timer, logs } = bootTick({ iaAlarm: true, iaAlarmAfter: 3, iaCooldown: 30, __install: installAlarm });
    ctx.dev.setFails(0); timer.fn();
    ctx.dev.setFails(1); timer.fn();   // event, alarm waits
    assert.ok(logs().includes("effect alarm waits for attempt 3 (now 1)"), logs());
    ctx.dev.setFails(2); timer.fn();   // inside cooldown
    assert.ok(logs().includes("suppressed by cooldown (2 attempts)"), logs());
    ctx.dev.setFails(3); timer.fn();   // crossing: bypasses cooldown
    assert.ok(/effect alarm returned ok/.test(logs()), logs());
    assert.ok(logs().includes("event #2 (failed-attempt, count 3)"), logs());
});

check("reactions never run on a correct unlock", () => {
    const { ctx, timer, logs } = bootTick({ iaHaptic: true, iaReactAfter: 1, __install: installHaptic });
    ctx.dev.setFails(0); timer.fn();
    ctx.dev.setFails(1); timer.fn();
    ctx.dev.setFails(0); timer.fn();
    assert.ok(logs().includes("effect haptic skipped: counter reset is not an attack"), logs());
});

check("test alert bypasses thresholds", () => {
    const { logs } = bootTick({ iaAlarm: true, iaAlarmAfter: 10, iaTestOnApply: true, __install: installAlarm });
    assert.ok(/effect alarm returned ok/.test(logs()), logs());
});

check("thresholds outside 1-10 refuse to arm", () => {
    boot({ iaAlarmAfter: 0 });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("alarm threshold must be 1-10"), logs);
});


function installHttp(opts) {
    opts = opts || {};
    const put = global.__heap.put;
    const reply = opts.reply;
    const bodyStr = put({ str: reply || "", ...global.__heap.nsStringBehaviour(reply || "") });
    const data = put({ kind: "Data" });
    const strAlloc = put({ kind: "StrRaw", responds: ["initWithData:encoding:"], handlers: { "initWithData:encoding:": () => bodyStr } });
    global.__classes.NSString = { __ptr: put({ cls: "NSString", responds: ["alloc"], handlers: { "alloc": () => strAlloc } }) };
    global.__classes.NSURL = { __ptr: put({ cls: "NSURL", responds: ["URLWithString:"], handlers: { "URLWithString:": () => put({ kind: "URL" }) } }) };
    const req = put({ kind: "Req", responds: ["initWithURL:"], handlers: { "initWithURL:": () => req2 } });
    const req2 = put({ kind: "Req2", responds: ["setHTTPMethod:", "setValue:forHTTPHeaderField:", "setHTTPBody:"], handlers: {} });
    global.__classes.NSMutableURLRequest = { __ptr: put({ cls: "NSMutableURLRequest", responds: ["alloc"], handlers: { "alloc": () => req } }) };
    global.__classes.NSURLConnection = { __ptr: put({ cls: "NSURLConnection", responds: ["sendSynchronousRequest:returningResponse:error:"],
        handlers: { "sendSynchronousRequest:returningResponse:error:": () => opts.noReply ? 0 : data } }) };
}
const DISCORD = "https://discord.com/api/webhooks/1/secrettoken";
const sent = (ctx) => ctx.IA.channels.get("discord").send({ trigger: "test", failedAttemptCount: 0 }, { url: DISCORD }, {});

check("http sends without blocks and appends wait=true for discord", () => {
    const ctx = boot({ __install: () => installHttp({ reply: '{"id":"123"}' }) });
    const before = global.calls.length;
    const r = sent(ctx);
    assert.strictEqual(r.ok, true, r.detail);
    const c = global.calls.slice(before);
    assert.ok(c.some(k => k.sel === "sendSynchronousRequest:returningResponse:error:"));
    assert.ok(c.some(k => k.sel === "setHTTPBody:"));
    assert.ok(c.some(k => k.sel === "URLWithString:" && /webhooks\/1\/secrettoken\?wait=true$/.test(k.args[0])), JSON.stringify(c.filter(k => k.sel === "URLWithString:")));
    assert.ok(!r.detail.includes("secrettoken"));
});

check("http reports failure when the server sends nothing back", () => {
    const ctx = boot({ __install: () => installHttp({ noReply: true }) });
    const r = sent(ctx);
    assert.strictEqual(r.ok, false);
    assert.ok(/no response/.test(r.detail), r.detail);
});

check("http does not call an error reply a success", () => {
    const ctx = boot({ __install: () => installHttp({ reply: '{"message": "Unknown Webhook", "code": 10015}' }) });
    const r = sent(ctx);
    assert.strictEqual(r.ok, false);
    assert.ok(/Unknown Webhook/.test(r.detail), r.detail);
});

check("without NSURLConnection a network channel reports FAIL, never ok", () => {
    const ctx = boot({});
    const r = sent(ctx);
    assert.strictEqual(r.ok, false);
    assert.ok(/missing/.test(r.detail), r.detail);
});

check("secrets never reach the log even when a channel fails", () => {
    boot({ iaTelegramToken: "123456:ABCDEFghijklmnopqrstuvwxyz0123456789", iaTelegramChat: "42", iaTestOnApply: true });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(!logs.includes("ABCDEFghijklmnopqrstuvwxyz"), logs);
});

check("settings injected as lexical globals (let/const) are still read", () => {
    boot({ __lexical: true, iaHaptic: true, iaTorch: true, iaPollMs: 500 });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("effects on: haptic, torch"), logs);
    assert.ok(global.calls.some(c => c.timer && c.timer.ms === 500), logs);
    assert.ok(/settings read 3\/37/.test(logs), logs);
});

check("log lists raw switch values without exposing text settings", () => {
    boot({ iaHaptic: true, iaDiscordUrl: "https://discord.com/api/webhooks/1/SECRETTOKEN" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(/switches: .*Haptic=true:boolean/.test(logs), logs);
    assert.ok(!logs.includes("SECRETTOKEN"), logs);
});

check("armed log shows which effects were loaded from settings", () => {
    boot({ iaHaptic: true, iaTorch: true });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("effects on: haptic, torch"), logs);
});

check("effect failures are visible in the log", () => {
    const ctx = boot({ iaHaptic: true });
    ctx.IA.effects.get("haptic").run = () => ({ ok: false, detail: "no window" });
    ctx.IA.engine.testFire();
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("effect haptic failed: no window"), logs);
});

check("settings list is grouped, ordered, and compact", () => {
    const params = SCRIPT.split("\n").filter(l => l.startsWith("// @param:")).map(l => l.split("|").map(x => x.trim()));
    const labels = params.map(p => p[2]);
    const groups = ["🔧", "🚨", "📋", "🌐", "🧪"];
    let last = -1;
    for (const label of labels) {
        const g = groups.indexOf(label.split(" ")[0]);
        assert.ok(g !== -1, "label without a known group: " + label);
        assert.ok(g >= last, "group out of order at: " + label);
        last = g;
    }
    assert.strictEqual(new Set(labels).size, labels.length, "duplicate labels");
    assert.ok(params.length <= 40, "too many settings: " + params.length);
    for (const p of params) assert.ok([...p[2]].length <= (p[0].endsWith("slider") ? 12 : 24), "label too long for the row: " + p[2]);
    for (const p of params) if (p[0].endsWith("slider")) assert.ok(/^\d+-\d+$/.test(p[4]), "slider without range: " + p[2]);
    assert.ok(!/@param: number/.test(SCRIPT), "number params render as a 0-1 slider on device");
});

const failed = results.filter(r => r.startsWith("FAIL"));
console.log(results.join("\n"));
console.log(failed.length ? "\n" + failed.length + " FAILED" : "\nall " + results.length + " passed");
process.exit(failed.length ? 1 : 0);
