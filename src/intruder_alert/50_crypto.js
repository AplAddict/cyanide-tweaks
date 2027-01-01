// 50_crypto.js — signing/HMAC for webhook authenticity. Owner: CRYPTO lane.
//
// HMAC needs CommonCrypto, which is C, not Objective-C, so it is unreachable
// through r_msg2. This module therefore provides a clearly-labelled fallback
// token (SHA-256 is also C-only) and a hook (IA.crypto.nativeHMAC) that a
// future runtime with a digest primitive can fill in. Channels that sign must
// say which algorithm they used so the receiver can verify.

IA.crypto.available = function () { return typeof IA.crypto.nativeHMAC === "function"; };

// djb2 — NOT cryptographic. Used only as a cheap change-detector / dedupe key.
IA.crypto.djb2 = function (s) {
    var h = 5381;
    s = String(s || "");
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return ("00000000" + h.toString(16)).slice(-8);
};

// Returns {algo, value}. algo is "hmac-sha256" when native is present, else "none".
IA.crypto.sign = function (secret, payload) {
    if (IA.crypto.available() && secret) return { algo: "hmac-sha256", value: IA.crypto.nativeHMAC(secret, payload) };
    return { algo: "none", value: "" };
};
