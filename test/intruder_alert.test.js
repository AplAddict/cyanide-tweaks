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
    assert.ok(logs.includes("cannot run network completion handlers"), logs);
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

check("icon dance is time-capped and targets the icon controller", () => {
    const ctx = boot({ iaWiggle: true, iaWiggleSeconds: 9999, iaTestOnApply: true });
    assert.ok(ctx.IA.effects.get("iconwiggle").maxSeconds === 60, "effect cap missing");
    const iconPtr = global.__heap.put({ cls: "SBIconController", responds: ["sharedInstance"], handlers: {} });
    global.__classes.SBIconController = { __ptr: iconPtr };
    const before = global.calls.length;
    const direct = ctx.IA.effects.get("iconwiggle").run({}, { seconds: 9999 }, {});
    assert.strictEqual(direct.detail, "no icon list view");
    assert.ok(global.calls.slice(before).some(c => c.sel === "sharedInstance" && c.receiver === iconPtr));
    assert.ok(global.calls.filter(c => c.timeout).every(c => c.timeout <= 60000));
});

check("secrets never reach the log even when a channel fails", () => {
    boot({ iaTelegramToken: "123456:ABCDEFghijklmnopqrstuvwxyz0123456789", iaTelegramChat: "42", iaTestOnApply: true });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(!logs.includes("ABCDEFghijklmnopqrstuvwxyz"), logs);
});

check("settings injected as lexical globals (let/const) are still read", () => {
    boot({ __lexical: true, iaPopup: true, iaFlash: true, iaPollMs: 500 });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("effects on: popup, flash"), logs);
    assert.ok(global.calls.some(c => c.timer && c.timer.ms === 500), logs);
    assert.ok(/settings read 3\/34/.test(logs), logs);
});

check("log lists raw switch values without exposing text settings", () => {
    boot({ iaPopup: true, iaDiscordUrl: "https://discord.com/api/webhooks/1/SECRETTOKEN" });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(/switches: .*Popup=true:boolean/.test(logs), logs);
    assert.ok(!logs.includes("SECRETTOKEN"), logs);
});

check("armed log shows which effects were loaded from settings", () => {
    boot({ iaPopup: true, iaFlash: true, iaWiggle: true });
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("effects on: popup, flash, iconwiggle"), logs);
});

check("effect failures are visible in the log", () => {
    const ctx = boot({ iaPopup: true });
    ctx.IA.effects.get("popup").run = () => ({ ok: false, detail: "no window" });
    ctx.IA.engine.testFire();
    const logs = global.calls.filter(c => c.log).map(c => c.log).join("\n");
    assert.ok(logs.includes("effect popup failed: no window"), logs);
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
    assert.ok(params.length <= 36, "too many settings: " + params.length);
    for (const p of params) assert.ok([...p[2]].length <= (p[0].endsWith("slider") ? 12 : 24), "label too long for the row: " + p[2]);
    for (const p of params) if (p[0].endsWith("slider")) assert.ok(/^\d+-\d+$/.test(p[4]), "slider without range: " + p[2]);
    assert.ok(!/@param: number/.test(SCRIPT), "number params render as a 0-1 slider on device");
});

const failed = results.filter(r => r.startsWith("FAIL"));
console.log(results.join("\n"));
console.log(failed.length ? "\n" + failed.length + " FAILED" : "\nall " + results.length + " passed");
process.exit(failed.length ? 1 : 0);
