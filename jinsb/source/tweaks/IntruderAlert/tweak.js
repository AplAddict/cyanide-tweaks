// Intruder Alert for jinsb. Reads SBFMobileKeyBag.state.failedAttemptCount on a timer.
// jinsb hands NSString, NSNumber, NSArray and NSDictionary results over as plain JavaScript values, so no message can be
// chained onto them; only other objects (NSURL, NSData, a view, ...) are handles. Switch settings arrive as true/false or 1/0.
const VERSION = "1.1.3";
let on = true, last = -1, lastFire = 0, stopPoll = null, pollEvery = 0, maxAttempts = 0, readFailed = false, slowLogged = 0;
const fx = { gen: 0, torch: null, player: null, session: null, prevCat: null, haptic: null, loc: null, locGen: 0, dance: [] };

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
function secretBits() {
  const bits = [];
  for (const k of ["discord", "ntfy", "webhook"]) {
    const u = str(k); if (!u) continue;
    bits.push(u);
    for (const p of u.replace(/^[a-z]+:\/\/[^\/]*/i, "").split(/[\/?&=#]+/)) if (p.length >= 6 && !/^(?:webhooks|thread_id)$/i.test(p)) bits.push(p);
  }
  return bits;
}
const redact = t => { let r = String(t).replace(/https?:\/\/\S*/gi, "<url>"); for (const b of secretBits()) r = r.split(b).join("[REDACTED]"); return r; };
const say = s => log("[IntruderAlert] " + redact(s));
const scrub = redact;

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
  "counter-reset": { title: "\u2705 Phone unlocked, counter reset", color: 3066993 },
  "test": { title: "\uD83E\uDDEA Test alert", color: 3447003 },
  "location": { title: "\uD83D\uDCCD Phone location", color: 10181046 }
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
const HTTPS = /^https:\/\/[^\/\s?#]+(?:[\/?#]\S*)?$/;      // https only: the alert carries the device name and maybe the location; a URL needs a host and no spaces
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
  return out;
}

// ---------- effects ----------
function haptic() {
  const g = cls("UINotificationFeedbackGenerator").new(); fx.haptic = g; g.prepare();
  for (let i = 0; i < 3; i++) after(i * 0.4, () => { if (on) try { g.notificationOccurred_(2); } catch (e) {} });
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
  if (!torchSet(dev, 1)) { torchOff(); return "could not turn the torch on (read-back mismatch)"; }
  const n = Math.max(1, Math.round(secs / 0.3)); let i = 0;
  const stop = every(0.3, () => {
    if (fx.gen !== gen) { stop(); return; }
    i++;
    try { torchSet(dev, i % 2 === 0 ? 1 : 0); } catch (e) {}
    if (i >= n) { stop(); after(0.4, () => { if (fx.gen === gen) torchOff(); }); }
  });
  return "torch confirmed on (read back), blinking for " + secs + "s";
}
function alarmStop() {
  try { if (fx.player) { fx.player.stop(); } } catch (e) {}
  fx.player = null;
  try { if (fx.session && fx.prevCat) fx.session.setCategory_error_(fx.prevCat, 0); } catch (e) {}
  fx.session = null; fx.prevCat = null;
}
function alarm(secs, override, file) {
  alarmStop();
  const fm = cls("NSFileManager").defaultManager();
  const paths = [file, "/System/Library/Audio/UISounds/alarm.caf", "/System/Library/Audio/UISounds/low_power.caf", "/System/Library/Audio/UISounds/sms-received1.caf"].filter(Boolean);
  const path = paths.find(p => fm.fileExistsAtPath_(p));
  if (!path) return "no alarm sound file found";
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
  const P = need("AVAudioPlayer", "AVFAudio");
  if (!P) return bail("AVAudioPlayer class missing");
  const p = P.alloc().initWithContentsOfURL_error_(cls("NSURL").fileURLWithPath_(path), 0);
  if (!p) return bail("AVAudioPlayer could not open " + path);
  p.setNumberOfLoops_(999); p.setVolume_(1.0); p.prepareToPlay();
  if (!p.play()) return bail("AVAudioPlayer refused to play " + path);
  fx.player = p;
  after(secs, () => { if (fx.player === p) alarmStop(); });
  return "playing " + path + " for " + secs + "s; " + note + " (media volume still applies)";
}

// The keypad digits jump around: a Core Animation shake on each digit button (presentation only, it removes itself).
// views() matches by isKindOfClass, so the class name is asked for directly; the filtered UIControl scan is the fallback.
// SBGlassPasscodeNumberPadButton is the class seen on the iOS 27.0.1 device (1.1.0 log); the others are older/other layouts.
const PAD_BUTTONS = ["SBGlassPasscodeNumberPadButton", "TPNumberPadButton", "SBUIPasscodeNumberPadButton"];
function padButtons() {
  const name = v => String(v.class());
  for (const c of PAD_BUTTONS) { const l = views(c); if (l.length) return { list: l, what: "digit buttons" }; }
  const controls = views("UIControl");
  let list = controls.filter(v => /NumberPad.*Button/i.test(name(v)));
  if (list.length) return { list, what: "digit buttons" };
  list = controls.filter(v => /NumberPad|Passcode.*Button/i.test(name(v)));
  if (list.length) return { list, what: "keypad controls" };
  const seen = {};
  for (const v of views("UIView")) { const n = name(v); if (/Passcode|NumberPad|Keypad/i.test(n)) seen[n] = (seen[n] || 0) + 1; }
  return { list: [], seen };
}
const DANCE_KEYS = ["ia.x", "ia.y", "ia.r"];
function danceStop() { const l = fx.dance; fx.dance = []; for (const layer of l) for (const k of DANCE_KEYS) { try { layer.removeAnimationForKey_(k); } catch (e) {} } }
function dance(secs) {
  const found = padButtons(), list = found.list;
  if (!list.length) return "no keypad buttons on screen (the keypad must be showing). Passcode-related views: " + (JSON.stringify(found.seen) || "{}");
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
    add(layer, "transform.translation.x", wave(26, 8), dur, rep, "ia.x");
    add(layer, "transform.translation.y", wave(26, 8), dur * 1.15, rep, "ia.y");
    add(layer, "transform.rotation.z", wave(0.6, 6), dur * 0.9, rep, "ia.r");
  }
  return "animated " + list.length + " " + found.what + " for " + secs + "s (" + String(list[0].class()) + ")";
}

// Location: CLLocationManager in SpringBoard. The read has no delegate, so it asks for updates and reads .location.
// A manager keeps its last known location, so a fix older than a minute is not a fix (NaN = the age could not be read: accepted).
function fixAge(l) {
  try { const t = l.timestamp(), ms = t instanceof Date ? t.getTime() : t && typeof t.timeIntervalSince1970 === "function" ? Number(t.timeIntervalSince1970()) * 1000 : NaN; return isFinite(ms) ? Date.now() - ms : NaN; } catch (e) { return NaN; }
}
function locRead() {
  const mgr = fx.loc, l = mgr && mgr.location();
  if (!l) return null;
  const c = l.coordinate(), acc = Number(l.horizontalAccuracy());      // a struct arrives as [latitude, longitude]
  if (!c || !isFinite(c[0]) || !isFinite(c[1]) || (c[0] === 0 && c[1] === 0) || acc < 0 || fixAge(l) > 60000) return null;      // accuracy < 0: CoreLocation says the fix is invalid
  return { lat: c[0], lon: c[1], accuracy: acc };
}
// authorizationStatus: 0 not determined, 1 restricted, 2 denied, 3 always, 4 when in use. The device log of 1.1.0 showed 0 for
// SpringBoard's own manager, so an unauthorized manager gets two extra tries, each logged so the next log says which one works
// (neither is verified from source): requestWhenInUseAuthorization, then a manager acting for another bundle.
const EFFECTIVE_BUNDLE = "com.apple.Maps";
const authOf = m => { try { return Number(m.authorizationStatus()); } catch (e) { return -1; } };
const authorized = s => s === 3 || s === 4;
function locStart() {
  const L = need("CLLocationManager", "CoreLocation");
  if (!L) return "CLLocationManager missing";
  locStop(); fx.loc = L.new(); ++fx.locGen;      // a new manager per lookup (no cached old fix); a newer lookup replaces a pending one
  let st = authOf(fx.loc); const steps = ["authorization " + st];
  if (!authorized(st)) {
    try { fx.loc.requestWhenInUseAuthorization(); st = authOf(fx.loc); steps.push("requestWhenInUseAuthorization -> " + st); } catch (e) { steps.push("request failed: " + scrub(e)); }
  }
  if (!authorized(st)) {
    try {
      const m = L.alloc().initWithEffectiveBundleIdentifier_(EFFECTIVE_BUNDLE), s2 = m ? authOf(m) : -1;
      steps.push("manager for " + EFFECTIVE_BUNDLE + " -> " + s2);
      if (m && authorized(s2)) { locStop(); fx.loc = m; st = s2; }
    } catch (e) { steps.push("effective bundle failed: " + scrub(e)); }
  }
  fx.loc.startUpdatingLocation();
  return "updating (" + steps.join("; ") + ")";
}
function locStop() { try { if (fx.loc) fx.loc.stopUpdatingLocation(); } catch (e) {} fx.loc = null; }
function locFollowUp(ev, tries, gen) {
  if (gen !== fx.locGen || !on) return;      // superseded by a newer lookup, or the tweak was switched off
  const r = locRead();
  if (r) {
    locStop();
    const ll = r.lat + "," + r.lon;
    const text = "Location: https://maps.google.com/?q=" + ll + " (accuracy " + Math.round(r.accuracy) + " m)";
    say("location fix " + r.lat.toFixed(2) + "," + r.lon.toFixed(2) + " +-" + Math.round(r.accuracy) + "m");      // the log keeps about 1 km, the channels get the exact point
    say("location channels: " + (sendChannels(Object.assign({}, ev, { trigger: "location" }), text).join(", ") || "none configured"));
  } else if (tries > 0) after(4, () => locFollowUp(ev, tries - 1, gen));
  else { const st = fx.loc ? authOf(fx.loc) : -1; locStop(); say("location: no fix after 12s (authorization " + st + (authorized(st) ? ", so no signal yet" : ", not authorized") + ")"); }
}
function tryFx(name, f) { try { say("effect " + name + ": " + f()); } catch (e) { say("effect " + name + " FAILED: " + scrub(e)); } }

// ---------- engine ----------
function fire(trigger, count, max, blocked) {
  const t0 = Date.now(), cool = num("cooldown", 30) * 1000, test = trigger === "test", reset = trigger === "counter-reset";
  // The cooldown only rate-limits what is SENT (channels, location). Local reactions happen on every wrong attempt from their threshold on.
  const local = n => test || (!reset && count >= n);
  const since = t0 - lastFire;      // negative when the clock was set back: treated as elapsed, or alerts would stop until it catches up
  const alert = test || reset || (count >= num("alertAfter", 1) && (since < 0 || since >= cool || count === num("alertAfter", 1)));
  const react = local(num("reactAfter", 1)), sound = local(num("alarmAfter", 3));
  if (!reset && !test) {      // an enabled effect that does not run says why
    const skipped = (name, isDue, n) => { if (bool(name) && !isDue) say("effect " + name + " skipped: " + "waits for attempt " + n + " (now " + count + ")"); };
    skipped("haptic", react, num("reactAfter", 1)); skipped("torch", react, num("reactAfter", 1)); skipped("dance", react, num("reactAfter", 1)); skipped("alarm", sound, num("alarmAfter", 3));
    if (count >= num("alertAfter", 1) && !alert) say("channels skipped: cooldown (" + num("cooldown", 30) + " s)");
  }
  if (!alert && !react && !sound) { say((count >= num("alertAfter", 1) ? "suppressed by cooldown" : "no threshold reached") + " (count " + count + ")"); return; }
  if (alert) lastFire = t0;
  const ev = Object.assign({ app: "IZIP Intruder Alert", version: VERSION, time: new Date(t0).toISOString(), trigger: blocked ? "device-blocked" : trigger,
    failedAttemptCount: count, maxAttempts: max, permanentlyBlocked: !!blocked }, info());
  const text = render(str("template") || "{deviceName}: {failedAttemptCount} wrong passcode attempt(s) at {time}", ev);
  say("EVENT " + ev.trigger + " count " + count + ": " + text);
  if (alert) say("channels: " + (sendChannels(ev, text).join(", ") || "none configured"));
  if (!reset && alert && bool("location")) tryFx("location", () => { const s = locStart(); if (fx.loc) { const gen = fx.locGen; after(4, () => locFollowUp(ev, 2, gen)); } return s; });
  if (!reset) {
    if (react && bool("haptic")) tryFx("haptic", haptic);
    if (react && bool("torch")) tryFx("torch", () => torch(num("torchSeconds", 3)));
    if (react && bool("dance")) tryFx("dance", () => dance(num("danceSeconds", 2)));
    if (sound && bool("alarm")) tryFx("alarm", () => alarm(num("alarmSeconds", 10), bool("override"), str("alarmFile")));
  }
}
// One poll is three messages: keybag, its state, the count. The rest is read only when an event fires (or once at arming).
const keybag = () => { const k = cls("SBFMobileKeyBag"); return k && k.sharedInstance(); };
const readCount = () => Number(keybag().state().failedAttemptCount());
function readBlocked() { try { return !!keybag().state().permanentlyBlocked(); } catch (e) { return false; } }
function poll() {
  if (!on) return;
  const t = Date.now(); let c;
  try { c = readCount(); readFailed = false; } catch (e) { if (!readFailed) { readFailed = true; say("poll cannot read the count: " + scrub(e)); } return; }
  if (Date.now() - t > 100 && slowLogged++ < 3) say("slow poll: " + (Date.now() - t) + " ms");
  if (!isFinite(c)) return;
  const was = last; last = c;      // before firing: an error in fire() must not make the same attempt fire again
  if (was < 0) return;
  if (c > was) fire("failed-attempt", c, maxAttempts, readBlocked());
  else if (c === 0 && was >= num("alertAfter", 1) && bool("resetAlert")) fire("counter-reset", 0, maxAttempts, false);
}
function schedule() {
  const s = bool("dance") ? 0.4 : 1;      // the dance needs the keypad to react quickly
  if (stopPoll && pollEvery === s) return;
  if (stopPoll) stopPoll();
  pollEvery = s; stopPoll = every(s, poll);
}
function start() {
  if (stopPoll) { stopPoll(); stopPoll = null; }
  on = true; last = -1; readFailed = false;
  try { last = readCount(); } catch (e) { say("detector unavailable, will keep trying: " + scrub(e)); }
  try { maxAttempts = Number(keybag().maxUnlockAttempts()) || 0; } catch (e) { maxAttempts = 0; }
  if (last >= 0) say("v" + VERSION + " armed; count " + last + (maxAttempts ? " of " + maxAttempts : ""));
  schedule();
}
// Switching off puts everything back: poll stopped, torch off (read back), alarm stopped and the audio category restored, keypad
// animations removed, location updates stopped and the pending location message cancelled, queued haptic pulses dropped (on = false).
function halt() { on = false; if (stopPoll) { stopPoll(); stopPoll = null; } torchOff(); alarmStop(); danceStop(); fx.locGen++; locStop(); }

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
    } catch (e) { say("link", String(e)); }
  }
}

onSwitch(s => { s ? (bool("enabled") && start()) : halt(); });
onPrefs(() => { openLinks(); if (!bool("enabled")) halt(); else if (!stopPoll) start(); else schedule(); });      // a setting change keeps the baseline count
if (bool("enabled")) {
  start();
  if (bool("test")) fire("test", Math.max(last, 0), maxAttempts, false);
} else say("disabled in settings; nothing armed");
