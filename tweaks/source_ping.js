// source_ping.js
// Log-only Cyanide RepoTweaks check. No SpringBoard calls.
// @param: switch | verbose | Verbose log | false

(function () {
    "use strict";

    function say(msg) {
        var line = "[IZIP Source Ping] " + String(msg);
        try {
            if (typeof log === "function") {
                log(line);
                return;
            }
        } catch (_) {}
    }

    say("source reached Apply");
    if (typeof verbose !== "undefined" && verbose) {
        say("verbose is on; still not calling SpringBoard");
    }
})();
