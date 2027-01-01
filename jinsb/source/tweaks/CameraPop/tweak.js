// Camera Pop 0.3.0 for jinsb, iOS 27 (iPhones with Camera Control). EXPERIMENTAL: not confirmed on a device.
//
// Camera Control replaces PullOver's always-visible handle. Default ("Clicks"): double click it and your recent apps (or
// favorites) pop out at the right edge; each single click moves the highlight on; hold a click to open the highlighted app
// as a PullOver-style overlay; double click again to close the menu. Other modes ("Double click": keep the second click held,
// slide or wait, let go; "Hold") are in the settings. Nothing is on screen until the menu opens.
//
// Based on PullOver Pro 1.1.2 by Jond_ie (github.com/Jond-ie/jinsb-repo), which is based on PullOver by c1d3r (Will Smillie).
// Both are GPL-3.0, and so is this file (see LICENSE next to it). What is taken from PullOver Pro, with changes: the app
// hosting (scene, presenter, keyboard), the window and slide-in panel, the recent/favorite app lookup, the close rules and
// the SBCaptureHardwareButton recognizer-target trick. New here: the Camera Control state machine and the popup.
//
// What is known from source and what is a guess is listed in docs/camera-pop.md. Every line this tweak logs starts with
// "[CameraPop]" and the first presses are logged in detail so that a guess can be replaced by what was seen.

const VERSION = "0.3.0";
const MARGIN = 50;                          // what stays visible of the screen beside an open app
const ROW = 58, ICON = 42, POP_W = 72;      // popup: one app, its icon, the width of the column
const CAMERA = "com.apple.camera";
const TARGET = "SBCaptureHardwareButton", ACTION = "_captureButtonGestureRecognizerAction:";
const BACKDROP = "camerapop-backdrop";      // name of our own recognizer; every other recognizer is iOS's Camera Control

const bool = k => { const v = pref(k); return v === true || v === 1 || v === "true" || v === "1"; };
const num = (k, d) => { const v = Number(pref(k)); return isFinite(v) && pref(k) !== "" && pref(k) != null ? v : d; };
const L = (...a) => log("[CameraPop] " + a.map(x => String(x)).join(" "));
const shared = (name, accessor) => { const c = cls(name); return has(c, accessor || "sharedInstance") ? c.call(accessor || "sharedInstance") : null; };
const has = (obj, sel) => !!obj && !!obj.call("respondsToSelector:", sel);
const make = name => cls(name).alloc();
const color = name => cls("UIColor").call(name);
const clamp = (v, low, high) => Math.min(Math.max(v, low), high);
const round3 = v => typeof v === "number" ? Math.round(v * 1000) / 1000 : v;
const fmt = v => Array.isArray(v) ? "[" + v.map(round3).join(", ") + "]" : String(round3(v));
function each(list, fn) {
  if (Array.isArray(list)) list.forEach(fn);
  else if (list) for (let i = 0, n = list.count(); i < n; i++) fn(list.call("objectAtIndex:", i));
}

let ui = null;                              // the window and its views, built once
let W = 0, H = 0;
let pinned = null, frontApp = null, frontKnown = false;   // frontApp: null on the Home Screen
let open = false, closing = false, landscape = false, on = true, testing = false;
let pop = null;                             // the popup: { view, tag, label, rows, apps, index }
let hosted = null;                          // { app, view, presenter, scene, forward, keyboard }
let openId = 0, made = 0, testId = 0;
// One Camera Control press. id changes at the end of each press so that timers of an earlier one do nothing.
const cc = { menuPrev: -1, inMenu: false, done: false, menuTap: 0, menuTimer: 0, ours: false, id: 0, shown: false, slide: false, anchor: null, base: 0, key: null, t0: 0, second: false, waiting: false, wait: 0, lo: null, hi: null, lastLogged: 0 };

// The block-based animation methods can't be used from a script.
function animate(seconds, curve, change) {
  const view = cls("UIView");
  view.call("beginAnimations:context:", null, null);
  try {
    view.call("setAnimationDuration:", seconds);
    view.call("setAnimationCurve:", curve);                   // 0 ease in and out, 2 ease out
    view.call("setAnimationBeginsFromCurrentState:", true);
    change();
  } finally { view.call("commitAnimations"); }
}

// ---- hosting (from PullOver Pro) ----
function setForeground(scene, value) {
  const settings = scene.settings().mutableCopy();
  settings.call("setForeground:", value);
  if (value) settings.call("setOccluded:", false);
  scene.call("updateSettings:withTransitionContext:", settings, null);
}
// While a script waits for SpringBoard's answer, jinsb runs hooks that fire in the meantime inside that wait: a finger let
// go while an app is being hosted would host it a second time. So hosting and its end happen one after the other.
const steps = [];
let busy = false;
function inTurn(step) {
  steps.push(step);
  if (busy) return;
  busy = true;
  while (steps.length) { try { steps.shift()(); } catch (e) { L("hosting", String(e)); } }
  busy = false;
}
function stopHosting() {
  openId++;                                 // a wait for a scene ends here too
  inTurn(unhost);
}
function unhost() {
  endKeyboard();
  const h = hosted; hosted = null;
  if (!h) return;
  if (on) after(0.4, unfitKeyboard); else unfitKeyboard();    // full size again once the keyboard is gone
  if (h.view) h.view.removeFromSuperview();
  h.presenter.deactivate();
  h.presenter.invalidate();
  // Only if this tweak brought it forward, and not if it was opened for real since.
  if (h.forward && h.app !== frontApp && h.scene.isValid()) setForeground(h.scene, false);
}
// null while the app has no process yet. SpringBoard ends if it is asked to lock the keyboard to nothing.
const focusTarget = scene => cls("SBKeyboardFocusTarget").call("targetForFBScene:", scene);
function lockKeyboard(scene) {
  const focus = cls("UIApplication").sharedApplication().keyboardFocusController(), target = focusTarget(scene);
  if (!target || !has(focus, "deferFromSBWindowScene:toTarget:lockReason:")) { L("no keyboard for", pinned); return null; }
  const lock = focus.call("deferFromSBWindowScene:toTarget:lockReason:", ui.scene, target, cls("SBKeyboardFocusLockReason").transientOverlayOwningKeyboard());
  if (lock) whenGone(lock, "invalidate", 0);
  return lock;
}
// iOS draws the keyboard in a window of its own over the whole screen; the same scale and offset as the app's put it in its
// place. They are animations that never end, so the window itself stays unchanged and SpringBoard can take them off.
let keys = null;                            // the layer of the keyboard window while it is scaled
function keyboardWindow() {
  const focus = cls("UIApplication").sharedApplication().keyboardFocusController();
  const input = has(focus, "inputUISceneController") && focus.inputUISceneController();
  return input ? input.hostingWindow() : null;
}
const travel = () => W - MARGIN;
function fitKeyboard(window) {
  if (!hosted) return;
  window = window || keyboardWindow();
  if (!window) return;                      // made when an app first needs it: the hook below comes back
  const layer = keys = window.layer();
  for (const [path, value] of [["transform.scale", travel() / W], ["transform.translation.x", MARGIN / 2]]) {
    const a = cls("CABasicAnimation").call("animationWithKeyPath:", path);
    a.call("setFromValue:", value);
    a.call("setToValue:", value);
    a.call("setDuration:", 1e9);
    a.call("setRemovedOnCompletion:", false);
    layer.call("addAnimation:forKey:", a, "camerapop." + path);
  }
  whenGone(layer, "removeAllAnimations", 0);
  if (!hosted) { keys = layer; unfitKeyboard(); }             // closed in the meantime
}
function unfitKeyboard() {
  if (!keys || hosted) return;
  const layer = keys;
  keys = null;
  for (const path of ["transform.scale", "transform.translation.x"]) layer.call("removeAnimationForKey:", "camerapop." + path);
  if (hosted) fitKeyboard();                                  // opened in the meantime
}
hooked("SBInputUISceneController", "scenePresenter:didPresentScene:", (self, orig, presenter, scene) => {
  orig();
  if (!hosted) return;
  try {
    // Here SpringBoard has not noted the new window as the keyboard's yet, only its presenter knows it.
    fitKeyboard(has(presenter, "hostingWindowForScene:") ? presenter.call("hostingWindowForScene:", scene) : null);
  } catch (e) { L("keyboard", String(e)); }
});
function endKeyboard() {
  if (!hosted || !hosted.keyboard) return;
  hosted.keyboard.invalidate();
  hosted.keyboard = null;
}
function sceneOf(app) {
  const usual = shared("FBSceneManager").call("sceneWithIdentifier:", "sceneID:" + app + "-default");
  if (usual && usual.isValid()) return usual;
  let found = null;                         // an app with several windows names its scenes differently
  each(cls("UIApplication").sharedApplication().sceneManager().call("externalApplicationSceneHandlesForBundleIdentifiers:", [app]).allObjects(), handle => {
    const scene = found ? null : handle.sceneIfExists();
    if (scene && scene.isValid()) found = scene;
  });
  return found;
}
function host(app, scene) {
  const forward = !scene.settings().isForeground();
  if (forward) setForeground(scene, true);
  const presenter = scene.uiPresentationManager().call("createPresenterWithIdentifier:", "izip.camerapop." + ++made);    // SpringBoard ends if a name is in use
  if (!presenter) { if (forward) setForeground(scene, false); return false; }
  hosted = { app, presenter, scene, forward, view: null, keyboard: null };
  presenter.activate();
  const view = hosted.view = presenter.presentationView();
  if (!view) { unhost(); return false; }
  if (has(view, "setCurrentPresentationContext:")) {          // what modifyPresentationContext: does with its block's result
    const context = presenter.presentationContext().mutableCopy();
    context.call("setAppearanceStyle:", 2);                   // live content, not a snapshot
    context.call("setBackgroundColorWhileNotHosting:", color("clearColor"));
    context.call("setBackgroundColorWhileHosting:", color("clearColor"));
    view.call("setCurrentPresentationContext:", context);
  }
  const scale = travel() / W;
  view.call("setTransform:", [scale, 0, 0, scale, 0, 0]);
  view.call("setFrame:", [0, 0, travel(), H * scale]);
  view.call("setAlpha:", 0);
  ui.content.addSubview_(view);
  const h = hosted;
  after(SETTLE, () => reveal(h, SETTLE));
  if (open && !h.keyboard) takeKeyboard();
  return true;
}
// The view is black until the app has drawn its first frame. contentState 2 = ready.
const SETTLE = 0.08, GIVE_UP = 1.5;
function reveal(h, waited) {
  if (h !== hosted) return;
  if (waited < GIVE_UP && h.scene.contentState() !== 2) { after(0.03, () => reveal(h, waited + 0.03)); return; }
  ui.spinner.stopAnimating();
  animate(0.15, 2, () => h.view.call("setAlpha:", 1));
}
function takeKeyboard() {
  hosted.keyboard = lockKeyboard(hosted.scene);
  fitKeyboard();
  const id = openId;
  after(1, () => { if (id === openId) fitKeyboard(); });      // the focus moves a little later
}
function say(text) { ui.message.setText_(text); ui.message.setHidden_(false); ui.symbol.setHidden_(false); ui.spinner.stopAnimating(); }
// An app that is not running has no scene, or an old one without a process: start it and look for up to 6 seconds.
function waitForScene(app, id, attempt) {
  if (id !== openId || !open || hosted) return;
  const scene = sceneOf(app);
  if (id !== openId) return;                // closed while it was looking
  if (scene && focusTarget(scene) && host(app, scene)) return;
  if (attempt === 0) cls("UIApplication").sharedApplication().call("launchApplicationWithIdentifier:suspended:", app, true);
  if (attempt >= 20) { L(app, scene ? "has a scene but no process" : "has no scene"); say("This app did not start. Open it once, then pop it again."); return; }
  after(0.3, () => inTurn(() => waitForScene(app, id, attempt + 1)));
}
function beginHosting() {
  if (hosted && !steps.length) return;
  ui.message.setHidden_(true); ui.symbol.setHidden_(true);
  if (frontApp === pinned) return say("This app is already open on screen, so it can't be pulled over right now.");
  ui.spinner.startAnimating();
  const app = pinned, id = ++openId;
  inTurn(() => waitForScene(app, id, 0));
}

// ---- the overlay: one panel that slides in from the right edge ----
function move(progress) {                   // 0 closed, 1 open
  ui.slider.call("setTransform:", [1, 0, 0, 1, -travel() * progress, 0]);
  ui.backdrop.call("setAlpha:", progress);
}
// The window exists only while there is something to show: a popup, an open overlay, or one that is still sliding out.
function syncWindow() {
  if (!ui) return;
  const want = !!pop || open || closing;
  if (ui.hidden === !want) return;
  ui.hidden = !want;
  ui.window.setHidden_(!want);
}
function openApp(app) {                     // the popup's result: this app as the overlay (replacing the one that is open)
  pinned = app;
  closing = false;
  if (open) stopHosting();
  open = true;
  syncWindow();
  animate(0.3, 2, () => move(1));
  beginHosting();
}
function close() {
  if (!open) return;
  open = false;
  closing = true;
  const id = ++openId;
  endKeyboard();
  animate(0.3, 2, () => move(0));
  after(0.32, () => {
    if (open || id !== openId) return;
    closing = false;
    stopHosting();
    ui.spinner.stopAnimating();
    syncWindow();
  });
}
function closeNow() {                       // no animation: the tweak was switched off, or the screen locked
  cc.ours = false; cc.id++; testId++; testing = false;
  open = false; closing = false;
  stopHosting();
  if (pop) { const p = pop; pop = null; p.view.removeFromSuperview(); p.tag.removeFromSuperview(); }
  if (ui) { ui.spinner.stopAnimating(); move(0); syncWindow(); }
}
function closeAll() { hidePopup(); close(); }
const iconOf = app => cls("UIImage").call("_applicationIconImageForBundleIdentifier:format:scale:", app, 2, device.scale);

// ---- which apps ----
// Favorites are names as on the Home Screen, or bundle identifiers.
let favorites = null;
function readFavorites() {
  const wanted = String(pref("favorites") || "").split(",").map(s => s.trim()).filter(Boolean), found = new Set(), missing = [];
  let names = null, ids = null;
  for (const text of wanted) {
    if (/^[\w-]+(\.[\w-]+)+$/.test(text)) { found.add(text); continue; }
    if (!names) {
      const all = shared("SBApplicationController"), get = key => all.call("valueForKeyPath:", "allInstalledApplications." + key);
      ids = get("bundleIdentifier"); names = get("displayName");
      if (!Array.isArray(ids) || !Array.isArray(names) || ids.length !== names.length) { ids = []; names = []; }
      names = names.map(n => typeof n === "string" ? n.toLowerCase() : "");
    }
    const at = names.indexOf(text.toLowerCase());
    if (at < 0) missing.push(text); else found.add(ids[at]);
  }
  if (missing.length) L("no app called", missing.join(", "));
  return [...found];
}
function listApps() {
  if (pref("source") === "Favorites") return favorites = favorites || readFavorites();
  const apps = new Set(), count = Math.max(num("count", 5) + 1, 2);      // one more: the app in front is left out
  each(shared("SBMainSwitcherControllerCoordinator").recentAppLayouts(), layout => {
    if (apps.size >= count) return;
    let first = true;
    each(layout.allItems(), item => { if (first && has(item, "bundleIdentifier")) apps.add(item.bundleIdentifier()); first = false; });
  });
  return [...apps];
}
// The app in front can't be pulled over itself, so it is not offered.
function candidates() {
  return listApps().filter(a => a && a !== frontApp).slice(0, Math.max(1, Math.round(num("count", 5))));
}
function appName(app) {
  const found = shared("SBApplicationController").call("applicationWithBundleIdentifier:", app);
  return (has(found, "displayName") && found.displayName()) || app;
}

// ---- the popup ----
function tick() { if (bool("haptics") && ui && ui.haptic) ui.haptic.impactOccurred(); }
function zoom(i, big) {
  const row = pop && pop.rows[i]; if (!row) return;
  const s = big ? 1.3 : 1;
  row.layer().call("setZPosition:", big ? 3 : 2);
  animate(0.15, 2, () => row.call("setTransform:", [s, 0, 0, s, 0, 0]));
}
function highlight(i) {
  const p = pop; if (!p || !p.rows[i]) return;
  const old = p.index; p.index = i;
  if (old !== i) zoom(old, false);
  zoom(i, true);
  p.label.setText_(appName(p.apps[i]));
  animate(0.12, 2, () => p.tag.call("setFrame:", [W - POP_W - 178, p.y + i * ROW + (ROW - 30) / 2, 170, 30]));
  tick();
}
function showPopup() {
  if (pop || !ui) return false;
  const apps = candidates();
  if (!apps.length) { L("no apps to show (source:", pref("source") || "Recent apps", ")"); return false; }
  const height = apps.length * ROW, y = clamp(H * num("popY", 0.66) - height / 2, 70, H - 70 - height);
  const view = make("UIView").call("initWithFrame:", [W - POP_W, y, POP_W, height]);
  view.setBackgroundColor_(color("secondarySystemBackgroundColor").call("colorWithAlphaComponent:", 0.92));
  view.layer().call("setCornerRadius:", POP_W / 2);
  const rows = apps.map((app, i) => {
    const icon = make("UIImageView").call("initWithFrame:", [(POP_W - ICON) / 2, i * ROW + (ROW - ICON) / 2, ICON, ICON]);
    icon.setImage_(iconOf(app));
    icon.setContentMode_(1);                                  // aspect fit
    view.addSubview_(icon);
    return icon;
  });
  const tag = make("UIView").call("initWithFrame:", [W - POP_W - 178, y, 170, 30]);
  tag.setBackgroundColor_(color("secondarySystemBackgroundColor").call("colorWithAlphaComponent:", 0.92));
  tag.layer().call("setCornerRadius:", 15);
  const label = make("UILabel").call("initWithFrame:", [10, 0, 150, 30]);
  label.setTextColor_(color("labelColor"));
  label.setTextAlignment_(2);                                 // right
  tag.addSubview_(label);
  view.call("setAlpha:", 0); tag.call("setAlpha:", 0);
  view.call("setTransform:", [1, 0, 0, 1, POP_W + 10, 0]);
  ui.pop.addSubview_(tag);
  ui.pop.addSubview_(view);
  pop = { view, tag, label, rows, apps, index: -1, y };
  syncWindow();
  animate(0.22, 2, () => {
    view.call("setAlpha:", 1); tag.call("setAlpha:", 1);
    view.call("setTransform:", [1, 0, 0, 1, 0, 0]);
    if (!open) ui.backdrop.call("setAlpha:", 0.35);
  });
  highlight(0);
  return true;
}
function hidePopup() {
  const p = pop; if (!p) return;
  pop = null;
  animate(0.2, 2, () => {
    p.view.call("setAlpha:", 0); p.tag.call("setAlpha:", 0);
    p.view.call("setTransform:", [1, 0, 0, 1, POP_W + 10, 0]);
    if (!open) ui.backdrop.call("setAlpha:", 0);
  });
  after(0.24, () => { p.view.removeFromSuperview(); p.tag.removeFromSuperview(); syncWindow(); });
}

// ---- Camera Control ----
// What the phone showed (Camera Control Probe 0.3.0, iOS 27.0.1): SpringBoard's Camera Control recognizer is a FULL-press
// recognizer. Its action is called with state 1 when the button is clicked all the way (and again with state 1 for the
// first updates), 2 while it is held, 3 when it is let go, 4 if cancelled. Light presses and slides without a click never
// reached SpringBoard in that log; Camera handles those itself. While the button is clicked, UIKit hands the recognizer
// _UIDynamicButton objects (about every 50 ms) with _position = [NaN, y] and _normalizedForce, and y followed the finger
// (-0.19 ... 0.09 in three ordinary clicks). So: a double click opens the menu, and a finger sliding along the button
// while it is held down moves the highlight by y. A press that this tweak takes is taken from began to ended and never
// reaches iOS; any other press goes to iOS untouched.
let diagCount = 0, posLogs = 0, lastRead = 0;
const warned = new Set();
function diagnose(r, state) {
  if (!bool("diagnostics") || diagCount >= 40) return;
  diagCount++;
  const bits = ["recognizer state=" + state];
  try { bits.push("name=" + r.name()); } catch (e) { bits.push("name=?"); }
  try { bits.push("down=" + String(r.call("pressDownTimestamp"))); } catch (e) { bits.push("down=?"); }
  L(bits.join(" | "));
}
function eligible() {
  const m = shared("SBLockScreenManager"), phone = shared("SBTelephonyManager", "sharedTelephonyManager");
  if (!on || !ui) return "the tweak is off or not ready";
  if (landscape) return "the phone is sideways";
  if (!frontKnown) return "the app in front is not known yet (open any app once)";
  if (frontApp === CAMERA) return "Camera is in front";
  if (m && m.isUILocked()) return "the phone is locked";
  if (has(phone, "incomingCallExists") && phone.incomingCallExists()) return "a call is coming in";
  return null;
}
const mode = () => { const v = pref("trigger"); return v === "Hold" || v === "Double click" ? v : "Clicks"; };
const doubleMode = () => mode() !== "Hold";
const clicksMode = () => mode() === "Clicks";      // double click opens; clicks turn; hold opens the app; double click closes
function pressKey(r) { try { const k = r.call("pressDownTimestamp"); return k === null || k === undefined ? null : String(k); } catch (e) { return null; } }
function cameraControl(r) {
  const state = r.state();
  diagnose(r, state);
  if (bool("logOnly")) return false;
  if (state === 1) {
    // The action is called with state 1 again for the first updates of the same press: the press time tells them apart.
    const key = pressKey(r);
    if (cc.ours && (key ? key === cc.key : Date.now() - cc.t0 < 1500)) return true;
    const why = eligible();
    if (why) { if (!warned.has(why)) { warned.add(why); L("Camera Control left to iOS:", why); } cc.ours = false; return false; }
    begin(key);
    return true;
  }
  if (!cc.ours) {
    if (state === 3 && !warned.has("3 without 1")) { warned.add("3 without 1"); L("saw state 3 without state 1: this recognizer may be discrete, and a press cannot be held"); }
    return false;
  }
  if (state >= 3) finish(state === 3);
  return true;
}
function begin(key) {
  const id = ++cc.id;
  const second = doubleMode() && cc.waiting;              // a second click inside the double click time
  cc.waiting = false; cc.wait++;                           // the pending quick-press action, if any, is cancelled
  Object.assign(cc, { ours: true, key, t0: Date.now(), shown: false, slide: false, anchor: null, base: 0, lo: null, hi: null, second, inMenu: false, done: false });
  if (clicksMode() && pop) return beginInMenu(id);
  if (second) { L("double click: menu"); engage(); return; }
  if (!doubleMode()) after(num("holdDelay", 0.3), () => { if (cc.ours && cc.id === id && !cc.shown) engage(); });
}
// The menu opens: pop the apps out.
function engage() {
  cc.shown = showPopup();
  if (cc.shown && clicksMode()) { cc.menuTap = 0; armMenuTimer(); }
  else if (cc.shown && !cc.slide) cycle(cc.id);
}
// Clicks mode, menu already open. A press that follows a click by less than the double click time closes the menu (or opens
// the highlighted app, by setting) at once; a press held longer than the hold time opens the highlighted app; a quick single
// click moves the highlight on when it is let go (no waiting: a second click then only closes what was turned a step).
function beginInMenu(id) {
  cc.inMenu = true;
  const quick = cc.menuTap && Date.now() - cc.menuTap < clamp(num("doubleTime", 0.45), 0.2, 1) * 1000;
  if (quick) {
    cc.menuTap = 0; cc.done = true;
    const p = pop, app = p && p.apps[cc.menuPrev >= 0 && cc.menuPrev < p.apps.length ? cc.menuPrev : p.index];   // what was highlighted before the first click of the pair turned it
    L("double click: " + (pref("menuDouble") === "Open the highlighted app" ? "open the highlighted app" : "close the menu"));
    hidePopup();
    if (pref("menuDouble") === "Open the highlighted app" && app) openApp(app);
    return;
  }
  after(clamp(num("openHold", 0.5), 0.3, 1.5), () => {
    if (!cc.ours || cc.id !== id || !pop || cc.done) return;
    cc.done = true;
    const p = pop, app = p.apps[p.index];
    L("hold: open the highlighted app");
    hidePopup();
    if (app) openApp(app);
  });
}
function finishInMenu(ended) {
  if (cc.done || !ended || !pop) return;
  cc.menuPrev = pop.index;
  highlight((pop.index + 1) % pop.apps.length);
  cc.menuTap = Date.now();
  armMenuTimer();
}
// The menu does not stay for ever: it goes after some seconds without a click.
function armMenuTimer() {
  const t = ++cc.menuTimer, secs = clamp(num("menuSeconds", 10), 3, 60);
  after(secs, () => { if (cc.menuTimer === t && pop && !cc.ours) { L("menu timed out"); hidePopup(); } });
}
// Without a slide, holding steps through the apps, so that something works with the press alone.
function cycle(id) {
  if (!bool("autoCycle")) return;
  after(clamp(num("stepSeconds", 0.9), 0.2, 3), () => {
    if (!cc.ours || cc.id !== id || !pop || cc.slide) return;
    highlight((pop.index + 1) % pop.apps.length);
    cycle(id);
  });
}
// y of the finger on Camera Control, from the button object UIKit hands over. null when there is none yet (it is NaN at first).
function readY(set) {
  let list = null;
  if (Array.isArray(set)) list = set;
  else if (has(set, "allObjects")) { const all = set.allObjects(); list = Array.isArray(all) ? all : null; }
  const b = list && list[0];
  if (!b || !has(b, "_position")) return null;
  const p = b.call("_position");
  const y = Array.isArray(p) ? Number(p[1]) : NaN;
  return isFinite(y) ? y : null;
}
function moved(y) {
  if (cc.lo === null || y < cc.lo) cc.lo = y;
  if (cc.hi === null || y > cc.hi) cc.hi = y;
  if (bool("diagnostics") && posLogs < 25 && (posLogs === 0 || Math.abs(y - cc.lastLogged) > 0.03)) { posLogs++; cc.lastLogged = y; L("finger y =", fmt(y)); }
  if (cc.anchor === null) { cc.anchor = y; return; }
  const step = Math.max(num("slideStepY", 0.12), 0.005), d = y - cc.anchor;
  if (!cc.slide) {
    if (Math.abs(d) < step / 2) return;
    cc.slide = true;
    if (!cc.shown) engage();                                // hold mode: a slide opens the menu before the hold time
    if (!pop) return;
    cc.base = pop.index < 0 ? 0 : pop.index;
    L("slide detected: y moved", fmt(d), "from", fmt(cc.anchor));
  }
  if (!pop) return;
  const sign = bool("reverseSlide") ? -1 : 1;
  const i = clamp(cc.base + Math.round(sign * d / step), 0, pop.apps.length - 1);
  if (i !== pop.index) highlight(i);
}
function finish(ended) {
  const p = pop, shown = cc.shown, second = cc.second;
  cc.id++; cc.ours = false;
  if (cc.inMenu) return finishInMenu(ended);
  if (shown && clicksMode()) { if (cc.lo !== null) L("finger y range", fmt(cc.lo), "to", fmt(cc.hi), cc.slide ? "(slide used)" : "(no slide)"); return; }
  if (!shown) {
    if (!ended) return;
    if (doubleMode() && !second) return waitForSecond();
    return shortPress();
  }
  if (cc.lo !== null) L("finger y range", fmt(cc.lo), "to", fmt(cc.hi), cc.slide ? "(slide used)" : "(no slide)");
  hidePopup();
  const app = p && p.apps[p.index];
  if (ended && app) openApp(app);
}
// Double click mode: one click alone does what a quick press does, but only once no second click has come.
function waitForSecond() {
  cc.waiting = true;
  const w = ++cc.wait;
  after(clamp(num("doubleTime", 0.45), 0.2, 1), () => { if (cc.waiting && cc.wait === w) { cc.waiting = false; shortPress(); } });
}
function shortPress() {
  if (open) return close();
  if (pref("shortPress") === "Nothing") return;
  cls("UIApplication").sharedApplication().call("launchApplicationWithIdentifier:suspended:", CAMERA, false);
}

// A script can't make a class, so our recognizers call a method of one SpringBoard already has. The object is only ever a
// target. The recognizer's name says whose it is: iOS's own Camera Control recognizers have another name and are handled above.
hooked(TARGET, ACTION, (self, orig, recognizer) => {
  let name = null;
  try { name = recognizer.name(); } catch (e) { name = null; }
  if (name === BACKDROP) {                  // an error must end here: iOS's own method would take SpringBoard down with our recognizer
    try { closeAll(); } catch (e) { L("backdrop", String(e)); }
    return;
  }
  let took = false;
  try { took = cameraControl(recognizer); } catch (e) { L("camera control", String(e)); took = false; }
  if (!took) return orig();
});
// The finger's place while the button is held. Only read during a press this tweak took, and never more than every 25 ms
// (UIKit sends these about every 7 to 50 ms). The original always runs.
hooked("_UIAbstractDynamicButtonGestureRecognizer", "_dynamicButtonsChanged:withEvent:", (self, orig, set, event) => {
  const result = orig();
  if (!cc.ours) return result;
  try {
    const now = Date.now();
    if (now - lastRead < 25) return result;
    lastRead = now;
    const y = readY(set);
    if (y !== null) moved(y);
  } catch (e) { if (!warned.has("pos")) { warned.add("pos"); L("finger position", String(e)); } }
  return result;
});
// Observers only: they show which way a real press goes through SpringBoard, and never change it.
let seen = 0;
const observe = what => (self, orig, ...args) => {
  orig();
  if (bool("diagnostics") && seen < 40) { seen++; try { L(what, "args", args.map(String).join(", "), "| our press:", cc.ours); } catch (e) { } }
};
hooked(TARGET, "_handleButtonDownAtTimestamp:isAccessibilityEvent:", observe("button down"));
hooked(TARGET, "_handleButtonUpAtTimestamp:forDownTimestamp:isAccessibilityEvent:", observe("button up"));

// ---- what the first run tells us about the Camera Control classes ----
function chunks(title, lines) {
  let text = "";
  for (const line of lines) {
    if (text.length + line.length > 600) { L(title, text); text = ""; }
    text += (text ? " | " : "") + line;
  }
  if (text) L(title, text);
}
function survey() {
  const klass = cls(TARGET);
  const interesting = /slide|swipe|touch|pan|gesture|recogni|press|click|button|event|position|light|force|hold|tap|capture|stage/i;
  try {
    const methods = String(klass._shortMethodDescription()).split("\n").map(s => s.trim()).filter(s => s && interesting.test(s));
    L(TARGET, "methods:", methods.length);
    chunks("method", methods.slice(0, 40));
  } catch (e) { L("survey methods", String(e)); }
  try {
    const sb = cls("UIApplication").sharedApplication(), button = has(sb, "captureHardwareButton") ? sb.captureHardwareButton() : null;
    if (!button) return L("SpringBoard has no captureHardwareButton object");
    const ivars = String(button._ivarDescription()).split("\n").map(s => s.trim()).filter(s => s && /recogni|gesture|slide|touch|press|click|state/i.test(s));
    chunks("ivar", ivars.slice(0, 30));
    L("_clickCountToActivateApp =", String(button.call("valueForKey:", "_clickCountToActivateApp")));
  } catch (e) { L("survey ivars", String(e)); }
}

// ---- window ----
function gesture(kind, name, view) {
  const g = make(kind).call("initWithTarget:action:", ui.target, ACTION);
  g.setName_(name);
  view.addGestureRecognizer_(g);
  return g;
}
function layout() {
  const height = H * travel() / W;
  ui.slider.call("setTransform:", [1, 0, 0, 1, 0, 0]);
  ui.slider.call("setFrame:", [travel(), 0, W, H]);
  ui.content.call("setFrame:", [MARGIN, (H - height) / 2, travel(), height]);
  ui.spinner.call("setCenter:", [travel() / 2, height / 2]);
  ui.symbol.call("setFrame:", [travel() / 2 - 60, height / 2 - 120, 120, 120]);
  ui.message.call("setFrame:", [16, height / 2 + 20, travel() - 32, 80]);
}
function build() {
  if (ui) return;
  if (!cls(TARGET)) return L(TARGET, "does not exist: this iPhone may have no Camera Control, or iOS renamed it. Nothing was changed.");
  const app = cls("UIApplication").sharedApplication(), scene = app.windowSceneManager().embeddedDisplayWindowScene();
  if (!scene) return L("no window scene");
  const size = scene.screen().bounds();
  W = Math.min(size[2], size[3]); H = Math.max(size[2], size[3]);

  // Touches that hit nothing of ours go to what is below: both classes are made for that.
  const window = make("SBFTouchPassThroughWindow").call("initWithWindowScene:role:debugName:", scene, null, "CameraPop");
  ui = { window, scene, hidden: true, target: make(TARGET) };
  window.setHidden_(true);
  window.call("setFrame:", [0, 0, W, H]);
  window.call("setWindowLevel:", 1999);                       // below alerts
  window.setBackgroundColor_(color("clearColor"));
  whenGone(window, "setHidden:", 1);

  ui.backdrop = make("UIView").call("initWithFrame:", [0, 0, W, H]);
  ui.backdrop.setBackgroundColor_(color("blackColor").call("colorWithAlphaComponent:", 0.5));
  ui.backdrop.call("setAlpha:", 0);
  gesture("UITapGestureRecognizer", BACKDROP, ui.backdrop);
  window.addSubview_(ui.backdrop);

  ui.slider = make("SBFTouchPassThroughView").call("initWithFrame:", [0, 0, W, H]);
  window.addSubview_(ui.slider);
  ui.content = make("UIView").call("initWithFrame:", [0, 0, 0, 0]);
  ui.content.setBackgroundColor_(color("secondarySystemBackgroundColor"));
  ui.content.layer().call("setCornerRadius:", 12);
  ui.content.setClipsToBounds_(true);
  ui.slider.addSubview_(ui.content);
  ui.spinner = make("UIActivityIndicatorView").call("initWithActivityIndicatorStyle:", 101);      // large
  ui.content.addSubview_(ui.spinner);
  ui.message = make("UILabel").call("initWithFrame:", [0, 0, 0, 0]);
  ui.symbol = make("UIImageView").call("initWithImage:", cls("UIImage").call("systemImageNamed:", "rectangle.on.rectangle.slash"));
  ui.symbol.setTintColor_(color("secondaryLabelColor"));
  ui.symbol.setContentMode_(1);
  ui.symbol.setHidden_(true);
  ui.content.addSubview_(ui.symbol);
  ui.message.setNumberOfLines_(3);
  ui.message.setTextAlignment_(1);                            // center
  ui.message.setHidden_(true);
  ui.content.addSubview_(ui.message);

  ui.pop = make("SBFTouchPassThroughView").call("initWithFrame:", [0, 0, W, H]);      // above the overlay, so the popup can switch apps
  window.addSubview_(ui.pop);
  ui.haptic = make("UIImpactFeedbackGenerator").call("initWithStyle:", 1);
  layout();
  landscape = app.activeInterfaceOrientation() >= 3;
  probeFront(app);
  L("ready", VERSION + ", screen", W + " x " + H, "| front app:", frontKnown ? frontApp : "unknown");
  if (bool("diagnostics")) survey();
  if (bool("selfTest")) selfTest();
}
// A guess: SpringBoard's own accessibility code asks for the app in front this way. If it is missing, the first change of the
// front app fills it in, and until then Camera Control is left to iOS.
function probeFront(app) {
  try {
    if (!has(app, "_accessibilityFrontMostApplication")) return;
    const front = app.call("_accessibilityFrontMostApplication");
    frontApp = has(front, "bundleIdentifier") ? front.bundleIdentifier() : null;
    frontKnown = true;
  } catch (e) { L("front app", String(e)); }
}
// Shows the popup and opens the second app with no Camera Control involved, to tell a broken popup from a missing signal.
function selfTest() {
  if (testing || !ui || !on) return;
  setPref("selfTest", false);
  testing = true;
  const id = ++testId, ok = () => id === testId && pop;
  L("self-test: popup now, then the second app opens");
  if (!showPopup()) { testing = false; return L("self-test: nothing to show"); }
  after(1.2, () => { if (ok() && pop.apps.length > 1) highlight(1); });
  after(2.6, () => {
    const p = pop, app = ok() && p.apps[p.index];
    if (!app) { testing = false; return; }
    hidePopup();
    openApp(app);
    L("self-test: opened", app);
    after(0.5, () => { testing = false; });
  });
}

// ---- when to close ----
function hooked(cname, sel, fn) {
  try { if (hook(cname, sel, fn) === false) L("hook failed:", cname, sel); } catch (e) { L("hook error:", cname, sel, String(e)); }
}
const locked = () => { const m = shared("SBLockScreenManager"); return !!m && !!m.isUILocked(); };
hooked("SBLockStateAggregator", "_updateLockState", (self, orig) => {
  orig();
  try { if (ui && self.lockState() !== 0 && (open || pop)) closeNow(); } catch (e) { L("lock", String(e)); }
});
// SBWallpaperController is told about every rotation.
hooked("SBWallpaperController", "activeInterfaceOrientationDidChangeToOrientation:willAnimateWithDuration:fromOrientation:", (self, orig, to) => {
  orig();
  landscape = to >= 3;
  try { if (ui && landscape && (open || pop)) closeAll(); } catch (e) { L("rotation", String(e)); }
});
// As the trip home starts, together with iOS's own animation. unlockedEnvironmentMode 1 = Home Screen.
hooked("SBFluidSwitcherViewController", "layoutStateTransitionCoordinator:transitionDidBeginWithTransitionContext:", (self, orig, coordinator, context) => {
  orig();
  try {
    if (!open || !bool("closeOnHome")) return;
    const mode = s => has(s, "unlockedEnvironmentMode") ? s.unlockedEnvironmentMode() : 0;
    const to = mode(context.toLayoutState());
    if (to === 1) return close();
    const from = mode(context.fromLayoutState());
    if (from > 1 && to > 1 && from !== to) close();           // between an app and the App Switcher
  } catch (e) { L("transition", String(e)); }
});
hooked("SpringBoard", "frontDisplayDidChange:", (self, orig, display) => {
  orig();
  try {
    frontApp = has(display, "bundleIdentifier") ? display.bundleIdentifier() : null;
    frontKnown = true;
    if (!open) return;
    if (frontApp === pinned || (!frontApp && bool("closeOnHome"))) return close();
    if (frontApp) return;
    // Going home sends every app to the background, the pulled-over one too: attach it again.
    after(0.5, () => { if (open) { stopHosting(); beginHosting(); } });
  } catch (e) { L("front display", String(e)); }
});
hooked("SBControlCenterController", "_willPresent", (self, orig) => { try { if (open || pop) closeAll(); } catch (e) { L("control center", String(e)); } orig(); });
hooked("SBCoverSheetPresentationManager", "_prepareForPresentationTransitionForUserGesture:", (self, orig) => { try { if (open || pop) closeAll(); } catch (e) { L("cover sheet", String(e)); } orig(); });
hooked("SBApplication", "_didExitWithContext:", (self, orig) => { orig(); try { if (open && hosted && self.bundleIdentifier() === pinned) close(); } catch (e) { L("app exit", String(e)); } });

onPrefs(() => {
  favorites = null;
  if (ui && bool("selfTest")) { try { selfTest(); } catch (e) { testing = false; L("self-test", String(e)); } }
});
onSwitch(value => {
  on = !!value;
  try { if (!on) closeNow(); else if (ui && bool("selfTest")) selfTest(); } catch (e) { L("switch", String(e)); }
});
after(1, () => { try { build(); } catch (e) { L("build", String(e)); } });
