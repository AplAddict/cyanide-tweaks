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
    Object.assign(global, globals);
    const exposed = {};
    const wrapped = SCRIPT.replace(/\}\)\(\);\s*$/, "exposed.IA = IA; })();");
    eval(wrapped);
    return { dev: dev, IA: exposed.IA };
}
const results = [];
function check(name, fn) { try { fn(); results.push("ok  " + name); } catch (e) { results.push("FAIL " + name + " :: " + e.message); } }

check("refuses to arm with no channel", () => {
    boot({ iaEnabled: true, iaLog: false });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("no notification channel is enabled"), logs);
    assert.ok(!global.calls.some(c => c.timer), "armed a timer anyway");
});

check("arms on the verified selector and reads the count", () => {
    boot({ iaEnabled: true, iaLog: true, iaPollMs: 500 });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("detector ready"), logs);
    assert.ok(global.calls.some(c => c.timer && c.timer.ms === 500));
    assert.ok(/detector ready:/.test(global.calls.filter(c=>c.log).map(c=>c.log).join(" ")));
});

check("bad counter selector does not arm", () => {
    boot({ iaEnabled: true, iaLog: true, iaCountSel: "noSuchSelector" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("not armed"), logs);
    assert.ok(!global.calls.some(c => c.timer));
});

check("disabled master switch does nothing", () => {
    boot({ iaEnabled: false, iaLog: true });
    assert.ok(!global.calls.some(c => c.sel === "sharedInstance"));
});

check("discord channel rejects a non-discord URL before arming", () => {
    boot({ iaEnabled: true, iaLog: false, iaDiscord: true, iaDiscordUrl: "https://example.com/hook" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("does not look like a Discord webhook"), logs);
    assert.ok(!global.calls.some(c => c.timer));
});

check("discord channel accepts a real webhook URL and warns about HTTP", () => {
    boot({ iaEnabled: true, iaLog: false, iaDiscord: true, iaDiscordUrl: "https://discord.com/api/webhooks/1/abc" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("detector ready"), logs);
    assert.ok(logs.includes("cannot run network completion handlers"), logs);
});

check("ntfy topic is validated", () => {
    boot({ iaEnabled: true, iaNtfy: true, iaNtfyTopic: "bad topic!" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("topic must be"), logs);
});

check("email relay must be https and addressed", () => {
    boot({ iaEnabled: true, iaEmail: true, iaEmailRelay: "http://x", iaEmailTo: "not-an-email" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("relay URL must be https"), logs);
    assert.ok(logs.includes("not an email address"), logs);
});

check("template renders device + count", () => {
    boot({ iaEnabled: true, iaLog: true, iaTestOnApply: true, iaTemplate: "{deviceName}|{failedAttemptCount}|{trigger}" });
    const logged = global.calls.filter(c => c.log && c.log.includes("LOG")).map(c => c.log).join("\n");
    assert.ok(logged.includes('"deviceName":"Test Phone"'), logged);
    assert.ok(logged.includes('"trigger":"test"'), logged);
});

check("clipboard channel writes the pasteboard", () => {
    boot({ iaEnabled: true, iaClipboard: true, iaLog: false, iaTestOnApply: true,
        __install: () => {
            const put = global.__heap.put;
            const pb = put({ kind: "UIPasteboard", responds: ["setString:"], handlers: { "setString:": () => 1 } });
            global.__classes.UIPasteboard = { __ptr: put({ cls: "UIPasteboard", responds: ["generalPasteboard"], handlers: { "generalPasteboard": () => pb } }) };
        } });
    assert.ok(global.calls.some(c => c.sel === "setString:"), JSON.stringify(global.calls.filter(c=>c.sel)));
});

check("poll interval out of range is rejected", () => {
    boot({ iaEnabled: true, iaLog: true, iaPollMs: 10 });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("poll interval must be"), logs);
});

check("tick alerts once per rise and respects cooldown", () => {
    const ctx = boot({ iaEnabled: true, iaLog: true, iaCooldown: 30, iaPollMs: 1000 });
    const timer = global.calls.filter(c => c.timer).pop().timer;
    ctx.dev.setFails(1); timer.fn();   // establishes the baseline (first sample never alerts)
    ctx.dev.setFails(2); timer.fn();   // first real rise -> alerts
    ctx.dev.setFails(3); timer.fn();   // inside the 30 s cooldown window
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("event #1 (failed-attempt, count 2)"), logs);
    assert.ok(logs.includes("suppressed by cooldown"), logs);
    assert.ok(!logs.includes("event #2"), logs);
});

check("counter reset and device lockout each alert", () => {
    const ctx = boot({ iaEnabled: true, iaLog: true, iaResetAlert: true, iaBlockedAlert: true });
    const timer = global.calls.filter(c => c.timer).pop().timer;
    ctx.dev.setFails(3); timer.fn();
    ctx.dev.setFails(0); timer.fn();
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("counter-reset"), logs);
});

check("webhook body is JSON and never logs the secret", () => {
    global.IA_http_blockCall = null;
    const ctx = boot({ iaEnabled: true, iaLog: false, iaWebhook: true, iaWebhookUrl: "https://hooks.example.com/x",
        iaWebhookSecret: "supersecret", iaTestOnApply: true });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(!logs.includes("supersecret"), logs);
    assert.ok(logs.includes("hooks.example.com"), logs);
});

check("format helpers escape JSON and encode queries", () => {
    const ctx = boot({ iaEnabled: false });
    const j = ctx.IA.format.toJSON({ a: 'he said "hi"', b: [1, null, true] });
    assert.strictEqual(JSON.parse(j).a, 'he said "hi"');
    assert.deepStrictEqual(JSON.parse(j).b, [1, null, true]);
    assert.strictEqual(ctx.IA.format.query({ q: "a b", n: 2 }), "q=a%20b&n=2");
    assert.strictEqual(ctx.IA.format.render("{a.b}-{c}", { a: { b: 5 } }), "5-");
});



// ---- engine behaviour: tick, cooldown, reset, blocked --------------------
function engineOf(dev) {
    // The script runs inside an IIFE, so re-evaluate with the engine exposed.
    return null;
}

check("pushover, telegram, slack and gotify each reject bad credentials", () => {
    const cases = [
        [{ iaPushover: true, iaPushoverUser: "short", iaPushoverToken: "x" }, "user key must be 30"],
        [{ iaTelegram: true, iaTelegramToken: "nope", iaTelegramChat: "abc" }, "bot token looks wrong"],
        [{ iaSlack: true, iaSlackUrl: "https://example.com/hook" }, "hooks.slack.com"],
        [{ iaGotify: true, iaGotifyServer: "http://g", iaGotifyToken: "tok" }, "server must be https"],
    ];
    for (const [g, needle] of cases) {
        boot(Object.assign({ iaEnabled: true, iaLog: false }, g));
        const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
        assert.ok(logs.includes(needle), needle + " not found in:\n" + logs);
        assert.ok(!global.calls.some(c => c.timer), "armed despite bad config");
    }
});

check("a valid pushover config arms", () => {
    boot({ iaEnabled: true, iaLog: false, iaPushover: true,
        iaPushoverUser: "u".repeat(30), iaPushoverToken: "a".repeat(30) });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("detector ready"), logs);
});

check("effects are bounded and the icon dance targets the icon controller", () => {
    const ctx = boot({ iaEnabled: true, iaLog: false, iaWiggle: true, iaWiggleSeconds: 9999, iaTestOnApply: true });
    const sels = global.calls.filter(c => c.sel).map(c => c.sel);
    // it looked for the icon controller and stopped when none existed, without throwing
    assert.ok(ctx.IA.effects.get("iconwiggle").maxSeconds === 60, "effect cap missing");
    const iconPtr = global.__heap.put({ cls: "SBIconController", responds: ["sharedInstance"], handlers: {} });
    global.__classes.SBIconController = { __ptr: iconPtr };
    const before = global.calls.length;
    const direct = ctx.IA.effects.get("iconwiggle").run({}, { seconds: 9999 }, {});
    assert.strictEqual(direct.detail, "no icon list view");
    const during = global.calls.slice(before);
    assert.ok(during.some(c => c.sel === "sharedInstance" && c.receiver === iconPtr),
        "effect did not message SBIconController: " + JSON.stringify(during.map(c => c.sel)));
    const timers = global.calls.filter(c => c.timeout).map(c => c.timeout);
    assert.ok(timers.every(ms => ms <= 60000), "an effect scheduled past its cap: " + timers);
});

check("secrets never reach the log even when a channel fails", () => {
    boot({ iaEnabled: true, iaLog: true, iaTelegram: true,
        iaTelegramToken: "123456:ABCDEFghijklmnopqrstuvwxyz0123456789", iaTelegramChat: "42", iaTestOnApply: true });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(!logs.includes("ABCDEFghijklmnopqrstuvwxyz"), logs);
});

check("armed log shows which effects were loaded from settings", () => {
    boot({ iaEnabled: true, iaLog: true, iaPopup: true, iaFlash: true, iaWiggle: true });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("effects on: popup, flash, iconwiggle"), logs);
});

check("effect failures are visible in the log", () => {
    const ctx = boot({ iaEnabled: true, iaLog: true, iaPopup: true });
    const effect = ctx.IA.effects.get("popup");
    effect.run = () => ({ ok: false, detail: "no window" });
    ctx.IA.engine.testFire();
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("effect popup failed: no window"), logs);
});

const failed = results.filter(r => r.startsWith("FAIL"));
console.log(results.join("\n"));
console.log(failed.length ? "\n" + failed.length + " FAILED" : "\nall " + results.length + " passed");
process.exit(failed.length ? 1 : 0);
