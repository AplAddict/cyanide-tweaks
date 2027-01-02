// Camera Pop 0.6.1 for jinsb, iOS 27 (iPhones with Camera Control), developed on an iPhone18,2 with iOS 27.0.1.
//
// Camera Control replaces PullOver's always-visible handle: double click it and your recent apps (or favorites) pop out at the
// right edge; each single click moves the highlight on; hold a click to open the highlighted app as a PullOver-style overlay;
// double click again to close the menu. Optionally the same menu comes out where you hold at the edge of the screen and pull
// inward. Nothing is on screen until then.
//
// Credits. Adapted from PullOver Pro 1.1.2 by Jond_ie (github.com/Jond-ie/jinsb-repo), which is based on PullOver by c1d3r (Will
// Smillie). Both are GPL-3.0, and so is this file (see LICENSE next to it). Taken from PullOver Pro, with changes: the app
// hosting (scene, presenter, keyboard), the window and slide-in panel, the recent/favorite app lookup, the close rules and
// the SBCaptureHardwareButton recognizer-target trick.
//
// New here: the Camera Control click menu, the popup and the edge hold.
//
// What is confirmed on a phone and what is not: docs/camera-pop.md. The tweak logs one line at start, its errors, and one line
// per hold at a screen edge; every line starts with "[CameraPop]".

const VERSION = "0.6.2";
const MARGIN = 50;                          // what stays visible of the screen beside an open app
const ROW = 58, ICON = 42, POP_W = 72;      // popup: one app, its icon, the width of the column
const CAMERA = "com.apple.camera";
const EDGE_W = 48, EDGE_TOP = 0.05, EDGE_BOTTOM = 0.95, PULL = 36, STEP = 3;   // the strip at each side that takes the hold (width; top and bottom as fractions of the height), how far inward a hold is pulled to bring the menu out, and the movement under which a finger is not looked at again
const POP_Y = 0.66, MENU_SECONDS = 20;      // where the popup sits (fraction of the height), and how long an idle menu stays
const TARGET = "SBCaptureHardwareButton", ACTION = "_captureButtonGestureRecognizerAction:";
const BACKDROP = "camerapop-backdrop", ICON_TAP = "camerapop-icon:", EDGE = "camerapop-edge:";      // name of our own recognizer; every other recognizer is iOS's Camera Control

const bool = k => { const v = pref(k); return v === true || v === 1 || v === "true" || v === "1"; };
// A setting that is missing or not a number is its default; every number stays inside the range of its slider.
const num = (k, d, low, high) => { const v = pref(k), n = typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN; return clamp(isFinite(n) ? n : d, low, high); };
const clamp = (v, low, high) => Math.min(Math.max(v, low), high);
const L = (...a) => log("[CameraPop] " + a.map(x => String(x)).join(" "));
const shared = (name, accessor) => { const c = cls(name); return has(c, accessor || "sharedInstance") ? c.call(accessor || "sharedInstance") : null; };
const has = (obj, sel) => !!obj && !!obj.call("respondsToSelector:", sel);
const make = name => cls(name).alloc();
const color = name => cls("UIColor").call(name);
function each(list, fn) {
  if (Array.isArray(list)) list.forEach(fn);
  else if (list) for (let i = 0, n = list.count(); i < n; i++) fn(list.call("objectAtIndex:", i));
}

let ui = null;                              // the window and its views, built once
let W = 0, H = 0;
let pinned = null, frontApp = null, frontKnown = false;   // frontApp: null on the Home Screen
let open = false, closing = false, landscape = false, on = true;
let pop = null;                             // the popup: { view, tag, label, rows, apps, index, y, side, tagX }
let edge = null;                            // a hold at the edge of the screen while the finger is down: { side, x0, lx, ly, done, view }
const fading = new Set();                   // popups that are fading out
let hosted = null;                          // { app, view, presenter, scene, forward, keyboard }
let openId = 0, made = 0;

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
function edgeSides() { const v = pref("edge"); return v === "Right" ? ["R"] : v === "Left" ? ["L"] : v === "Both" ? ["L", "R"] : []; }
// The strips at the edges take touches, so they are there only when the setting asks for them and nothing makes us step aside.
function syncEdge() {
  if (!ui || !ui.edges) return 0;
  // Not while the menu is out or an app is open, except under a finger that is still down from the hold that brought the menu
  // out: a recognizer that is switched off is cancelled, and a hidden strip may be too; the finger goes on sliding over the icons.
  const allowed = blocked() ? [] : edgeSides(), sides = (pop || open || closing) && !edge ? [] : allowed;
  const hold = num("edgeHold", 0.35, 0.2, 1), inApp = !!frontApp;
  // In an app the hold is watched by a recognizer of the system gesture layer, which takes no touches from the app. On the
  // Home Screen it is a strip of our own: that is where the system layer was not needed.
  for (const e of ui.edges) {
    e.view.setHidden_(inApp || !sides.includes(e.side));
    if (e.hold !== hold) { e.hold = hold; e.g.setMinimumPressDuration_(hold); }
  }
  if (ui.sys) {
    const wanted = inApp && sides.length > 0;
    if (ui.sys.on !== wanted) { ui.sys.on = wanted; ui.sys.g.setEnabled_(wanted); }
    if (ui.sys.hold !== hold) { ui.sys.hold = hold; ui.sys.g.setMinimumPressDuration_(hold); }
  }
  if (!allowed.length) edge = null;
  return inApp ? 0 : sides.length;
}
function syncWindow() {
  if (!ui) return;
  const strips = syncEdge();
  const want = !!pop || open || closing || strips > 0;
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
  cc.ours = false; cc.id++; cc.waiting = false; cc.wait++; cc.menuTimer++; edge = null;
  open = false; closing = false;
  stopHosting();
  if (pop) { const p = pop; pop = null; dropPopup(p); }
  fading.forEach(dropPopup); fading.clear();                  // their timers do not run while the tweak is off
  if (ui) { ui.spinner.stopAnimating(); move(0); syncWindow(); }
}
function closeAll() { hidePopup(); close(); }
function dropPopup(p) { p.view.removeFromSuperview(); p.tag.removeFromSuperview(); }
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
const appCount = () => Math.round(num("count", 5, 2, 7));
function listApps() {
  if (pref("source") === "Favorites") return favorites = favorites || readFavorites();
  const apps = new Set(), count = appCount() + 1;          // one more: the app in front is left out
  each(shared("SBMainSwitcherControllerCoordinator").recentAppLayouts(), layout => {
    if (apps.size >= count) return;
    let first = true;
    each(layout.allItems(), item => { if (first && has(item, "bundleIdentifier")) apps.add(item.bundleIdentifier()); first = false; });
  });
  return [...apps];
}
// The app in front can't be pulled over itself, so it is not offered.
function candidates() {
  return listApps().filter(a => a && a !== frontApp).slice(0, appCount());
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
  animate(0.12, 2, () => p.tag.call("setFrame:", [p.tagX, p.y + i * ROW + (ROW - 30) / 2, 170, 30]));
  tick();
}
function showPopup(side, at) {      // at: the height the menu is centred on (the finger); by default lower on the screen
  if (pop || !ui) return false;
  side = side < 0 ? -1 : 1;                                 // 1: at the right edge, -1: at the left
  const apps = candidates();
  if (!apps.length) { L("no apps to show"); return false; }
  const height = apps.length * ROW, y = clamp((at === undefined ? H * POP_Y : at) - height / 2, 70, H - 70 - height);
  const x = side > 0 ? W - POP_W : 0, tagX = side > 0 ? x - 178 : POP_W + 8, off = side * (POP_W + 10);
  const view = make("UIView").call("initWithFrame:", [x, y, POP_W, height]);
  view.setBackgroundColor_(color("secondarySystemBackgroundColor").call("colorWithAlphaComponent:", 0.92));
  view.layer().call("setCornerRadius:", POP_W / 2);
  const rows = apps.map((app, i) => {
    const icon = make("UIImageView").call("initWithFrame:", [(POP_W - ICON) / 2, i * ROW + (ROW - ICON) / 2, ICON, ICON]);
    icon.setImage_(iconOf(app));
    icon.setContentMode_(1);                                  // aspect fit
    view.addSubview_(icon);
    if (bool("tapIcons")) {                                   // a clear view over the whole row takes the tap
      const hit = make("UIView").call("initWithFrame:", [0, i * ROW, POP_W, ROW]);
      hit.setBackgroundColor_(color("clearColor"));
      gesture("UITapGestureRecognizer", ICON_TAP + i, hit);
      view.addSubview_(hit);
    }
    return icon;
  });
  const tag = make("UIView").call("initWithFrame:", [tagX, y, 170, 30]);
  tag.setBackgroundColor_(color("secondarySystemBackgroundColor").call("colorWithAlphaComponent:", 0.92));
  tag.layer().call("setCornerRadius:", 15);
  const label = make("UILabel").call("initWithFrame:", [10, 0, 150, 30]);
  label.setTextColor_(color("labelColor"));
  label.setTextAlignment_(side > 0 ? 2 : 0);                  // towards the icons
  tag.addSubview_(label);
  view.call("setAlpha:", 0); tag.call("setAlpha:", 0);
  view.call("setTransform:", [1, 0, 0, 1, off, 0]);
  ui.pop.addSubview_(tag);
  ui.pop.addSubview_(view);
  pop = { view, tag, label, rows, apps, index: -1, y, side, tagX };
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
  fading.add(p);
  if (edge && edge.done) edge = null;                       // what is left of the hold that brought it out shows nothing
  animate(0.2, 2, () => {
    p.view.call("setAlpha:", 0); p.tag.call("setAlpha:", 0);
    p.view.call("setTransform:", [1, 0, 0, 1, p.side * (POP_W + 10), 0]);
    if (!open) ui.backdrop.call("setAlpha:", 0);
  });
  after(0.24, () => { if (fading.delete(p)) dropPopup(p); syncWindow(); });
}

// ---- Camera Control ----
// Measured on the phone (iOS 27.0.1): SpringBoard's Camera Control recognizer reports full clicks only. Its action runs with
// state 1 when the button is clicked (and again with state 1 for the first updates of the same press), 2 while it is held,
// 3 when it is let go and 4 if cancelled. Light presses and slides never reach it. A press this tweak takes is taken from
// start to end and never reaches iOS; any other press goes to iOS untouched.
// One Camera Control press at a time: id changes when it ends, so that the timers of an earlier one do nothing.
const cc = { ours: false, id: 0, key: null, t0: 0, second: false, opening: false, inMenu: false, done: false, waiting: false, wait: 0, menuTap: 0, menuPrev: -1, menuTimer: 0 };
function blocked() {
  const m = shared("SBLockScreenManager"), phone = shared("SBTelephonyManager", "sharedTelephonyManager");
  return !on || !ui || landscape || !frontKnown || frontApp === CAMERA || (m && m.isUILocked()) || (has(phone, "incomingCallExists") && phone.incomingCallExists());
}
const doubleTime = () => num("doubleTime", 0.45, 0.25, 0.8);
function pressKey(r) { try { const k = r.call("pressDownTimestamp"); return k === null || k === undefined ? null : String(k); } catch (e) { return null; } }
function cameraControl(r) {
  const state = r.state();
  if (state === 1) {
    const key = pressKey(r);
    if (cc.ours && (key ? key === cc.key : Date.now() - cc.t0 < 1500)) return true;
    if (blocked()) { cc.ours = false; cc.waiting = false; cc.wait++; return false; }      // iOS has this press; a click still waiting is not also answered here
    try { begin(key); } catch (e) { cc.ours = false; throw e; }       // not ours after all: iOS gets the whole press
    return true;
  }
  if (!cc.ours) return false;
  if (state >= 3) finish(state === 3);
  return true;
}
function begin(key) {
  const id = ++cc.id, second = cc.waiting;                 // second: a click within the double click time of a lone click
  cc.waiting = false; cc.wait++;                           // the pending quick-press action, if any, is cancelled
  Object.assign(cc, { ours: true, key, t0: Date.now(), second, opening: false, inMenu: false, done: false });
  if (pop) return beginInMenu(id);
  if (second && showPopup()) { cc.opening = true; cc.menuTap = 0; armMenuTimer(); }
}
// The menu is open. A press within the double click time of a click closes it (or opens the highlighted app, by setting);
// a press held for the hold time opens the highlighted app; a quick click moves the highlight on when it is let go.
function beginInMenu(id) {
  cc.inMenu = true;
  if (cc.menuTap && Date.now() - cc.menuTap < num("closeTime", 0.3, 0.15, 0.8) * 1000) {
    cc.menuTap = 0; cc.done = true;
    const p = pop, app = p && p.apps[cc.menuPrev >= 0 && cc.menuPrev < p.apps.length ? cc.menuPrev : p.index];   // what was highlighted before the first click of the pair
    hidePopup();
    if (pref("menuDouble") === "Open the highlighted app" && app) openApp(app);
    return;
  }
  after(num("openHold", 0.7, 0.4, 2), () => {
    if (!cc.ours || cc.id !== id || !pop || cc.done) return;
    cc.done = true;
    const app = pop.apps[pop.index];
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
  const t = ++cc.menuTimer;
  after(MENU_SECONDS, () => { if (cc.menuTimer === t && pop) hidePopup(); });
}
function finish(ended) {
  const second = cc.second, opening = cc.opening;
  cc.id++; cc.ours = false;
  if (cc.inMenu) return finishInMenu(ended);
  if (opening || !ended) return;
  if (!second) return waitForSecond();
  shortPress();
}
// One click alone does what a quick press does, but only once no second click has come.
function waitForSecond() {
  cc.waiting = true;
  const w = ++cc.wait;
  after(doubleTime(), () => { if (cc.waiting && cc.wait === w) { cc.waiting = false; if (!blocked()) shortPress(); } });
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
  if (name && name.startsWith("camerapop-")) {   // ours; an error must end here: iOS's own method would take SpringBoard down with our recognizer
    try { touched(name, recognizer); } catch (e) { L(name, String(e)); }
    return;
  }
  let took = false;
  try { took = cameraControl(recognizer); } catch (e) { L("camera control", String(e)); took = false; }
  if (!took) return orig();
});

// ---- taps and holds on our own views ----
function touched(name, r) {
  if (name === BACKDROP) return closeAll();
  if (name.startsWith(ICON_TAP)) return tappedIcon(Number(name.slice(ICON_TAP.length)), r);
  if (name === EDGE + "S") return heldInApp(r);
  if (name.startsWith(EDGE)) return heldEdge(name.slice(EDGE.length) === "L" ? "L" : "R", r);
}
function tappedIcon(i, r) {
  if (r.state() !== 3 || !pop || !bool("tapIcons")) return;
  const app = pop.apps[i];
  if (!app) return;
  cc.done = true;                                            // a Camera Control hold still running must not open another
  hidePopup();
  openApp(app);
}
// Hold at the edge, then pull inward: the same menu comes out on that side. Letting go leaves it there to tap an icon.
function holdBegan(side, x, y, where, view) {
  edge = { side, x0: x, lx: x, ly: y, done: false, view };
  L("edge hold", side, "at", Math.round(x), Math.round(y), where, "front:", frontApp || "Home Screen");
  tick();
}
function endHold() { edge = null; syncWindow(); }            // the finger is up: the strip or the system hold may go now
function holdMoved(side, state, x, y) {
  if (!edge || edge.side !== side) return;
  if (state >= 3) return endHold();
  if (state !== 2 || (Math.abs(x - edge.lx) < STEP && Math.abs(y - edge.ly) < STEP)) return;      // touch events come many times a second
  edge.lx = x; edge.ly = y;
  if (edge.done) return slideOver(x, y);
  if ((side === "R" ? edge.x0 - x : x - edge.x0) < PULL) return;
  edge.done = true;
  if (showPopup(side === "R" ? 1 : -1, y)) armMenuTimer();
}
// The finger is still down after the menu came out: the icon under it grows and its name follows (letting go opens nothing; tap).
function slideOver(x, y) {
  const p = pop;
  if (!p) return;
  const near = p.side > 0 ? x >= W - POP_W - 30 : x <= POP_W + 30;
  const i = Math.floor((y - p.y) / ROW);
  if (!near || i < 0 || i >= p.apps.length || i === p.index) return;
  highlight(i);
  armMenuTimer();
}
function heldEdge(side, r) {                                 // the strip of our own, on the Home Screen
  const state = r.state();
  if (state === 1) {
    if (pop || open || closing || blocked() || !edgeSides().includes(side)) { edge = null; return; }
    const at = r.call("locationInView:", ui.window);
    return holdBegan(side, Number(at[0]), Number(at[1]), "strip");
  }
  if (!edge) return;
  const at = state === 2 ? r.call("locationInView:", ui.window) : [0, 0];
  holdMoved(side, state, Number(at[0]), Number(at[1]));
}
let looked = 0;
function heldInApp(r) {                                      // a still hold anywhere; only one that begins at a chosen edge counts
  const state = r.state();
  if (state === 1) {
    edge = null;
    if (pop || open || closing || blocked() || !frontApp) return;
    const view = r.view(), at = r.call("locationInView:", view), x = Number(at[0]), y = Number(at[1]);
    const side = x <= EDGE_W ? "L" : x >= W - EDGE_W ? "R" : null;
    if (!side || !edgeSides().includes(side) || y < H * EDGE_TOP || y > H * EDGE_BOTTOM) {
      if (looked++ < 3) L("hold in an app at", Math.round(x), Math.round(y), "is not at a chosen edge (screen", Math.round(W), "x", Math.round(H) + ")");
      return;
    }
    return holdBegan(side, x, y, "system", view);
  }
  if (!edge) return;
  if (state >= 3) return endHold();
  if (state !== 2) return;
  const at = r.call("locationInView:", edge.view);
  holdMoved(edge.side, state, Number(at[0]), Number(at[1]));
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
// A recognizer of the system gesture layer (the one the keyboard swipes of jinsb's ClipLog use) sees touches in every app and takes
// none from them: it does not cancel or delay them, and it begins only after a hold that has hardly moved.
function makeSystemHold() {
  try {
    const manager = has(cls("_UISystemGestureManager"), "sharedInstance") ? cls("_UISystemGestureManager").sharedInstance() : null, screen = cls("UIScreen").mainScreen();
    if (!has(manager, "addGestureRecognizer:toDisplayWithIdentity:") || !has(screen, "displayIdentity")) return L("no system gesture manager: the edge hold works on the Home Screen only");
    const g = make("UILongPressGestureRecognizer").call("initWithTarget:action:", ui.target, ACTION);
    g.setName_(EDGE + "S");
    g.setCancelsTouchesInView_(false); g.setDelaysTouchesBegan_(false); g.setDelaysTouchesEnded_(false);
    g.setAllowableMovement_(14);
    g.setEnabled_(false);
    manager.call("addGestureRecognizer:toDisplayWithIdentity:", g, screen.displayIdentity());
    whenGone(g, "setEnabled:", 0);                            // (when jinsb runs the script itself and goes away)
    ui.sys = { g, on: false, hold: 0 };
  } catch (e) { L("system gesture", String(e)); }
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

  ui.edges = ["L", "R"].map(s => {
    const view = make("UIView").call("initWithFrame:", [s === "L" ? 0 : W - EDGE_W, H * EDGE_TOP, EDGE_W, H * (EDGE_BOTTOM - EDGE_TOP)]);
    view.setBackgroundColor_(color("clearColor"));
    view.setHidden_(true);
    const g = gesture("UILongPressGestureRecognizer", EDGE + s, view);
    g.setAllowableMovement_(10000);
    window.addSubview_(view);
    return { side: s, view, g, hold: 0 };
  });
  ui.backdrop = make("UIView").call("initWithFrame:", [0, 0, W, H]);
  ui.backdrop.setBackgroundColor_(color("blackColor").call("colorWithAlphaComponent:", 0.5));
  ui.backdrop.call("setAlpha:", 0);
  gesture("UITapGestureRecognizer", BACKDROP, ui.backdrop);
  window.addSubview_(ui.backdrop);
  makeSystemHold();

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
  L("ready", VERSION);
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
// ---- when to close ----
function hooked(cname, sel, fn) {
  try { if (hook(cname, sel, fn) === false) L("hook failed:", cname, sel); } catch (e) { L("hook error:", cname, sel, String(e)); }
}
hooked("SBLockStateAggregator", "_updateLockState", (self, orig) => {
  orig();
  try { if (ui && self.lockState() !== 0 && (open || pop)) closeNow(); syncWindow(); } catch (e) { L("lock", String(e)); }
});
// SBWallpaperController is told about every rotation.
hooked("SBWallpaperController", "activeInterfaceOrientationDidChangeToOrientation:willAnimateWithDuration:fromOrientation:", (self, orig, to) => {
  orig();
  landscape = to >= 3;
  try { if (ui && landscape && (open || pop)) closeAll(); syncWindow(); } catch (e) { L("rotation", String(e)); }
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
    hidePopup();                                              // it lists the apps of the one it was called in
    syncWindow();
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

// Link buttons: a switch in Settings works as a button. Turning it on opens the link; the switch is put back off where jinsb allows it.
const LINKS = { openSite: "https://isaaczipperstein.com/", openX: "https://x.com/AplAddict" };
const linkSeen = { openSite: !!pref("openSite"), openX: !!pref("openX") };
function openLinks() {
  for (const key in LINKS) {
    try {
      const now = !!pref(key), was = linkSeen[key];
      linkSeen[key] = now;
      if (!now || was) continue;
      const url = cls("NSURL").call("URLWithString:", LINKS[key]);
      if (url) cls("UIApplication").sharedApplication().call("openURL:options:completionHandler:", url, {}, null);
      if (typeof setPref === "function") { linkSeen[key] = false; setPref(key, false); }
    } catch (e) { L("link", String(e)); }
  }
}

onPrefs(() => { openLinks(); favorites = null; try { syncWindow(); } catch (e) { L("settings", String(e)); } });
onSwitch(value => {
  on = !!value;
  try { if (!on) { closeNow(); unfitKeyboard(); } syncWindow(); } catch (e) { L("switch", String(e)); }
});
after(1, () => {
  try { build(); } catch (e) { ui = null; return L("build", String(e)); }      // half built: nothing of it is used
  try { syncWindow(); } catch (e) { L("build", String(e)); }
});
