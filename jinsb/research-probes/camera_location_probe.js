// Read-only SpringBoard diagnostic. Do not wire into a feed or auto-run.
// Install/run only on the owner's phone with explicit permission; never logs coordinates or pixels.
(function () {
  function check(name, fn) {
    try { log('probe ' + name + ': ' + fn()); }
    catch (e) { log('probe ' + name + ': error ' + String(e)); }
  }
  check('bundle', () => String(cls('NSBundle').mainBundle().bundleIdentifier()));
  check('CoreLocation class', () => !!cls('CLLocationManager'));
  check('location authorization', () => {
    const c = cls('CLLocationManager');
    return c ? Number(c.authorizationStatus()) : 'class absent';
  });
  check('cached location age (no coordinates)', () => {
    const c = cls('CLLocationManager');
    if (!c) return 'class absent';
    const manager = c.new();
    const fix = manager.location(); // A non-nil result may be stale; this never requests an update.
    if (!fix) return 'nil';
    const age = Number(cls('NSDate').date().timeIntervalSinceDate_(fix.timestamp()));
    return 'non-nil; ageSeconds=' + Math.round(age);
  });
  check('AVCaptureDevice class', () => !!cls('AVCaptureDevice'));
  check('camera authorization', () => {
    const c = cls('AVCaptureDevice');
    return c ? Number(c.authorizationStatusForMediaType_('vide')) : 'class absent';
  });
  log('probe finished: no permission request, location update, camera session, or media write attempted');
})();
