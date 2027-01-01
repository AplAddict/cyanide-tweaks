// Intruder Alert for jinsb. Reads SBFMobileKeyBag.state.failedAttemptCount once a second.
const VERSION = "1.0.0";
let on = true, last = -1, lastFire = 0, stopPoll = null, booted = false;
const fx = { gen: 0, torch: null, player: null, session: null, prevCat: null, haptic: null };

const bool = k => { const v = pref(k); return v === true || v === 1 || v === "true" || v === "1"; };
const num = (k, d) => { const v = Number(pref(k)); return isFinite(v) && pref(k) !== "" && pref(k) != null ? v : d; };
const str = k => { const v = pref(k); return v == null ? "" : String(v).trim(); };
const say = s => log("[IntruderAlert] " + s);

// JSON with every non-ASCII character as \uXXXX so emoji survive any string bridge.
const ascii = v => JSON.stringify(v).replace(/[\u007f-\uffff]/g, c => "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4));

function info() {
  let name = "iPhone";
  try { const n = cls("UIDevice").currentDevice().name(); if (n) name = String(n); } catch (e) {}
  return { deviceName: name, device: (device && device.model) || "iPhone", os: (device && device.system) || "iOS" };
}
function render(t, ev) { return String(t).replace(/\{(\w+)\}/g, (m, k) => ev[k] === undefined || ev[k] === null ? m : String(ev[k])); }

// ---------- channels ----------
function post(url, body, type, headers) {
  try {
    const req = cls("NSMutableURLRequest").requestWithURL_(cls("NSURL").URLWithString_(url));
    req.setHTTPMethod_("POST");
    req.setValue_forHTTPHeaderField_(type, "Content-Type");
    for (const k in (headers || {})) req.setValue_forHTTPHeaderField_(headers[k], k);
    req.setHTTPBody_(cls("NSString").stringWithString_(body).dataUsingEncoding_(4));
    cls("NSURLSession").sharedSession().dataTaskWithRequest_(req).resume();   // no completion block is possible: delivery is not confirmed here
    return "sent";
  } catch (e) { return "FAILED: " + e; }
}
const KINDS = {
  "failed-attempt": { title: "\uD83D\uDEA8 Wrong passcode attempt", color: 15021915 },
  "device-blocked": { title: "\u26D4 Device locked out", color: 16098851 },
  "counter-reset": { title: "\u2705 Phone unlocked, counter reset", color: 3066993 },
  "test": { title: "\uD83E\uDDEA Test alert", color: 3447003 }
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
function sendChannels(ev, text) {
  const out = [];
  const d = str("discord");
  if (d) out.push("discord " + (/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//.test(d) ? post(d, ascii(discordCard(ev, text)), "application/json") : "FAILED: not a Discord webhook URL"));
  const n = str("ntfy");
  if (n) out.push("ntfy " + (/^https?:\/\//.test(n) ? post(n, text, "text/plain; charset=utf-8", { Title: "Intruder Alert", Priority: "high", Tags: "rotating_light" }) : "FAILED: not a URL"));
  const w = str("webhook");
  if (w) out.push("webhook " + (/^https?:\/\//.test(w) ? post(w, ascii(Object.assign({ text: text }, ev)), "application/json") : "FAILED: not a URL"));
  if (bool("clipboard")) {
    try { cls("UIPasteboard").generalPasteboard().setString_(text); out.push("clipboard sent"); } catch (e) { out.push("clipboard FAILED: " + e); }
  }
  return out;
}

// ---------- effects ----------
function haptic() {
  const g = cls("UINotificationFeedbackGenerator").new(); fx.haptic = g; g.prepare();
  for (let i = 0; i < 3; i++) after(i * 0.4, () => { try { g.notificationOccurred_(2); } catch (e) {} });
  return "3 error pulses queued (feel it to confirm)";
}
function torchSet(dev, mode) {
  dev.lockForConfiguration_(0); dev.setTorchMode_(mode); dev.unlockForConfiguration();
  return Number(dev.torchMode()) === mode;
}
function torchOff() {
  fx.gen++;
  const dev = fx.torch; if (!dev) return;
  for (let i = 0; i < 3; i++) { try { if (torchSet(dev, 0)) return; } catch (e) {} }
  say("torch: could not confirm the light is off");
}
function torch(secs) {
  const dev = cls("AVCaptureDevice").defaultDeviceWithMediaType_("vide");
  if (!dev) return "no camera device";
  if (!dev.hasTorch()) return "device reports no torch";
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
    const S = cls("AVAudioSession");
    if (!S) note = "silent override unavailable (AVAudioSession class missing)";
    else {
      const s = S.sharedInstance();
      if (!s) note = "silent override unavailable (no shared session)";
      else {
        const prev = s.category();
        s.setCategory_error_("AVAudioSessionCategoryPlayback", 0);
        s.setActive_error_(1, 0);
        const now = String(s.category());
        if (now === "AVAudioSessionCategoryPlayback") { fx.session = s; fx.prevCat = prev ? String(prev) : null; note = "silent switch overridden (playback session)"; }
        else note = "silent override FAILED (category is " + now + ")";
      }
    }
  }
  const p = cls("AVAudioPlayer").alloc().initWithContentsOfURL_error_(cls("NSURL").fileURLWithPath_(path), 0);
  if (!p) return "AVAudioPlayer could not open " + path + "; " + note;
  p.setNumberOfLoops_(999); p.setVolume_(1.0); p.prepareToPlay();
  if (!p.play()) return "AVAudioPlayer refused to play " + path + "; " + note;
  fx.player = p;
  const gen = fx.gen;
  after(secs, () => { if (fx.player === p) alarmStop(); });
  return "playing " + path + " for " + secs + "s; " + note + " (media volume still applies)";
}
function tryFx(name, f) { try { say("effect " + name + ": " + f()); } catch (e) { say("effect " + name + " FAILED: " + e); } }

// ---------- engine ----------
function fire(trigger, count, max, blocked) {
  const t0 = Date.now(), cool = num("cooldown", 30) * 1000, test = trigger === "test", reset = trigger === "counter-reset";
  const due = after_ => test || (!reset && count >= after_ && (t0 - lastFire >= cool || count === after_));
  const alert = test || reset || due(num("alertAfter", 1));
  const react = due(num("reactAfter", 1)), sound = due(num("alarmAfter", 3));
  if (!alert && !react && !sound) { say("suppressed by cooldown (count " + count + ")"); return; }
  lastFire = t0;
  const ev = Object.assign({ app: "IZIP Intruder Alert", version: VERSION, time: new Date(t0).toISOString(), trigger: blocked ? "device-blocked" : trigger,
    failedAttemptCount: count, maxAttempts: max, permanentlyBlocked: !!blocked }, info());
  const text = render(str("template") || "{deviceName}: {failedAttemptCount} wrong passcode attempt(s) at {time}", ev);
  say("EVENT " + ev.trigger + " count " + count + ": " + text);
  if (alert) say("channels: " + (sendChannels(ev, text).join(", ") || "none configured"));
  if (!reset) {
    if (react && bool("haptic")) tryFx("haptic", haptic);
    if (react && bool("torch")) tryFx("torch", () => torch(num("torchSeconds", 3)));
    if (sound && bool("alarm")) tryFx("alarm", () => alarm(num("alarmSeconds", 10), bool("override"), str("alarmFile")));
  }
}
function read() {
  const kb = cls("SBFMobileKeyBag").sharedInstance(), st = kb.state();
  return { count: Number(st.failedAttemptCount()), blocked: !!st.permanentlyBlocked(), max: Number(kb.maxUnlockAttempts()) };
}
function poll() {
  if (!on) return;
  let r; try { r = read(); } catch (e) { return; }
  if (last < 0) { last = r.count; return; }
  if (r.count > last) fire("failed-attempt", r.count, r.max, r.blocked);
  else if (r.count === 0 && last > 0 && bool("resetAlert")) fire("counter-reset", 0, r.max, false);
  last = r.count;
}
function start() {
  if (stopPoll) stopPoll();
  on = true;
  try { const r = read(); last = r.count; say("v" + VERSION + " armed; count " + r.count + " of " + r.max); } catch (e) { say("detector unavailable: " + e); return; }
  stopPoll = every(1, poll);
}
function halt() { on = false; if (stopPoll) { stopPoll(); stopPoll = null; } torchOff(); alarmStop(); }

onSwitch(s => { s ? (bool("enabled") && start()) : halt(); });
onPrefs(() => { if (!bool("enabled")) halt(); else if (!stopPoll) start(); });
if (bool("enabled")) {
  start();
  if (bool("test")) { let r = { count: 0, max: 0, blocked: false }; try { r = read(); } catch (e) {} fire("test", r.count, r.max, false); }
} else say("disabled in settings; nothing armed");
