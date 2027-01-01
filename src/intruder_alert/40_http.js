// 40_http.js — HTTP without blocks. Owner: HTTP lane.
//
// Cyanide 2.0.12's r_msg2 cannot pass blocks, so NSURLSession completion handlers are out.
// NSURLConnection sendSynchronousRequest:returningResponse:error: takes only object
// pointers, so it can be called with r_msg2. Limits, stated plainly:
//  - it is deprecated; if the selector is missing the request fails and says so;
//  - the request timeout cannot be set (needs a double), so an unreachable host can hold the
//    call for the system default (60 s);
//  - we pass no NSURLResponse out-pointer, so the HTTP status is unknown. Success means the
//    server returned a body; the first characters of it are logged so errors are visible.

IA.http.available = function () {
    var c = IA.util.cls("NSURLConnection");
    return IA.util.isPtr(c) && IA.util.responds(c, "sendSynchronousRequest:returningResponse:error:")
        && IA.util.isPtr(IA.util.cls("NSMutableURLRequest")) && IA.util.isPtr(IA.util.cls("NSURL"));
};

function buildRequest(req) {
    var url = IA.util.clsMsg("NSURL", "URLWithString:", IA.util.ns(req.url));
    if (!IA.util.isPtr(url)) return { err: "could not parse URL" };
    var r = IA.util.msg(IA.util.msg(IA.util.cls("NSMutableURLRequest"), "alloc"), "initWithURL:", url);
    if (!IA.util.isPtr(r)) return { err: "could not create request" };
    IA.util.msg(r, "setHTTPMethod:", IA.util.ns(req.method || "POST"));
    var hs = req.headers || {};
    for (var k in hs) if (Object.prototype.hasOwnProperty.call(hs, k)) IA.util.msg(r, "setValue:forHTTPHeaderField:", IA.util.ns(hs[k]), IA.util.ns(k));
    if (req.body) {
        var data = IA.util.msg(IA.util.ns(req.body), "dataUsingEncoding:", 4);   // NSUTF8StringEncoding
        if (!IA.util.isPtr(data)) return { err: "could not encode body" };
        IA.util.msg(r, "setHTTPBody:", data);
    }
    return { request: r };
}

// request: {method, url, headers:{name:value}, body:string}
// callback(err, {status, body}) runs before request() returns. status is always 0 (unknown).
IA.http.request = function (req, callback) {
    if (!IA.http.available()) {
        callback("HTTP unavailable: NSURLConnection.sendSynchronousRequest is missing in SpringBoard", null);
        return;
    }
    var b = buildRequest(req);
    if (b.err) { callback(b.err, null); return; }
    var data = IA.util.msg(IA.util.cls("NSURLConnection"), "sendSynchronousRequest:returningResponse:error:", b.request, 0, 0);
    if (!IA.util.isPtr(data)) { callback("no response (network error or timeout)", null); return; }
    var text = "";
    var s = IA.util.msg(IA.util.msg(IA.util.cls("NSString"), "alloc"), "initWithData:encoding:", data, 4);
    if (IA.util.isPtr(s)) text = IA.util.str(s, 60);
    callback(null, { status: 0, body: text });
};

// Synchronous: the returned result is the real outcome.
// req.expect (optional) is a regexp the body must match for success.
IA.http.send = function (req, label) {
    var out = { ok: false, detail: "no result" };
    IA.http.request(req, function (err, res) {
        var host = IA.util.host(req.url);
        if (err) { out = { ok: false, detail: err + " (" + host + ")" }; return; }
        var body = String(res.body || "");
        var shown = body.replace(/[\r\n]+/g, " ");
        if (req.expect && !req.expect.test(body)) out = { ok: false, detail: "unexpected reply from " + host + ": " + (shown || "(empty)") };
        else out = { ok: true, detail: "server replied from " + host + " (status unread): " + (shown || "(empty body)") };
    });
    if (!out.ok) IA.util.say(label + " failed: " + out.detail);
    else IA.util.say(label + " " + out.detail);
    return out;
};
