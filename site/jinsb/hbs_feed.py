#!/usr/bin/env python3
"""hbs_feed: a small, dependency-free bridge that serves the Home Bar Status feed (status word + percent-left meters).

    python3 hbs_feed.py run  --config config.json     # refresh every N seconds and serve GET /status.json
    python3 hbs_feed.py once --config config.json     # print the feed once and exit (use this to test a config)

It is provider-neutral: a config lists sources, and each source contributes either the agent *status* or one *meter*.
Source types:
  command  run your own program (argv list, no shell) that prints one JSON object:
             status: {"state": "idle|working|waiting|error"}
             value : {"value": 0-100}  (or legacy "left" / "used"; optional "reset_at": unix seconds)
  file     read a JSON file of the same shapes (ignored when older than max_age seconds, default 900)
  hermes   read a Hermes profile's sanitized usage snapshots + gateway state (optional adapter; see the docs)
Anything that fails, is malformed or is stale is left out. A missing meter is never written as 0.

The feed contains no account identifiers, tokens or paths. The server binds 127.0.0.1 only; put your own HTTPS in front
(Tailscale serve, a Cloudflare Tunnel, a reverse proxy). Nothing here reads or stores credentials: the commands you
configure are yours, and the config file is trusted input.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TTL = 300                 # the feed says it is good for 5 minutes; the phone tweak enforces <= 15
MAX_AGE = 900             # a source older than this is ignored
MAX_BYTES = 16_384
STATES = ("idle", "working", "waiting", "error")
RANK = {"error": 3, "waiting": 2, "working": 1, "idle": 0}
METER_ID = re.compile(r"^[a-z0-9_]{1,24}$")


def isnum(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def isint(v):
    return isinstance(v, int) and not isinstance(v, bool)


def read_json(path: Path):
    try:
        if path.stat().st_size > MAX_BYTES:
            return None
        v = json.loads(path.read_text(encoding="utf-8"))
        return v if isinstance(v, dict) else None
    except (OSError, ValueError, TypeError):
        return None


def meter(obj, now):
    """{"value"|"left"|"used", optional "reset_at"} -> {"left", ["reset_at"]} or None."""
    if not isinstance(obj, dict):
        return None
    if isnum(obj.get("value")):
        left = float(obj["value"])
    elif isnum(obj.get("left")):
        left = float(obj["left"])
    elif isnum(obj.get("used")):
        left = 100.0 - float(obj["used"])
    else:
        return None
    if not 0 <= left <= 100:
        return None
    out = {"left": round(left, 1)}
    if "reset_at" in obj:
        if not isint(obj["reset_at"]) or obj["reset_at"] <= now:
            return None            # a window that already reset is stale, not a number to show
        out["reset_at"] = obj["reset_at"]
    return out


def state_of(obj):
    s = obj.get("state") if isinstance(obj, dict) else None
    return s if s in STATES else None


def run_command(argv, timeout):
    if not (isinstance(argv, list) and argv and all(isinstance(a, str) for a in argv)):
        return None
    try:
        r = subprocess.run(argv, capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL, check=False)
        if r.returncode != 0 or len(r.stdout) > MAX_BYTES:
            return None
        v = json.loads(r.stdout.decode("utf-8"))
        return v if isinstance(v, dict) else None
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None


# ---- optional adapter: a Hermes profile's sanitized snapshots -------------------------------------------------------------
def _fresh(snapshot, now, needs_expiry):
    observed = snapshot.get("observed_at")
    if not isint(observed) or not observed <= now + 60 or now - observed > MAX_AGE:
        return False
    if needs_expiry:
        expires = snapshot.get("expires_at")
        return isint(expires) and now <= expires and expires - observed <= MAX_AGE
    return True


def hermes_meters(home: Path, now: int) -> dict:
    out: dict = {}
    cache = home / "cache"

    def put(key, used, reset):
        m = meter({"used": used, "reset_at": reset}, now)
        if m:
            out[key] = m

    claude = read_json(cache / "claude-usage-statusline.json")
    if claude and claude.get("version") == 1 and _fresh(claude, now, False):
        for key, src in (("claude_5h", "five_hour"), ("claude_7d", "seven_day")):
            b = claude.get(src)
            if isinstance(b, dict):
                put(key, b.get("used_percentage"), b.get("resets_at"))
    codex = read_json(cache / "codex-usage-snapshot.json")
    if codex and codex.get("version") == 3 and _fresh(codex, now, True) and isinstance(codex.get("windows"), list):
        for w in codex["windows"]:
            key = {"Session": "codex_session", "Weekly": "codex_week"}.get(w.get("label")) if isinstance(w, dict) else None
            if key:
                put(key, w.get("used_percent"), w.get("reset_at"))
    grok = read_json(cache / "grok-usage-snapshot.json")
    if grok and grok.get("version") == 1 and _fresh(grok, now, True) and isinstance(grok.get("windows"), list):
        for w in grok["windows"]:
            if isinstance(w, dict) and w.get("label") == "7d":
                put("grok_7d", w.get("used_percent"), w.get("reset_at"))
    return out


def _pid_alive(pid):
    if not isint(pid) or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except OSError:
        return False


def hermes_status(home: Path, now: int):
    state = read_json(home / "gateway_state.json")
    if not state or state.get("gateway_state") != "running" or not _pid_alive(state.get("pid")):
        return "error"
    try:
        for path in (home / "approvals").glob("ap_*.json"):
            item = read_json(path)
            if item and not item.get("used"):
                try:
                    if float(item.get("expires")) > now:
                        return "waiting"
                except (TypeError, ValueError):
                    pass
    except OSError:
        pass
    agents = state.get("active_agents")
    return "working" if isint(agents) and agents > 0 else "idle"


# ---- feed assembly --------------------------------------------------------------------------------------------------------
def build(config: dict, now: int | None = None) -> dict:
    now = int(time.time()) if now is None else now
    states: list[str] = []
    meters: dict = {}
    for src in (config.get("sources") or [])[:32]:
        if not isinstance(src, dict):
            continue
        kind, sid = src.get("type"), src.get("id")
        if kind == "hermes":
            home = Path(str(src.get("home", "")))
            meters.update(hermes_meters(home, now))
            states.append(hermes_status(home, now))
            continue
        if kind == "command":
            obj = run_command(src.get("command"), min(float(src.get("timeout", 10)), 30))
        elif kind == "file":
            obj = read_json(Path(str(src.get("path", ""))))
            if obj is not None and isint(obj.get("observed_at")) and now - obj["observed_at"] > int(src.get("max_age", MAX_AGE)):
                obj = None
        else:
            continue
        if obj is None:
            continue
        if sid == "status":
            s = state_of(obj)
            if s:
                states.append(s)
        elif isinstance(sid, str) and METER_ID.fullmatch(sid):
            m = meter(obj, now)
            if m:
                meters[sid] = m
    meters = dict(list(meters.items())[:12])
    status = max(states, key=RANK.__getitem__) if states else "unknown"
    values = {key: {"value": m["left"], **({"reset_at": m["reset_at"]} if "reset_at" in m else {})} for key, m in meters.items()}
    # Keep the old status/usage fields until older installed tweaks are upgraded.
    return {"v": 1, "observed_at": now, "expires_at": now + TTL, "state": status, "values": values,
            "status": {"state": status}, "usage": meters}


def write_atomic(path: Path, payload: dict) -> None:
    body = json.dumps(payload, separators=(",", ":")) + "\n"
    if len(body) > 2048:
        raise ValueError("feed too large")
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False, prefix=".status-") as h:
        h.write(body)
        name = h.name
    os.chmod(name, 0o644)
    os.replace(name, path)


class Handler(BaseHTTPRequestHandler):
    server_version = "hbs-feed"
    sys_version = ""
    latest: bytes = b""

    def _send(self, code, body=b"", head=False):
        self.send_response(code)
        self.send_header("Content-Type", "application/json" if code == 200 else "text/plain")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "private, max-age=30" if code == 200 else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def _handle(self, head):
        if self.path.split("?", 1)[0] != "/status.json":
            return self._send(404, b"not found\n", head)
        body = type(self).latest
        self._send(200 if body else 503, body or b"no data\n", head)

    def do_GET(self):
        self._handle(False)

    def do_HEAD(self):
        self._handle(True)

    def log_message(self, *a):
        pass


def load_config(path: str) -> dict:
    cfg = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(cfg, dict):
        raise ValueError("config must be a JSON object")
    return cfg


def make_server(cfg: dict) -> ThreadingHTTPServer:
    host, port = str(cfg.get("bind", "127.0.0.1")), int(cfg.get("port", 8769))
    if host not in ("127.0.0.1", "::1", "localhost") and cfg.get("allow_nonloopback") is not True:
        raise SystemExit("refusing to bind %s: the bridge serves loopback only unless config sets allow_nonloopback=true "
                         "(put HTTPS in front; the feed has no authentication)" % host)
    handler = type("H", (Handler,), {"latest": b""})
    return ThreadingHTTPServer((host, port), handler)


def refresh(srv, cfg):
    payload = build(cfg)
    body = json.dumps(payload, separators=(",", ":")).encode() + b"\n"
    if len(body) <= 2048:
        srv.RequestHandlerClass.latest = body
    out = cfg.get("write_file")
    if out:
        write_atomic(Path(out), payload)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("mode", choices=("run", "once"))
    ap.add_argument("--config", required=True)
    a = ap.parse_args(argv)
    cfg = load_config(a.config)
    if a.mode == "once":
        print(json.dumps(build(cfg), indent=2))
        return 0
    srv = make_server(cfg)
    every = max(15, int(cfg.get("refresh_seconds", 60)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    while True:
        try:
            refresh(srv, cfg)
        except Exception as e:                      # keep serving the last good feed until it expires on the phone
            print("refresh failed: %s" % type(e).__name__, file=sys.stderr)
        time.sleep(every)


if __name__ == "__main__":
    raise SystemExit(main())
