// Intruder Alert for jinsb. Reads SBFMobileKeyBag.state.failedAttemptCount on a timer.
// jinsb hands NSString, NSNumber, NSArray and NSDictionary results over as plain JavaScript values, so no message can be
// chained onto them; only other objects (NSURL, NSData, a view, ...) are handles. Switch settings arrive as true/false or 1/0.
const VERSION = "1.3.1";
let on = true, last = -1, lastFire = 0, escalated = false, streakQueued = false, criticalRetry = 0, retryAt = 0, stopPoll = null, pollEvery = 0, maxAttempts = 0, readFailed = false, slowActive = false, armedKey = "";
const fx = { gen: 0, torch: null, player: null, session: null, prevCat: null, haptic: null, dance: [] };

const bool = k => { const v = pref(k); return v === true || v === 1 || v === "true" || v === "1"; };
// Every slider value is clamped to the range package.json declares (a test keeps the two in step): an out-of-range value
// (a stale setting, a value written by hand) must not start a 10-hour alarm or a cooldown of -5.
const RANGE = { alertAfter: [1, 10], cooldown: [0, 600], reactAfter: [1, 10], torchSeconds: [1, 10], danceSeconds: [1, 6], alarmAfter: [1, 10], alarmSeconds: [1, 60] };
const num = (k, d) => {
  const raw = pref(k), v = Number(raw), n = isFinite(v) && raw !== "" && raw != null ? v : d, r = RANGE[k];
  return r ? Math.min(r[1], Math.max(r[0], n)) : n;
};
const str = k => { const v = pref(k); return v == null ? "" : String(v).trim(); };
// Secrets never reach the log. jinsb's OWN log prints every stored setting at app start (Prefs.m, "[PREFS]"), webhook URLs
// included; nothing in a tweak can change that (see the docs). What this tweak writes is cleaned here: every URL becomes <url>,
// and the pieces of the three configured URLs (token, topic, query values) are removed even when an error text quotes them
// without the scheme.
const urlMasks = {}, redactionPref = { failed: false };
function secretBits() {
  const bits = []; let failed = false;
  for (const k of ["discord", "ntfy", "webhook"]) {
    let u;
    try { u = str(k); urlMasks[k] = u; }
    catch (e) { failed = true; u = urlMasks[k] || ""; }
    if (!u) continue;
    bits.push(u);
    for (const p of u.replace(/^[a-z]+:\/\/[^\/]*/i, "").split(/[\/?&=#]+/)) if (p.length >= 6 && !/^(?:webhooks|thread_id)$/i.test(p)) bits.push(p);
  }
  if (failed && !redactionPref.failed) emit("redaction preference read FAILED; cached masks used");
  redactionPref.failed = failed;
  return bits;
}
const redact = t => {
  let r = String(t).replace(/https?:\/\/\S*/gi, "<url>").replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi, "<host>");
  for (const b of secretBits()) r = r.split(b).join("[REDACTED]");
  return r;
};
// ---------- log ----------
// Quiet by default: state changes, real events (EVENT / channels / effect results) and every error. Per-poll and per-event
// detail goes through vsay() and shows only with the "Verbose log" setting. Outside verbose mode identical consecutive lines are
// folded into one "(repeated xN)" note (flushed when a different line arrives, every 30 s, and when the tweak stops), a tag logs at
// most one line per second and 20 lines per session, then periodic/stop "suppressed" notes. Errors are never hidden or rate-limited.
// A logging failure cannot suppress security dispatch.
const lg = { last: "", repeat: 0, repeatAt: 0, n: {}, at: {}, dropped: {}, droppedAt: 0, noted: {}, verboseReadFailed: false };
const isError = l => /FAILED|cannot read|unavailable|could not|slow poll/i.test(l);
const logTag = l => /^(?:v\d|disabled|disarmed|count changed)/.test(l) ? "state" : /^effect [^:(]+/.test(l) ? /^effect [^:(]+/.exec(l)[0].trim() : /^\w+/.exec(l) ? /^\w+/.exec(l)[0] : "other";
function emit(l) { try { log(clip("[IntruderAlert] " + l, 160)); } catch (e) {} }
function flushRepeat() { if (lg.repeat > 0) { const n = lg.repeat; lg.repeat = 0; emit("(last line repeated x" + n + ")"); lg.last = ""; } }
function flushDropped() {
  for (const k in lg.dropped) if (lg.dropped[k] > 0) { emit("suppressed " + lg.dropped[k] + " " + k + " lines"); lg.dropped[k] = 0; }
  lg.droppedAt = 0;
}
function logFlush() {      // on stop: pending repeats and one summary of what the caps held back
  try {
    flushRepeat();
    flushDropped();
  } catch (e) {}
}
function say(s, verboseOnly, severity) {
  try {
    let verbose = false;
    try { verbose = bool("verbose"); lg.verboseReadFailed = false; }
    catch (e) { if (!lg.verboseReadFailed) emit("verbose setting read FAILED: bridge error (details hidden)"); lg.verboseReadFailed = true; }
    const raw = redact(s), line = clip(raw, 160), err = severity === undefined ? isError(raw) : !!severity, t = Date.now();
    if (verboseOnly && !verbose && !err) return;
    if (verbose && lg.repeat > 0) flushRepeat();  // keep a quiet repeat note attached to its own line across a mode change
    if (!verbose && !err) {
      if (line === lg.last) { lg.repeat++; if (t - lg.repeatAt >= 30000) { flushRepeat(); lg.repeatAt = t; } return; }
      flushRepeat();
    } else if (!verbose) flushRepeat();
    if (!err) {
      const tag = logTag(line);
      if (tag !== "state") {
        const cap = 20, n = lg.n[tag] || 0;
        if (n >= cap) { lg.droppedAt ||= t; lg.dropped[tag] = (lg.dropped[tag] || 0) + 1; lg.last = ""; if (!lg.noted[tag]) { lg.noted[tag] = 1; emit("suppressed further " + tag + " lines (limit " + cap + " per session)"); } return; }
        if (lg.at[tag] !== undefined && t - lg.at[tag] < 1000) { lg.droppedAt ||= t; lg.dropped[tag] = (lg.dropped[tag] || 0) + 1; lg.last = ""; return; }
        lg.n[tag] = n + 1; lg.at[tag] = t;
      }
    }
    lg.last = line; lg.repeatAt = t;
    emit(line);
  } catch (e) {}
}
const vsay = s => say(s, true);
// Exceptions may echo the full URL, including short tokens, or an unrelated secret. Do not log their arbitrary text.
const scrub = e => {
  const name = e && e.name;
  return name === "TypeError" ? "TypeError (details hidden)" : name === "RangeError" ? "RangeError (details hidden)" : "bridge error (details hidden)";
};

// JSON with every non-ASCII character as \uXXXX so emoji survive any string bridge.
const ascii = v => JSON.stringify(v).replace(/[\u007f-\uffff]/g, c => "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4));

// A class that SpringBoard may not have loaded yet: load its framework once.
function need(name, framework) {
  let c = cls(name);
  if (!c && framework) {
    try { const b = cls("NSBundle").bundleWithPath_("/System/Library/Frameworks/" + framework + ".framework"); if (b) b.load(); } catch (e) {}
    c = cls(name);
  }
  return c;
}

// Discord answers 400 to the whole call when an embed limit is exceeded, so cut every text first (UTF-16 units: never undercounts).
const clip = (t, n) => { t = String(t == null ? "" : t); if (t.length <= n) return t; if (n < 1) return ""; let e = n - 1; const c = t.charCodeAt(e - 1); if (c >= 0xD800 && c <= 0xDBFF) e--; return t.slice(0, e) + "\u2026"; };
function fitCard(card) {
  const e = card.embeds[0]; let total = 0;
  card.username = clip(card.username, 80); e.title = clip(e.title, 256); e.fields = e.fields.slice(0, 25);
  for (const f of e.fields) { f.name = clip(f.name, 256) || "-"; f.value = clip(f.value, 1024) || "-"; total += f.name.length + f.value.length; }
  e.footer.text = clip(e.footer.text, 2048); total += e.title.length + e.footer.text.length;
  e.description = clip(e.description, Math.max(0, Math.min(4096, 6000 - total)));
  if (typeof e.timestamp !== "string" || isNaN(Date.parse(e.timestamp))) delete e.timestamp;
  return card;
}

function info() {
  let name = "iPhone";
  try { const n = cls("UIDevice").currentDevice().name(); if (n) name = String(n); } catch (e) {}
  const sys = device && device.system ? String(device.system) : "";      // jinsb gives "27.0.1", without "iOS"
  return { deviceName: name, device: (device && device.model) || "iPhone", os: sys ? (/^\d/.test(sys) ? "iOS " + sys : sys) : "iOS" };
}
function render(t, ev) { return String(t).replace(/\{(\w+)\}/g, (m, k) => ev[k] === undefined || ev[k] === null ? m : String(ev[k])); }

// ---------- channels ----------
// NSData cannot be made from a string with a message (the string is a plain JS value), so the body goes through base64.
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(text) {
  const u = unescape(encodeURIComponent(text)); let out = "";
  for (let i = 0; i < u.length; i += 3) {
    const n = (u.charCodeAt(i) << 16) | ((u.charCodeAt(i + 1) || 0) << 8) | (u.charCodeAt(i + 2) || 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < u.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < u.length ? B64[n & 63] : "=");
  }
  return out;
}
function httpPost(url, body, type, headers) {
  try {
    const u = cls("NSURL").URLWithString_(url);
    if (!u) return "FAILED: not a valid URL";
    const req = cls("NSMutableURLRequest").requestWithURL_(u);
    req.setHTTPMethod_("POST");
    req.setTimeoutInterval_(20);
    req.setValue_forHTTPHeaderField_(type, "Content-Type");
    for (const k in (headers || {})) req.setValue_forHTTPHeaderField_(headers[k], k);
    const data = cls("NSData").alloc().initWithBase64EncodedString_options_(base64(body), 0);
    if (!data) return "FAILED: could not build the request body";
    req.setHTTPBody_(data);
    const task = cls("NSURLSession").sharedSession().dataTaskWithRequest_(req);      // no completion block can be passed from a script
    if (!task) return "FAILED: no task";
    task.resume();
    return "queued (delivery is not confirmed here)";
  } catch (e) { return "FAILED: " + scrub(e); }
}
const KINDS = {
  "failed-attempt": { title: "\uD83D\uDEA8 Wrong passcode attempt", color: 15021915 },
  "device-blocked": { title: "\u26D4 Device locked out", color: 16098851 },
  "counter-reset": { title: "\u2705 Phone unlocked, counter reset", color: 3066993 }
};
function discordCard(ev, text) {
  const k = KINDS[ev.trigger] || { title: "Intruder Alert", color: 9807270 };
  const when = Math.floor(Date.parse(ev.time) / 1000) || Math.floor(Date.now() / 1000);
  return { username: "Intruder Alert", embeds: [{ title: k.title, description: text, color: k.color, timestamp: ev.time,
    fields: [
      { name: "Device", value: ev.deviceName + "\n" + ev.os, inline: true },
      { name: "Wrong attempts", value: ev.failedAttemptCount + (ev.maxAttempts ? " of " + ev.maxAttempts : ""), inline: true },
      { name: "When", value: "<t:" + when + ":T>\n<t:" + when + ":R>", inline: true }],
    footer: { text: "IZIP Intruder Alert v" + VERSION + " \u00B7 " + ev.trigger } }] };
}
const HTTPS = /^https:\/\/[^\/\s?#]+(?:[\/?#]\S*)?$/;      // https only: alert carries the device name; URL needs a host and no spaces
const DISCORD = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\//;
function sendChannels(ev, text) {
  const out = [];
  const d = str("discord");
  if (d) out.push("discord " + (DISCORD.test(d) ? httpPost(d, ascii(fitCard(discordCard(ev, text))), "application/json") : "FAILED: not a Discord webhook URL"));
  const n = str("ntfy");
  if (n) out.push("ntfy " + (HTTPS.test(n) ? httpPost(n, clip(text, 1000), "text/plain; charset=utf-8", { Title: "Intruder Alert", Priority: "high", Tags: "rotating_light" }) : "FAILED: needs an https URL"));
  const w = str("webhook");
  if (w) out.push("webhook " + (HTTPS.test(w) ? httpPost(w, ascii(Object.assign({ text: text }, ev)), "application/json") : "FAILED: needs an https URL"));
  if (bool("clipboard")) {
    try { cls("UIPasteboard").generalPasteboard().setString_(text); out.push("clipboard set"); } catch (e) { out.push("clipboard FAILED: " + scrub(e)); }
  }
  // queued: a network task was created and resumed. With no network channel configured nothing can fail, so it counts as handled.
  const networkQueued = out.some(s => /^(discord|ntfy|webhook) queued \(/.test(s));
  return { status: out, networkQueued, handled: networkQueued || !out.some(s => /^(discord|ntfy|webhook) /.test(s)) };
}

// ---------- effects ----------
function haptic() {
  const g = cls("UINotificationFeedbackGenerator").new(); fx.haptic = g; g.prepare();
  for (let i = 0; i < 3; i++) after(i * 0.4, () => { if (on) try { g.notificationOccurred_(2); } catch (e) { say("haptic pulse FAILED: " + scrub(e), false, true); } });
  return "3 error pulses queued (feel it to confirm)";
}
// setTorchMode: raises an Objective-C exception when the device is not locked, so the lock result is checked first.
function torchSet(dev, mode) {
  if (!dev.lockForConfiguration_(0)) throw new Error("could not lock the camera device");
  try { dev.setTorchMode_(mode); } finally { dev.unlockForConfiguration(); }
  return Number(dev.torchMode()) === mode;
}
function torchOff() {
  fx.gen++;
  const dev = fx.torch; if (!dev) return;
  for (let i = 0; i < 3; i++) { try { if (torchSet(dev, 0)) return; } catch (e) {} }
  say("torch: could not confirm the light is off");
}
function torch(secs) {
  const C = need("AVCaptureDevice", "AVFoundation");
  const dev = C && C.defaultDeviceWithMediaType_("vide");
  if (!dev) return "no camera device";
  if (!dev.hasTorch()) return "device reports no torch";
  if (!dev.isTorchAvailable() || !dev.isTorchModeSupported_(1)) return "torch is not available right now";
  torchOff(); fx.torch = dev; const gen = ++fx.gen;
  try { if (!torchSet(dev, 1)) { torchOff(); return "could not turn the torch on (read-back mismatch)"; } }
  catch (e) { torchOff(); throw e; }
  const n = Math.max(1, Math.round(secs / 0.3)); let i = 0;
  let stop;
  try {
    stop = every(0.3, () => {
      if (fx.gen !== gen) { stop(); return; }
      i++;
      try { torchSet(dev, i % 2 === 0 ? 1 : 0); } catch (e) { say("torch blink FAILED: " + scrub(e), false, true); stop(); torchOff(); return; }
      if (i >= n) { stop(); try { after(0.4, () => { if (fx.gen === gen) torchOff(); }); } catch (e) { say("torch stop timer FAILED: " + scrub(e), false, true); torchOff(); } }
    });
  } catch (e) { torchOff(); throw e; }
  return "torch confirmed on (read back), blinking for " + secs + "s";
}
function alarmStop() {
  try { if (fx.player) { fx.player.stop(); } } catch (e) { say("alarm stop FAILED: " + scrub(e), false, true); }
  fx.player = null; fx.playerKind = null;
  try { if (fx.session && fx.prevCat) fx.session.setCategory_error_(fx.prevCat, 0); } catch (e) { say("audio category restore FAILED: " + scrub(e), false, true); }
  fx.session = null; fx.prevCat = null;
}
const ALARM_PATHS = { "System alarm": "/System/Library/Audio/UISounds/alarm.caf", "Low power tone": "/System/Library/Audio/UISounds/low_power.caf", "Text tone": "/System/Library/Audio/UISounds/sms-received1.caf" };
function alarm(secs, override, kind) {
  alarmStop();
  const selected = str("alarmSound") || "System alarm";
  if (!Object.prototype.hasOwnProperty.call(ALARM_PATHS, selected)) return "unknown alarm selection";
  const path = ALARM_PATHS[selected];
  if (!cls("NSFileManager").defaultManager().fileExistsAtPath_(path)) return "selected sound unavailable: " + selected;
  let note = "silent override off";
  if (override) {
    const S = need("AVAudioSession", "AVFAudio");
    if (!S) note = "silent override unavailable (AVAudioSession class missing)";
    else {
      const s = S.sharedInstance();
      if (!s) note = "silent override unavailable (no shared session)";
      else {
        const prev = s.category(); let now;
        fx.session = s; fx.prevCat = prev ? String(prev) : null;      // remembered before the change: an error half way must still put the category back
        try { s.setCategory_error_("AVAudioSessionCategoryPlayback", 0); s.setActive_error_(true, 0); now = String(s.category()); } catch (e) { alarmStop(); throw e; }
        if (now === "AVAudioSessionCategoryPlayback") note = "silent switch overridden (playback session)";
        else { fx.session = null; fx.prevCat = null; note = "silent override FAILED (category is " + now + ")"; }
      }
    }
  }
  const bail = msg => { alarmStop(); return msg + "; " + note; };      // puts the audio category back
  // Everything after the audio session was changed runs under one rollback guard (class lookup, allocation, init, playback, timer).
  try {
    const P = need("AVAudioPlayer", "AVFAudio");
    if (!P) return bail("AVAudioPlayer class missing");
    const p = P.alloc().initWithContentsOfURL_error_(cls("NSURL").fileURLWithPath_(path), 0);
    if (!p) return bail("AVAudioPlayer could not open " + path);
    // A timer is best-effort in a script runtime. Bound the player itself too, even if callbacks disappear.
    let duration = 0;
    try { duration = Number(p.duration()); } catch (e) {}
    if (!isFinite(duration) || duration <= 0 || duration > secs) return bail("alarm sound duration exceeds limit or is unknown");
    fx.player = p;
    p.setNumberOfLoops_(Math.min(60, Math.max(0, Math.floor(secs / duration) - 1)));      // floor: native playback never exceeds alarmSeconds
    p.setVolume_(1.0); p.prepareToPlay();
    if (!p.play()) return bail("AVAudioPlayer refused to play " + path);
    fx.playerKind = kind || "intrusion";
    after(secs, () => { if (fx.player === p) alarmStop(); });
    return "playing " + path + " for " + secs + "s; " + note + " (media volume still applies)";
  } catch (e) { alarmStop(); throw e; }
}

// The keypad digits jump around: a Core Animation shake on each digit button (presentation only, it removes itself).
// Only known, device-observed digit buttons are allowed. Never animate a broad UIControl/passcode match.
// SBGlassPasscodeNumberPadButton is the class seen on the iOS 27.0.1 device (1.1.0 log); the others are older/other layouts.
const PAD_BUTTONS = ["SBGlassPasscodeNumberPadButton", "TPNumberPadButton", "SBUIPasscodeNumberPadButton"];
function padButtons() {
  for (const c of PAD_BUTTONS) { const l = views(c); if (l.length) return { list: l, what: "digit buttons" }; }
  return { list: [] };
}
const DANCE_KEYS = ["ia.x", "ia.y", "ia.r"];
function danceStop() { const l = fx.dance; fx.dance = []; for (const layer of l) for (const k of DANCE_KEYS) { try { layer.removeAnimationForKey_(k); } catch (e) { say("dance cleanup FAILED: " + scrub(e), false, true); } } }
function dance(secs) {
  const found = padButtons(), list = found.list;
  if (!list.length) return "no keypad buttons on screen (the keypad must be showing)";
  const wave = (amp, n) => { const a = []; for (let i = 0; i < n; i++) a.push(Math.round((Math.random() * 2 - 1) * amp * 10) / 10); a.push(0); return a; };
  const K = need("CAKeyframeAnimation", "QuartzCore");
  const add = (layer, path, values, dur, rep, key) => {
    const a = K.animationWithKeyPath_(path);
    a.setValues_(values); a.setDuration_(dur); a.setRepeatCount_(rep); a.setAdditive_(true);
    layer.addAnimation_forKey_(a, key);
  };
  for (const v of list) {
    const dur = 0.5 + Math.random() * 0.4, rep = Math.max(1, Math.round(secs / dur)), layer = v.layer();
    fx.dance.push(layer);
    add(layer, "transform.translation.x", wave(8, 8), dur, rep, "ia.x");
    add(layer, "transform.translation.y", wave(8, 8), dur * 1.15, rep, "ia.y");
    add(layer, "transform.rotation.z", wave(0.1, 6), dur * 0.9, rep, "ia.r");
  }
  return "animated " + list.length + " " + found.what + " for " + secs + "s (" + String(list[0].class()) + ")";
}

function tryFx(name, f) {
  try {
    const result = f();
    // Classify by the effect's known success contract, not by user-controlled message text.
    const ok = name === "haptic" ? result.startsWith("3 error pulses queued") : name === "torch" ? result.startsWith("torch confirmed on") :
      name === "dance" ? result.startsWith("animated ") || result.startsWith("no keypad buttons on screen") :
      result.startsWith("playing ") && !result.includes("silent override FAILED") && !result.includes("silent override unavailable");
    say("effect " + name + ": " + result, false, !ok);
  } catch (e) { say("effect " + name + " FAILED: " + scrub(e), false, true); }
}

// ---------- engine ----------
function fire(trigger, count, max, blocked, retry) {
  const t0 = Date.now(), cool = num("cooldown", 30) * 1000, reset = trigger === "counter-reset";
  // The cooldown only rate-limits network channels. Local reactions happen on every wrong attempt from their threshold on.
  const local = n => !reset && count >= n;
  const since = t0 - lastFire;      // negative when the clock was set back: treated as elapsed, or alerts would stop until it catches up
  const threshold = num("alertAfter", 1);
  const firstEscalation = count >= Math.max(3, threshold) && !escalated;
  const alert = reset || (count >= threshold && (since < 0 || since >= cool || count === threshold || firstEscalation));
  const react = !retry && local(num("reactAfter", 1)), sound = !retry && local(num("alarmAfter", 3));
  if (!reset) {      // an enabled effect that does not run says why
    const skipped = (name, isDue, n) => { if (bool(name) && !isDue) vsay("effect " + name + " skipped: " + "waits for attempt " + n + " (now " + count + ")"); };
    skipped("haptic", react, num("reactAfter", 1)); skipped("torch", react, num("reactAfter", 1)); skipped("dance", react, num("reactAfter", 1)); skipped("alarm", sound, num("alarmAfter", 3));
    if (count >= num("alertAfter", 1) && !alert) vsay("channels skipped: cooldown (" + num("cooldown", 30) + " s)");
  }
  if (!alert && !react && !sound) { vsay((count >= num("alertAfter", 1) ? "suppressed by cooldown" : "no threshold reached") + " (count " + count + ")"); return false; }
  const ev = Object.assign({ app: "IZIP Intruder Alert", version: VERSION, time: new Date(t0).toISOString(), trigger: blocked ? "device-blocked" : trigger,
    failedAttemptCount: count, maxAttempts: max, permanentlyBlocked: !!blocked }, info());
  const text = render(str("template") || "{deviceName}: {failedAttemptCount} wrong passcode attempt(s) at {time}", ev);
  say("EVENT " + ev.trigger + " count " + count, false, false);      // template text goes to channels, never the log
  let handled = false, networkQueued = false;
  if (alert) {
    try {
      const result = sendChannels(ev, text); handled = result.handled; networkQueued = result.networkQueued;
      const ordinary = result.status.filter(s => !/ FAILED:/.test(s));
      if (ordinary.length || !result.status.length) say("channels: " + (ordinary.join(", ") || "none configured"), false, false);
      for (const failure of result.status.filter(s => / FAILED:/.test(s))) say("channels: " + failure, false, true);
    }
    catch (e) { say("channels FAILED: " + scrub(e), false, true); }
    if (handled) {
      lastFire = t0;
      if (networkQueued && !reset) streakQueued = true;
      if (firstEscalation && !reset) { escalated = true; criticalRetry = 0; }
    } else if (firstEscalation && !reset) { criticalRetry = Math.min(3, criticalRetry + 1); retryAt = t0 + 10000; }
  }
  if (!reset) {
    if (react && bool("haptic")) tryFx("haptic", haptic);
    if (react && bool("torch")) tryFx("torch", () => torch(num("torchSeconds", 3)));
    if (react && bool("dance")) tryFx("dance", () => dance(num("danceSeconds", 2)));
    if (sound && bool("alarm")) tryFx("alarm", () => alarm(num("alarmSeconds", 10), bool("override")));
  }
  return true;  // the EVENT line already reports the changed count
}
// One poll is three messages: keybag, its state, the count. The rest is read only when an event fires (or once at arming).
const keybag = () => { const k = cls("SBFMobileKeyBag"); return k && k.sharedInstance(); };
const readCount = () => Number(keybag().state().failedAttemptCount());
function readBlocked() { try { return !!keybag().state().permanentlyBlocked(); } catch (e) { say("blocked-state read FAILED: " + scrub(e), false, true); return false; } }
function poll() {
  if (!on) return;
  if (lg.repeat > 0 && Date.now() - lg.repeatAt >= 30000) flushRepeat();      // quiet polls can retire a pending repeat note
  if (lg.droppedAt && Date.now() - lg.droppedAt >= 30000) flushDropped();      // report capped/rate-dropped counts while still armed
  const t = Date.now(); let c;
  try { c = readCount(); } catch (e) { if (!readFailed) { readFailed = true; say("poll cannot read the count: " + scrub(e), false, true); } return; }
  if (!isFinite(c)) { if (!readFailed) { readFailed = true; say("poll cannot read the count: non-finite count", false, true); } return; }
  readFailed = false;
  const latency = Date.now() - t;
  if (latency > 100) { if (!slowActive) say("slow poll: " + latency + " ms", false, true); slowActive = true; }
  else slowActive = false;
  if (!isFinite(c)) return;
  const was = last; last = c;      // before firing: an error in fire() must not make the same attempt fire again
  if (c !== was) vsay("poll: count " + was + " -> " + c);
  const wasQueued = streakQueued;
  // The zero can occur between polls (or while the read fails). A lower nonzero count is also a new streak.
  if ((c === 0 && was !== 0) || (was >= 0 && c < was)) { escalated = false; criticalRetry = 0; streakQueued = false; }
  if (was < 0) return;
  if (c > was || (c > 0 && c < was)) { if (!fire("failed-attempt", c, maxAttempts, readBlocked())) say("count changed " + was + " -> " + c, false, false); }
  else if (c === 0 && was >= num("alertAfter", 1) && wasQueued && bool("resetAlert")) fire("counter-reset", 0, maxAttempts, false);
  else if (c === 0 && was > 0) say("count changed " + was + " -> 0", false, false);
  else if (c === was && c >= Math.max(3, num("alertAfter", 1)) && criticalRetry > 0 && criticalRetry < 3 && Date.now() >= retryAt)
    fire("failed-attempt", c, maxAttempts, readBlocked(), true);
}
function schedule() {
  const s = bool("dance") ? 0.4 : 1;      // the dance needs the keypad to react quickly
  if (stopPoll && pollEvery === s) return;
  if (stopPoll) stopPoll();
  pollEvery = s; stopPoll = every(s, poll);
}
function start() {
  if (stopPoll) { stopPoll(); stopPoll = null; }
  const previous = last;      // preserve the last observed count across a disabled interval
  on = true; last = -1; readFailed = false; let readAtStart = false;
  try { last = readCount(); readAtStart = true; if (!isFinite(last)) { readFailed = true; say("detector unavailable: non-finite count", false, true); } } catch (e) { last = previous; say("detector unavailable, will keep trying: " + scrub(e)); }
  if (last === 0 || (previous >= 0 && last >= 0 && last < previous)) { escalated = false; criticalRetry = 0; streakQueued = false; }
  try { maxAttempts = Number(keybag().maxUnlockAttempts()) || 0; } catch (e) { maxAttempts = 0; say("max-attempts read FAILED: " + scrub(e), false, true); }
  if (readAtStart && last >= 0) {
    const key = VERSION + "/" + last + "/" + maxAttempts, line = "v" + VERSION + " armed; count " + last + (maxAttempts ? " of " + maxAttempts : "");
    if (key !== armedKey) { armedKey = key; say(line); } else vsay("re-apply: " + line);      // unchanged re-apply is bounded diagnostic detail, not a state change
  }
  schedule();
}
// Switching off puts everything back: poll stopped, torch off, alarm stopped and audio category restored, keypad
// animations removed and queued haptic pulses dropped (on = false).
function halt() {
  const armed = !!stopPoll; on = false; if (stopPoll) { stopPoll(); stopPoll = null; } torchOff(); alarmStop(); danceStop();
  if (armed) { say("disarmed (switched off)"); armedKey = ""; }
  logFlush();
}

// Link buttons: a switch in Settings works as a button. Turning it on opens the link; the switch is put back off where jinsb allows it.
const LINKS = { openSite: "https://isaaczipperstein.com/", openX: "https://x.com/AplAddict" };
const linkSeen = { openSite: !!pref("openSite"), openX: !!pref("openX") };
function openLinks() {
  for (const key in LINKS) {
    try {
      const now = !!pref(key), was = linkSeen[key];
      linkSeen[key] = now;
      if (!now || was) continue;
      const url = cls("NSURL").URLWithString_(LINKS[key]);
      if (url) cls("UIApplication").sharedApplication().openURL_options_completionHandler_(url, {}, null);
      if (typeof setPref === "function") { linkSeen[key] = false; setPref(key, false); }
    } catch (e) { say("link FAILED: " + scrub(e)); }
  }
}

let tweakSwitchOn = true, previewWas = bool("testAlarm"), previewSound = str("alarmSound");
function settingsChanged() {
  openLinks();
  if (!tweakSwitchOn || !bool("enabled")) halt(); else if (!stopPoll) start(); else schedule();
  const now = bool("testAlarm"), selected = str("alarmSound");
  if (now && (!previewWas || selected !== previewSound) && on && bool("enabled")) {
    const label = Object.prototype.hasOwnProperty.call(ALARM_PATHS, selected) ? selected : "invalid selection";
    tryFx("alarm preview (" + label + ")", () => alarm(num("alarmSeconds", 10), bool("override"), "preview"));
  }
  else if (!now && previewWas && fx.playerKind === "preview") alarmStop();
  previewWas = now; previewSound = selected;
}
onSwitch(s => { tweakSwitchOn = !!s; if (tweakSwitchOn) { previewWas = bool("testAlarm"); previewSound = str("alarmSound"); if (bool("enabled")) start(); } else halt(); });
onPrefs(settingsChanged);     // a setting change keeps the baseline count
if (bool("enabled")) start(); else say("disabled in settings; nothing armed");
