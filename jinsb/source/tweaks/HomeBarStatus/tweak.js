// Home Bar Status 0.6.1 - SpringBoard overlay. This logging update is mock-tested, not phone-verified.
// Every line it logs starts with "HBS". It finds the Home Bar by looking (class names that contain Pill, Grabber,
// HomeAffordance or HomeBar), not by trusting one private class. Network use is limited to the optional live feed
// (one https GET to the URL you set, read back through the system URL cache); no files or credentials are touched.
const VERSION = "0.6.1";
// The only class names with evidence in the local refs (ChromaHomeBarX.xm:79-83, 314, 406; iOS 13-era). They are
// hooked only if they exist AND answer layoutSubviews; nothing else is hooked by name.
const KNOWN = ["MTStaticColorPillView", "MTLumaDodgePillView"];
const HINTS = ["pill", "grabber", "homeaffordance", "homebar"];
const TAG = 1212633857;          // marks our overlay so it is found again SpringBoard-side (JS proxies differ on every call)
const MAX_OVERLAYS = 4, MAX_TRACKED = 8, MAX_ENTRIES = 20, MAX_NODES = 2500, MAX_WINDOW_NODES = 600, MAX_DEPTH = 30, MAX_WINDOWS = 24;
const MAX_RECORDS = 60, MAX_LINES = 200, MAX_AUTO_WALKS = 6, MAX_LINE = 160, TICK_SECONDS = 2;
const CATEGORY_LINES = 20, DETAIL_GAP_SECONDS = 1, REPEAT_SECONDS = 30;   // log caps (see say)
// Sources: Manual paints user-selected colors; State/Value sources can represent any user's activity or percentage.
// State and Value read a user-supplied HTTPS feed; their colors are settings. Older stored source names still work.
const STYLES = ["Solid", "Gradient", "Gradient flow", "Rainbow", "Rainbow flow", "Color cycle", "Pulse"];
// iOS system colors (dark appearance) as RGB 0-255, so every color goes through one constructor and can be blended.
const palette = {
  Teal: [64, 200, 224], Blue: [10, 132, 255], Indigo: [94, 92, 230], Purple: [191, 90, 242], Pink: [255, 55, 95],
  Red: [255, 69, 58], Orange: [255, 159, 10], Yellow: [255, 214, 10], Green: [48, 209, 88], Mint: [99, 230, 226],
  Cyan: [100, 210, 255], White: [255, 255, 255], Black: [0, 0, 0]
};
const SEGMENTS = 16, USAGE_SEGMENTS = 20, FRAME_SECONDS = 0.15, CYCLE_STATES = ["idle", "working", "waiting", "error"];
const METER_ID = /^[a-z0-9_]{1,24}$/, MAX_METERS = 12;      // feed meters are generic: any id the feed provider chooses
const FEED_URL = /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?\/[^\s]{0,200}$/, MAX_FEED_LOGS = 14, FEED_MAX_BYTES = 4096;
const feed = { data: null, key: "", firedAt: 0, polls: 0, sent: false, why: "not polled", logs: 0, last: "" };
const LINKS = { openGuide: "https://isaaczipperstein.com/jinsb/home-bar-status.html", openSite: "https://isaaczipperstein.com/", openX: "https://x.com/AplAddict" };
const linkSeen = {};
const lastCustom = {};           // last valid custom color per setting, used while a typed hex is incomplete
let frames = 0, animStop = null;
const tracked = [];              // { overlay, segs, n, w, h }  (segs: one UIView per color segment; empty when n is 1)
let switchedOn = true;           // jinsb only starts this script when the switch is on; onSwitch keeps it current
let ticks = 0, lines = 0, errors = 0, autoWalks = MAX_AUTO_WALKS, learned = null, lastPlacement = null;

// Logging. Quiet by default: startup, bounded change summaries and errors. Per-poll, per-walk and hook detail
// is logged only when the Verbose log switch is on. Rules (logging only, no behavior): an identical line in a category is
// not repeated (a "(xN)" note is written when it changes or every 30 seconds); detail lines are at most one per second per
// category; every category is capped at 20 lines, then one "suppressed" note; no hostnames, URLs or paths.
const logCats = {};
const verbose = () => { const v = pref("verbose"); return v === true || v === 1; }; // jinsb may return a numeric switch
const readyKey = "izip.homebar-status.ready";
function readyStore(value) {
  const state = ask(ask(cls("NSThread"), "mainThread"), "threadDictionary");
  if (!state) return null;
  if (value !== undefined) ask(state, "setObject:forKey:", value, readyKey);
  return String(ask(state, "objectForKey:", readyKey));
}
const logOut = [];
let lastOutputAt = -Infinity;
function flushOutput() {
  const now = Date.now() / 1000;
  if (!verbose()) for (let i = logOut.length - 1; i >= 0; i--) if (logOut[i].detail) logOut.splice(i, 1);
  if (now - lastOutputAt < DETAIL_GAP_SECONDS) return;
  while (logOut.length) {
    const item = logOut.shift();
    if (lines >= (item.cat === "error" ? MAX_LINES : MAX_LINES - CATEGORY_LINES)) continue;
    lines++; lastOutputAt = now; log(item.text); return;
  }
}
function emit(text, cat, detail) {
  // Keep twenty global slots for late errors even if the feed is busy all session.
  if (lines + logOut.length >= (cat === "error" ? MAX_LINES : MAX_LINES - CATEGORY_LINES)) return;
  const item = { cat, detail: !!detail, text: "HBS " + (text.length > MAX_LINE - 4 ? text.slice(0, MAX_LINE - 7) + "..." : text) };
  if (cat === "error") {
    const firstNonError = logOut.findIndex(p => p.cat !== "error");
    logOut.splice(firstNonError < 0 ? logOut.length : firstNonError, 0, item);
  } else logOut.push(item);
  flushOutput();
}
function putLog(cat, c, line, now, detail) {
  if (c.capped) return false;
  if (c.lines >= CATEGORY_LINES) {
    c.capped = true;
    if (now - c.at < DETAIL_GAP_SECONDS) { c.noticePending = true; c.noticePendingDetail = !!detail; }
    else { c.at = now; emit(cat + ": suppressed 1+ lines after " + CATEGORY_LINES, cat, detail); }
    return false;
  }
  if (now - c.at < DETAIL_GAP_SECONDS) {
    if (cat === "switch" || cat === "feed" || cat === "error") {
      if (c.pending.length < CATEGORY_LINES) c.pending.push({ line, detail: !!detail });
      else c.pendingOverflow = true;
      return true;
    }
    // Keep the latest state; preserve a repeat summary before the pending change.
    if (c.pending.length && !/ \(x\d+\)$/.test(c.pending[c.pending.length - 1].line) && !/ \(x\d+\)$/.test(line)) c.pending[c.pending.length - 1] = { line, detail: !!detail };
    else if (c.pending.length < 2) c.pending.push({ line, detail: !!detail });
    else c.pending[1] = { line, detail: !!detail };
    return true;
  }
  c.lines++; c.at = now; emit(line, cat, detail); return true;
}
function flushLogs() {
  flushOutput();
  const now = Date.now() / 1000;
  for (const cat of Object.keys(logCats)) {
    const c = logCats[cat];
    if (!verbose()) {
      c.pending = c.pending.filter(p => !p.detail);
      if (c.lastDetail) { c.repeats = 0; c.last = null; c.lastDetail = false; }
      if (c.noticePendingDetail) c.noticePending = false;
    }
    if (c.noticePending && now - c.at >= DETAIL_GAP_SECONDS) {
      c.noticePending = false; c.at = now;
      emit(cat + ": suppressed 1+ lines after " + CATEGORY_LINES, cat, c.noticePendingDetail);
    }
    if (c.pending.length && now - c.at >= DETAIL_GAP_SECONDS) {
      const p = c.pending.shift(); putLog(cat, c, p.line, now, p.detail);
    }
    if (c.pendingOverflow && c.lines >= CATEGORY_LINES) {
      c.pendingOverflow = false; c.pending.length = 0; c.capped = true; c.noticePending = true; c.noticePendingDetail = false;
    }
    if (c.repeats > 0 && now - c.flushed >= REPEAT_SECONDS) {
      const n = c.repeats + 1;
      if (putLog(cat, c, c.last + " (x" + n + ")", now, c.lastDetail)) { c.repeats = 0; c.flushed = now; }
    }
  }
  flushOutput();
}
function say(cat, text, detail) {
  if (detail && !verbose()) return;
  // Exception text is untrusted and may contain a URL, path or credential. Log only a fixed stage and error class.
  if (cat === "error") {
    const stage = /^(error in (?:feed|frame|start|tick|switch)|link (?:openGuide|openSite|openX) failed):/.exec(String(text));
    const kind = /:\s*(TypeError|RangeError|SyntaxError|ReferenceError|Error):/.exec(String(text));
    text = (stage ? stage[1] : "error") + ": " + (kind ? kind[1] : "exception");
  }
  flushLogs();
  const now = Date.now() / 1000, c = logCats[cat] || (logCats[cat] = { last: null, repeats: 0, flushed: 0, at: -Infinity, lines: 0, capped: false, pending: [] });
  if (c.capped) return;
  const put = (line, isDetail = detail) => putLog(cat, c, line, now, isDetail);
  if (text === c.last) {
    c.repeats++;
    if (now - c.flushed >= REPEAT_SECONDS && put(text + " (x" + (c.repeats + 1) + ")")) { c.repeats = 0; c.flushed = now; }
    return;
  }
  if (c.repeats > 0) { const n = c.repeats + 1; c.repeats = 0; if (!put(c.last + " (x" + n + ")", c.lastDetail)) return; }
  c.last = text; c.lastDetail = !!detail; c.flushed = now;
  put(text);
}
const has = (obj, selector) => !!obj && typeof obj.call === "function" && !!obj.call("respondsToSelector:", selector);
const ask = (obj, selector, ...args) => has(obj, selector) ? obj.call(selector, ...args) : undefined;
const nameOf = obj => { const c = ask(obj, "class"); return c == null ? "?" : String(c); };
function parseHex(text) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(text == null ? "" : text).trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
// A named color or Custom (hex in the given setting). null = unknown name.
function colorFrom(nameKey, hexKey) {
  const name = pref(nameKey);
  if (name === "Custom") { const rgb = parseHex(pref(hexKey)); if (rgb) lastCustom[hexKey] = rgb; return lastCustom[hexKey] || palette.Green; }
  return Object.prototype.hasOwnProperty.call(palette, name) ? palette[name] : null;
}
// Live (State/Value) colors are typed settings: a color name from the list above, or #RRGGBB. Blank = the default;
// a half-typed or unknown entry keeps the last valid color for that setting.
function liveColor(key, fallback) {
  const raw = pref(key), text = String(raw == null ? "" : raw).trim();
  if (!text) return fallback;
  const name = Object.keys(palette).find(n => n.toLowerCase() === text.toLowerCase());
  const rgb = name ? palette[name] : parseHex(text);
  if (rgb) { lastCustom[key] = rgb; return rgb; }
  return lastCustom[key] || fallback;
}
function chosenAlpha() {
  const n = Number(pref("opacity"));
  return Number.isFinite(n) ? Math.min(100, Math.max(20, n)) / 100 : 1;
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const frac = u => u - Math.floor(u);
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const tri = u => Math.abs(2 * frac(u) - 1);
function hue(h) {   // full-saturation hue 0..1 -> [r,g,b] 0-255
  const x = frac(h) * 6, f = x - Math.floor(x), q = Math.round(255 * (1 - f)), t = Math.round(255 * f);
  return [[255, t, 0], [q, 255, 0], [0, 255, t], [0, q, 255], [t, 0, 255], [255, 0, q]][Math.floor(x) % 6];
}
// Speed 1-10 -> how far the animation moves per frame (1.0 = one loop in 12 / speed seconds).
function speedStep(mul) {
  const v = Number(pref("speed")), sp = Number.isFinite(v) ? clamp(v, 1, 10) : 4;
  return FRAME_SECONDS * sp / 12 * (mul || 1);
}
// A visual is { n, animated, paint(frame) -> n x [r,g,b,a] }. Everything drawn comes from one.
function styled(style, c1, c2, mul) {
  const ph = () => frames * speedStep(mul), rgba = (c, a) => c.concat(a === undefined ? 1 : a);
  switch (style) {
    case "Solid": return { n: 1, animated: false, paint: () => [rgba(c1)] };
    case "Gradient": return { n: SEGMENTS, animated: false, paint: () => Array.from({ length: SEGMENTS }, (_, i) => rgba(mix(c1, c2, i / (SEGMENTS - 1)))) };
    case "Gradient flow": return { n: SEGMENTS, animated: true, paint: () => Array.from({ length: SEGMENTS }, (_, i) => rgba(mix(c1, c2, tri(i / SEGMENTS + ph())))) };
    case "Rainbow": return { n: SEGMENTS, animated: false, paint: () => Array.from({ length: SEGMENTS }, (_, i) => rgba(hue(i / SEGMENTS))) };
    case "Rainbow flow": return { n: SEGMENTS, animated: true, paint: () => Array.from({ length: SEGMENTS }, (_, i) => rgba(hue(i / SEGMENTS + ph()))) };
    case "Color cycle": return { n: 1, animated: true, paint: () => [rgba(hue(ph()))] };
    case "Pulse": return { n: 1, animated: true, paint: () => [rgba(c1, 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(2 * Math.PI * ph() * 2)))] };
    default: return null;
  }
}
const STATE_LOOK = {
  idle: () => styled("Solid", liveColor("colorIdle", palette.Green), null),
  working: () => styled("Gradient flow", liveColor("colorWorking", palette.Orange), liveColor("colorWorking2", palette.Yellow), 1.5),
  waiting: () => styled("Pulse", liveColor("colorWaiting", palette.Blue), null),
  error: () => styled("Pulse", liveColor("colorError", palette.Red), null, 1.5),
  unknown: () => ({ n: 1, animated: false, paint: () => [[255, 255, 255, 0.35]] })
};
function usageLook(pct) {   // pct 0-100, or null = unavailable (striped, never shown as 0 %)
  if (pct === null) return { n: USAGE_SEGMENTS, animated: false, paint: () => Array.from({ length: USAGE_SEGMENTS }, (_, i) => [255, 255, 255, i % 2 ? 0.08 : 0.3]) };
  const on = pct >= 50 ? liveColor("colorHigh", palette.Green) : pct >= 20 ? liveColor("colorMid", palette.Yellow) : liveColor("colorLow", palette.Red);
  return { n: USAGE_SEGMENTS, animated: false, paint: () => Array.from({ length: USAGE_SEGMENTS }, (_, i) => (i + 0.5) / USAGE_SEGMENTS * 100 <= pct ? on.concat(1) : [255, 255, 255, 0.18]) };
}
// ---- live feed: user-supplied HTTPS JSON (see feed/README.md). The tweak cannot pass a completion block, so it
// fires a request (the response lands in the shared URL cache) and reads the cache back on its own tick. Nothing here blocks
// and nothing ever blocks. Every value is validated and fresh or it is unknown.
// Source names stored by older versions. "Live input" (settings written by something else) was removed: nothing wrote them.
const OLD_SOURCES = { "Static": "Manual",
  // The simulated demo sources were removed: a stored demo source reads the live feed (unknown until a Feed URL is set).
  "State (demo)": "State (live feed)", "Value (demo)": "Value (live feed)", "AI status (demo, not live)": "State (live feed)", "AI usage (demo, not live)": "Value (live feed)",
  "Demo: busy (not live)": "State (live feed)", "Demo: idle (not live)": "State (live feed)",
  "AI status (live input)": "State (live feed)", "AI usage (live input)": "Value (live feed)",
  "State (live input)": "State (live feed)", "Value (live input)": "Value (live feed)",
  "AI status (live feed)": "State (live feed)", "AI usage (live feed)": "Value (live feed)" };
function currentSource() {
  const stored = String(pref("mode"));
  return Object.prototype.hasOwnProperty.call(OLD_SOURCES, stored) ? OLD_SOURCES[stored] : stored;
}
const feedActive = () => /\(live feed\)$/.test(currentSource());
function feedUrl() { const u = String(pref("feedUrl") == null ? "" : pref("feedUrl")).trim(); return FEED_URL.test(u) ? u : null; }
function request(url, ignoreCache, timeout) {
  const target = ask(cls("NSURL"), "URLWithString:", url), req = target ? ask(cls("NSMutableURLRequest"), "requestWithURL:", target) : null;
  if (!req) return null;
  ask(req, "setTimeoutInterval:", timeout);
  if (ignoreCache) ask(req, "setCachePolicy:", 1);        // 1 = reload ignoring the local cache; the fresh response is still stored
  return req;
}
function textOf(data) {
  if (!data) return null;
  const made = ask(ask(cls("NSString"), "alloc"), "initWithData:encoding:", data, 4);
  return made == null ? null : String(made);
}
function readCache(url) {
  const req = request(url, false, 10), cached = req ? ask(ask(cls("NSURLCache"), "sharedURLCache"), "cachedResponseForRequest:", req) : null;
  return cached ? textOf(ask(cached, "data")) : null;
}
function fireFetch(url) {
  const req = request(url, true, 10), task = req ? ask(ask(cls("NSURLSession"), "sharedSession"), "dataTaskWithRequest:", req) : null;
  if (!task || !has(task, "resume")) return false;
  task.call("resume");
  return true;
}
const isInt = v => Number.isInteger(v);
function parseFeed(text, now) {
  if (typeof text !== "string" || !text.length || text.length > FEED_MAX_BYTES) return { why: "empty or oversize" };
  let d;
  try { d = JSON.parse(text); } catch (e) { return { why: "not JSON" }; }
  if (!d || d.v !== 1 || !isInt(d.observed_at) || !isInt(d.expires_at)) return { why: "bad shape" };
  if (d.expires_at - d.observed_at > 900 || d.observed_at > now + 60) return { why: "bad times" };
  if (now > d.expires_at) return { why: "expired " + Math.round(now - d.expires_at) + "s ago" };
  const rawState = d.state === undefined ? d.status && d.status.state : d.state;
  const state = CYCLE_STATES.includes(rawState) ? rawState : "unknown", usage = {};
  const candidates = d.values === undefined ? d.usage : d.values;
  const raw = candidates && typeof candidates === "object" && !Array.isArray(candidates) ? candidates : {};
  for (const key of Object.keys(raw).slice(0, 40)) {
    const w = raw[key];
    const amount = w && (w.value === undefined ? w.left : w.value);
    if (Object.keys(usage).length < MAX_METERS && METER_ID.test(key) && w && typeof w === "object" && !Array.isArray(w) && typeof amount === "number" && amount >= 0 && amount <= 100 &&
        (w.reset_at === undefined || (isInt(w.reset_at) && w.reset_at > now))) usage[key] = amount;
  }
  return { data: { observed: d.observed_at, expires: d.expires_at, state, usage } };
}
function feedData() { return feed.data && Date.now() / 1000 <= feed.data.expires ? feed.data : null; }
function feedUsage() {
  const d = feedData(), name = String(pref("feedMeter") == null ? "" : pref("feedMeter")).trim().toLowerCase();
  if (!d) return null;
  if (name) { const v = Object.prototype.hasOwnProperty.call(d.usage, name) ? d.usage[name] : undefined; return v === undefined ? null : v; }   // a named meter that is absent is unavailable, never another meter's value
  const all = Object.values(d.usage);
  return all.length ? Math.min(...all) : null;
}
function boundedFeedSummary(summary, previous) {
  const full = "feed " + summary;
  if (full.length <= MAX_LINE - 4) return full;
  const sep = " values=", at = summary.indexOf(sep);
  if (at < 0) return full; // Fixed diagnostic, not a user value set.
  const values = summary.slice(at + sep.length).split(",");
  const oldAt = previous ? previous.indexOf(sep) : -1;
  const oldValues = oldAt < 0 ? [] : previous.slice(oldAt + sep.length).split(",");
  const old = new Map(oldValues.map(v => [v.split("=")[0], v]));
  const current = new Set(values.map(v => v.split("=")[0]));
  const changed = values.filter(v => old.get(v.split("=")[0]) !== v);
  const removed = oldValues.map(v => v.split("=")[0]).filter(k => !current.has(k));
  const delta = changed.length || removed.length;
  const prefix = "feed " + summary.slice(0, at) + " values ";
  // An end-of-line fingerprint distinguishes even multiple changes beyond the visible sample.
  let hash = 2166136261;
  for (let i = 0; i < summary.length; i++) hash = Math.imul(hash ^ summary.charCodeAt(i), 16777619) >>> 0;
  const suffix = " #" + hash.toString(16).padStart(8, "0");
  const body = oldAt < 0 || !delta ? "sample=" + values.slice(0, 2).join(",") :
    (changed.length ? "changed=" + changed.join(",") : "") +
    (removed.length ? (changed.length ? " " : "") + "removed=" + removed.join(",") : "");
  return prefix + body.slice(0, Math.max(0, MAX_LINE - 4 - prefix.length - suffix.length)) + suffix;
}
function feedNote(summary, detail) {   // summary: logged when it changes; detail (host-free poll line): verbose only, bounded
  if (summary !== feed.last) {
    const line = boundedFeedSummary(summary, feed.last);
    feed.last = summary;
    say("feed", line); // Deduplicate after final formatting, not on a truncated full summary.
  }
  if (verbose() && feed.logs < MAX_FEED_LOGS) { feed.logs++; say("feedpoll", "feed " + detail, true); }
  else if (verbose() && feed.logs === MAX_FEED_LOGS) { feed.logs++; say("feedpoll", "poll detail: suppressed after " + MAX_FEED_LOGS, true); }
}
function feedTick(force) {
  const url = feedUrl();
  if (!url) { feed.data = null; feed.why = "no valid https URL"; feedNote("Feed URL is empty or not https://host/path - set it in this tweak's settings", "no valid https URL"); return; }
  const now = Date.now() / 1000, poll = clamp(Number(pref("feedPoll")) || 60, 30, 600), key = pref("mode") + "|" + url;
  if (key !== feed.key) { feed.key = key; feed.data = null; feed.firedAt = 0; feed.polls = 0; feed.why = "not polled"; force = true; }
  const text = readCache(url);
  if (force || now - feed.firedAt >= poll) { feed.firedAt = now; feed.polls++; feed.sent = fireFetch(url); }
  const parsed = text ? parseFeed(text, now) : { why: feed.sent ? "request sent, nothing in the URL cache yet" : "request could not be sent" };
  feed.data = parsed.data || null; feed.why = parsed.data ? "ok" : parsed.why;
  const via = text ? "cache" : "none";
  feedNote("via=" + via + " " + (parsed.data ? "valid state=" + parsed.data.state + " values=" + Object.keys(parsed.data.usage).sort().map(k => k + "=" + parsed.data.usage[k]).join(",") : "invalid: " + parsed.why.replace(/^expired \d+s ago$/, "expired")),
    "poll " + feed.polls + " via=" + via + " " + (parsed.data ? "valid age=" + Math.round(now - parsed.data.observed) + "s state=" + parsed.data.state + " values=" + Object.keys(parsed.data.usage).join(",") : "invalid: " + parsed.why));
}
function guardedFeed(force) {
  if (!feedActive()) return;
  try { feedTick(force); } catch (e) { errors++; say("error", "error in feed: " + String(e)); }
}
// The visual for the current settings, or null (unknown source/style/color: nothing is drawn).
function visual() {
  const source = currentSource();
  switch (source) {
    case "Manual": { const c1 = colorFrom("color", "customHex"), c2 = colorFrom("color2", "customHex2"); return c1 && c2 ? styled(pref("style") || "Solid", c1, c2) : null; }
    case "State (live feed)": { const d = feedData(); return STATE_LOOK[d ? d.state : "unknown"](); }
    case "Value (live feed)": return usageLook(feedUsage());
    default: return null;
  }
}
const rect = v => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite) ? v : null;
const plausible = b => !!b && b[2] > 0 && b[2] <= 250 && b[3] > 0 && b[3] <= 24;   // never draw outside a pill-sized view
const nameHit = name => HINTS.some(h => name.toLowerCase().includes(h));

// A list from SpringBoard is a JS array when the script lives there and a remote NSArray otherwise.
function each(list, fn, max) {
  if (!list) return;
  if (Array.isArray(list)) { list.slice(0, max).forEach(fn); return; }
  if (!has(list, "count") || !has(list, "objectAtIndex:")) return;
  const n = Math.min(Number(list.call("count")) || 0, max);
  for (let i = 0; i < n; i++) fn(list.call("objectAtIndex:", i));
}

// ---- overlay: one tagged UIView per host; removed on switch-off, unknown mode, and (remote mode) whenGone ----
function removeAll() {
  for (const entry of tracked) ask(entry.overlay, "removeFromSuperview");
  tracked.length = 0;
  syncAnimation();
}
function prune() {
  for (let i = tracked.length - 1; i >= 0; i--) if (!ask(tracked[i].overlay, "superview")) tracked.splice(i, 1);
}
function uiColor(c) {
  const k = cls("UIColor");
  return has(k, "colorWithRed:green:blue:alpha:") ? k.call("colorWithRed:green:blue:alpha:", c[0] / 255, c[1] / 255, c[2] / 255, c[3] === undefined ? 1 : c[3]) : null;
}
// Paints an overlay entry from a visual. Returns false when nothing could be drawn.
function paint(entry, vis) {
  if (!vis || entry.n !== vis.n) return false;
  const colors = vis.paint();
  const views = entry.segs.length ? entry.segs : [entry.overlay];
  for (let i = 0; i < views.length; i++) {
    const color = uiColor(colors[i]);
    if (!color) return false;
    views[i].call("setBackgroundColor:", color);
  }
  if (has(entry.overlay, "setAlpha:")) entry.overlay.call("setAlpha:", chosenAlpha());
  return true;
}
function layoutSegments(entry, bounds) {
  const w = bounds[2], h = bounds[3], n = entry.segs.length;
  entry.segs.forEach((seg, i) => seg.call("setFrame:", [i * w / n, 0, w / n + (i < n - 1 ? 0.5 : 0), h]));
  entry.w = w; entry.h = h;
}
const sameView = (a, b) => !!a && !!b && !!a.call("isEqual:", b);
const entryOf = view => tracked.find(e => sameView(e.overlay, view));
// Returns "placed", "updated", or the reason nothing was drawn.
function place(host, bounds) {
  if (!plausible(bounds)) return "bounds not pill-sized";
  if (!has(host, "addSubview:") || !has(host, "viewWithTag:")) return "host cannot take a subview";
  const vis = visual();
  if (!vis) return "no visual";
  const existing = host.call("viewWithTag:", TAG);
  if (existing) {
    const entry = entryOf(existing);
    if (entry && entry.n === vis.n && has(existing, "setFrame:") && has(existing, "layer")) {
      // Hooked layout passes can be frequent: touch SpringBoard only when the geometry changed. Colors are refreshed by
      // onPrefs, the 2 s scan and the animation timer, not here.
      if (entry.w !== bounds[2] || entry.h !== bounds[3]) {
        existing.call("setFrame:", bounds);
        const layer = existing.call("layer");
        if (has(layer, "setCornerRadius:")) layer.call("setCornerRadius:", bounds[3] / 2);
        if (entry.segs.length) layoutSegments(entry, bounds); else { entry.w = bounds[2]; entry.h = bounds[3]; }
      }
      return "updated";
    }
    // Unknown to this script run, or a different segment count: rebuild it.
    ask(existing, "removeFromSuperview");
    if (entry) tracked.splice(tracked.indexOf(entry), 1);
  }
  // A full list used to refuse every new pill for good (stale per-app pills kept their overlays), so after a few app
  // switches nothing new was colored. Evict the oldest overlay instead so the pill on screen now always gets one.
  if (tracked.length >= MAX_TRACKED) { const old = tracked.shift(); ask(old.overlay, "removeFromSuperview"); }
  const uiView = cls("UIView");
  if (!uiView || !has(uiView, "alloc")) return "no UIView";
  const make = frame => { const raw = uiView.call("alloc"); return has(raw, "initWithFrame:") ? raw.call("initWithFrame:", frame) : null; };
  const overlay = make(bounds);
  if (!overlay || ["setUserInteractionEnabled:", "setAutoresizingMask:", "setBackgroundColor:", "setFrame:",
    "setTag:", "removeFromSuperview", "layer"].some(s => !has(overlay, s))) return "overlay unusable";
  const layer = overlay.call("layer");
  if (!has(layer, "setCornerRadius:")) return "no corner radius";
  const entry = { overlay, host, segs: [], n: vis.n, w: bounds[2], h: bounds[3] };
  if (vis.n > 1) {
    if (!has(layer, "setMasksToBounds:") || !has(overlay, "addSubview:")) return "no clipping for segments";
    for (let i = 0; i < vis.n; i++) {
      const seg = make([0, 0, 1, 1]);
      if (!seg || ["setUserInteractionEnabled:", "setBackgroundColor:", "setFrame:"].some(s => !has(seg, s))) return "segment unusable";
      seg.call("setUserInteractionEnabled:", false);
      entry.segs.push(seg);
    }
    layer.call("setMasksToBounds:", true);
    layoutSegments(entry, bounds);
    entry.segs.forEach(seg => overlay.call("addSubview:", seg));
  }
  overlay.call("setUserInteractionEnabled:", false);
  overlay.call("setAutoresizingMask:", 18);
  overlay.call("setTag:", TAG);
  layer.call("setCornerRadius:", bounds[3] / 2);
  if (!paint(entry, vis)) return "no color";
  host.call("addSubview:", overlay);
  tracked.push(entry);
  whenGone(overlay, "removeFromSuperview", 0);   // remote mode: SpringBoard removes it if jinsb goes away first
  return "placed";
}
// ---- animation: one 0.15 s timer, running only while an animated visual is on screen ----
// Repaints every drawn overlay from the current settings. An overlay whose segment count no longer fits (a state change such as
// idle -> working) is rebuilt in place on its own host. Returns false, with everything removed, when nothing can be drawn.
function repaintAll() {
  const vis = visual();
  if (!vis) { removeAll(); return false; }
  for (const entry of tracked.slice()) {
    if (entry.n !== vis.n) {
      const host = entry.host, b = rect(ask(host, "bounds"));
      ask(entry.overlay, "removeFromSuperview");
      tracked.splice(tracked.indexOf(entry), 1);
      if (b) place(host, b);
    } else if (!paint(entry, vis)) { removeAll(); return false; }
  }
  return true;
}
function syncAnimation() {
  const want = switchedOn && tracked.length > 0 && (() => { const v = visual(); return !!v && v.animated; })();
  if (want && !animStop) animStop = every(FRAME_SECONDS, () => {
    frames++;
    try { prune(); if (!tracked.length || !repaintAll()) syncAnimation(); } catch (e) { errors++; say("error", "error in frame: " + String(e)); }
  });
  else if (!want && animStop) { animStop(); animStop = null; }
}

// ---- finding views ----
function windowList() {
  const out = [];
  each(ask(cls("UIWindow"), "allWindowsIncludingInternalWindows:onlyVisibleWindows:", true, false), w => out.push(w), MAX_WINDOWS);
  if (out.length) return out;
  const shared = ask(cls("UIApplication"), "sharedApplication");
  each(ask(ask(shared, "connectedScenes"), "allObjects"), scene =>
    each(ask(scene, "windows"), w => out.push(w), MAX_WINDOWS), 8);
  return out;
}
function describe(view, name, via, parentPath, win, lvl) {
  const bounds = rect(ask(view, "bounds"));
  const frame = bounds ? rect(ask(view, "convertRect:toView:", bounds, null)) || rect(ask(view, "frame")) : null;
  return { view, name, via, chain: parentPath.slice(-6).reverse().join("<"), bounds, frame, win, lvl,
    hidden: ask(view, "isHidden") === true, alpha: Number(ask(view, "alpha")),
    known: KNOWN.includes(name), hit: via === null, plausible: plausible(bounds) };
}
// Depth-first over every window, bounded by total nodes, nodes per window, depth and record count.
function walk() {
  const out = { records: [], seen: 0, truncated: false, windows: [] };
  let inWindow = 0;
  const visit = (view, depth, parentPath, host, below, win, lvl) => {
    if (out.seen >= MAX_NODES || inWindow >= MAX_WINDOW_NODES || depth > MAX_DEPTH) { out.truncated = true; return; }
    out.seen++; inWindow++;
    const name = nameOf(view), path = parentPath.concat(name), hit = nameHit(name);
    const level = hit ? 0 : host ? below + 1 : 0;
    const under = !hit && host && level <= 3 ? host : null;
    if ((hit || under) && out.records.length < MAX_RECORDS && ask(view, "tag") !== TAG) {
      const record = describe(view, name, under, parentPath, win, lvl);
      if (hit || record.plausible) out.records.push(record);
    }
    each(ask(view, "subviews"), sub => visit(sub, depth + 1, path, hit ? name : under, level, win, lvl), 500);
  };
  each(windowList(), win => {
    const wname = nameOf(win), lvl = Number(ask(win, "windowLevel"));
    out.windows.push(wname + "@" + lvl);
    inWindow = 0;
    visit(win, 0, [], null, 0, wname, lvl);
  }, MAX_WINDOWS);
  return out;
}
// Exact-class lookup through jinsb's native views(); cheap, used between full walks.
function fast() {
  const out = [], names = learned && !KNOWN.includes(learned) ? KNOWN.concat(learned) : KNOWN;
  for (const name of names) if (cls(name)) each(views(name), v => out.push(describe(v, name, null, [], "?", 0)), 16);
  return out;
}
function rank(a, b) {
  return (b.known - a.known) || (b.hit - a.hit) || ((b.frame ? b.frame[1] : 0) - (a.frame ? a.frame[1] : 0));
}

// ---- discovery ----
// stage: "start" | "tick" | "switch". One short log line, only when it differs from the previous one.
function scan(stage) {
  if (!switchedOn) return;
  prune();
  // Something drawn earlier may need a different look now (a setting changed without onPrefs, the feed went stale).
  if (tracked.length) repaintAll();
  let result = null, cands = fast();
  const idle = !tracked.length && !cands.length;
  // Walks: always at start; on switch-on or a pref change when nothing is drawn; on every 3rd tick while nothing is drawn,
  // at most MAX_AUTO_WALKS times.
  const wantWalk = stage === "start" || (idle && (stage === "switch" || (autoWalks > 0 && ticks % 3 === 0)));
  if (wantWalk) {
    if (stage === "tick") autoWalks--;
    result = walk();
    const found = result.records;
    cands = found.concat(cands.filter(c => !found.some(r => r.view.call("isEqual:", c.view))));
  }
  cands.sort(rank);
  const eligible = cands.filter(c => c.plausible && !c.hidden);
  let placed = null;
  if (!visual()) { removeAll(); placed = "mode unknown: nothing drawn"; }
  else if (eligible.length) {
    const best = eligible[0], same = eligible.filter(c => c.name === best.name && c.via === best.via).slice(0, MAX_OVERLAYS);
    if (!best.via) learned = best.name;
    placed = same.map(c => place(c.view, c.bounds)).join("/") + " on " + best.name + (best.via ? " (inside " + best.via + ")" : "") + " x" + same.length;
  } else if (cands.length) placed = "matches found but none pill-sized and visible";
  syncAnimation();
  if (wantWalk || placed) {
    const outcome = (placed || "no overlay").replace(/\b(placed|updated)\b/g, "drawn").replace(/(drawn)(\/drawn)+/g, "$1");
    const cut = result && result.truncated ? " (scan truncated)" : "";
    const placement = "result " + outcome + cut;
    if (placement !== lastPlacement) { lastPlacement = placement; say("walk", placement); }
    if (result) say("walkdetail", "walk windows=" + result.windows.length + " [" + result.windows.slice(0, 10).join(" ") + "] nodes=" + result.seen + (result.truncated ? " TRUNCATED" : "") + " matches=" + result.records.length + " " + (placed || "no overlay"), true);
  }
}
function guarded(stage) {
  try { scan(stage); } catch (e) { errors++; say("error", "error in " + stage + ": " + String(e)); }
}

// ---- jinsb wiring ----
onSwitch(on => {
  if (switchedOn !== (on === true)) say("switch", "switch " + (on === true ? "on" : "off"));
  switchedOn = on === true;
  try { readyStore(VERSION + "|" + (switchedOn ? "on" : "off")); } catch (e) { say("error", "error in switch: " + String(e)); }
  if (!switchedOn) { removeAll(); return; }
  guardedFeed(false);
  guarded("switch");
});
// Link buttons: a switch in Settings works as a button. Turning it on opens the link. A resident tweak may have no setPref (seen on the
// phone: "setPref is not a function"), so a switch is read as a change (off to on opens once) and is put back off only where setPref exists.
function openLinks() {
  for (const key in LINKS) {
    try {
      const now = pref(key) === true, was = linkSeen[key] === true;
      linkSeen[key] = now;
      if (!now || was) continue;
      const url = ask(cls("NSURL"), "URLWithString:", LINKS[key]), app = ask(cls("UIApplication"), "sharedApplication");
      if (url && app) ask(app, "openURL:options:completionHandler:", url, {}, null);
      if (typeof setPref === "function") { linkSeen[key] = false; setPref(key, false); }
    } catch (e) { say("error", "link " + key + " failed: " + String(e)); }
  }
}
for (const key in LINKS) linkSeen[key] = pref(key) === true;
onPrefs(() => {
  openLinks();
  guardedFeed(false);
  if (!repaintAll()) return;
  if (switchedOn && !tracked.length) guarded("switch");
  syncAnimation();
});

// The pill's own layout passes are an extra trigger for the two classes that have evidence. didMoveToWindow covers a pill
// that is created or re-attached for a newly opened app before it ever lays out with real bounds.
for (const name of KNOWN) {
  const k = cls(name);
  if (!k || !has(k, "instancesRespondToSelector:")) continue;
  for (const selector of ["layoutSubviews", "didMoveToWindow"]) {
    if (!k.call("instancesRespondToSelector:", selector)) continue;
    const ok = hook(name, selector, (self, orig) => {
      const result = orig();
      if (switchedOn) place(self, rect(ask(self, "bounds")));
      return result;
    });
    say("hook." + name + "." + selector, "hook " + name + "." + selector + " " + (ok ? "installed" : "refused"), ok);
  }
}

// A fresh JS context can be injected twice into the same SpringBoard process. The main thread's dictionary
// survives JS contexts but resets on process restart. This holds only version/enabled banner state, never feed data.
try {
  if (readyStore() !== VERSION + "|on") {
    say("start", "v" + VERSION + " ready");
    readyStore(VERSION + "|on");
  }
} catch (e) { say("error", "error in start: " + String(e)); say("start", "v" + VERSION + " ready"); }
guardedFeed(false);
guarded("start");
every(TICK_SECONDS, () => {
  flushLogs();
  ticks++;
  if (!switchedOn) return;
  guardedFeed(false);
  guarded("tick");
});
