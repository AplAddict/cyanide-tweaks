// 92_channels_local.js — channels that need no network. Owner: CHANNELS lane.
// clipboard: writes a one-line summary to the general pasteboard (read it on any
// device signed into Universal Clipboard). log: always-available sink.

IA.channels.register({
    id: "clipboard", label: "Universal Clipboard", group: "local",
    validate: function () { return []; },
    send: function (ev) {
        var pb = IA.util.msgMain(IA.util.cls("UIPasteboard"), "generalPasteboard");
        if (!IA.util.isPtr(pb)) return { ok: false, detail: "no general pasteboard" };
        var line = IA.format.render(IA.config.current.messageTemplate, ev);
        IA.util.msgMain(pb, "setString:", IA.util.ns(line));
        return { ok: true, detail: "copied " + line.length + " chars" };
    }
});

IA.channels.register({
    id: "log", label: "Cyanide log", group: "local",
    validate: function () { return []; },
    send: function (ev) {
        IA.util.say("LOG " + IA.format.toJSON(ev));
        return { ok: true, detail: "logged" };
    }
});
