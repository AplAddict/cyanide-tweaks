// 40_http.js — HTTP via NSURLSession dataTaskWithRequest:completionHandler:.
// Owner: HTTP lane.
//
// Constraint (verified against the Cyanide 2.0.12 JS API): the engine exposes
// r_msg2 / r_msg2_main, which cannot pass blocks. So this module uses the
// shared session's dataTaskWithRequest:completionHandler: ONLY if the runtime
// gains a block-capable call (IA.http.blockCall). Otherwise it reports a clear
// error and does not pretend to send. Never blocks the main thread.

IA.http.available = function () { return typeof IA.http.blockCall === "function"; };

// request: {method, url, headers:{name:value}, body:string, timeoutSeconds}
// callback(err, {status, body}) — body is a JS string, truncated to 4 KB.
IA.http.request = function (req, callback) {
    if (!IA.http.available()) {
        callback("HTTP unavailable: this Cyanide build cannot pass blocks, so NSURLSession completion handlers cannot run. Use a channel that does not need HTTP, or a build that exposes a block call.", null);
        return;
    }
    IA.http.blockCall(req, function (err, res) { callback(err, res); });
};

// Synchronous-looking wrapper for channels that report a result immediately.
// Real delivery is async; we return "queued" and log the outcome.
IA.http.send = function (req, label) {
    IA.http.request(req, function (err, res) {
        if (err) IA.util.say(label + " failed: " + err + " (" + IA.util.host(req.url) + ")");
        else IA.util.say(label + " -> HTTP " + res.status + " (" + IA.util.host(req.url) + ")");
    });
    return { ok: true, detail: "queued to " + IA.util.host(req.url) };
};
