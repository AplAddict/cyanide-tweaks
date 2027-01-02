#!/usr/bin/env python3
"""Anonymous, idempotent approximate IZIP install-event counter.

No IP, User-Agent, raw token or cross-tweak device ID is stored. An app-local
random event token is sent once per tweak after a successful install; an
acknowledged retry has the same token and does not increment. Anonymous events
cannot prove a real device, so public counts must be labelled approximate.
"""
import argparse
import datetime as dt
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import sqlite3
import threading
import time

TOKEN = re.compile(r'^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-4[a-fA-F0-9]{3}-[89abAB][a-fA-F0-9]{3}-[a-fA-F0-9]{12}$')
MAX_BODY = 256
RATE_WINDOW = 60
RATE_LIMIT = 180  # Global backstop; not a claim of bot-proof analytics.


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat()


def connect(path):
    db = sqlite3.connect(path, timeout=5)
    db.execute('PRAGMA busy_timeout=5000')
    db.execute('PRAGMA journal_mode=WAL')
    return db


def initialize(path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with connect(path) as db:
        db.execute('CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
        db.execute('CREATE TABLE IF NOT EXISTS installs (id TEXT NOT NULL, token_digest TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (id, token_digest))')
        db.execute('INSERT OR IGNORE INTO metadata VALUES (?, ?)', ('since', now()))


def allowed_ids(repo):
    return {p['id'] for p in json.loads(Path(repo).read_text())['packages'] if isinstance(p.get('id'), str) and p['id'].startswith('izip.')}


class Server(ThreadingHTTPServer):
    daemon_threads = True
    def __init__(self, address, handler, db_path, repo):
        self.db_path, self.repo = db_path, repo
        self.lock = threading.Lock()
        self.window_start = time.monotonic()
        self.window_count = 0
        initialize(db_path)
        super().__init__(address, handler)

    def within_limit(self):
        with self.lock:
            current = time.monotonic()
            if current - self.window_start >= RATE_WINDOW:
                self.window_start, self.window_count = current, 0
            self.window_count += 1
            return self.window_count <= RATE_LIMIT


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *_):
        pass  # no IP, UA, token, or request-body logging

    def reply(self, status, data):
        body = json.dumps(data, separators=(',', ':'), sort_keys=True).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != '/api/jinsb/installs':
            return self.reply(404, {'error': 'not found'})
        try:
            ids = allowed_ids(self.server.repo)
            with connect(self.server.db_path) as db:
                since = db.execute('SELECT value FROM metadata WHERE key=?', ('since',)).fetchone()[0]
                counts = dict(db.execute('SELECT id, COUNT(*) FROM installs GROUP BY id'))
            self.reply(200, {'metric': 'approximate-first-installs', 'since': since, 'counts': {pid: counts.get(pid, 0) for pid in sorted(ids)}})
        except (OSError, ValueError, KeyError, sqlite3.Error):
            self.reply(503, {'error': 'unavailable'})

    def do_POST(self):
        if self.path != '/api/jinsb/installs':
            return self.reply(404, {'error': 'not found'})
        length = self.headers.get('Content-Length', '')
        if len(length) > 4 or not length.isascii() or not length.isdecimal() or int(length) > MAX_BODY or int(length) < 2:
            self.close_connection = True
            return self.reply(413, {'error': 'invalid size'})
        if self.headers.get('Content-Type', '').split(';', 1)[0].strip().lower() != 'application/json':
            self.close_connection = True
            return self.reply(415, {'error': 'JSON required'})
        try:
            body = json.loads(self.rfile.read(int(length)))
            if not isinstance(body, dict) or set(body) != {'id', 'token'}:
                raise ValueError()
            pid, token = body['id'], body['token']
            if not isinstance(pid, str) or not isinstance(token, str) or not TOKEN.fullmatch(token):
                raise ValueError()
            ids = allowed_ids(self.server.repo)
            if pid not in ids:
                raise ValueError()
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError, OSError, KeyError):
            return self.reply(400, {'error': 'invalid event'})
        if not self.server.within_limit():
            return self.reply(429, {'error': 'try later'})
        digest = hashlib.sha256((pid + '\0' + token.lower()).encode()).hexdigest()
        try:
            with connect(self.server.db_path) as db:
                db.execute('INSERT OR IGNORE INTO installs (id, token_digest, at) VALUES (?, ?, ?)', (pid, digest, now()))
            self.reply(200, {'recorded': True})
        except sqlite3.Error:
            self.reply(503, {'error': 'unavailable'})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=18764)
    parser.add_argument('--db', default='/var/lib/izip-install-stats/installs.sqlite3')
    parser.add_argument('--repo', default='/srv/appdata/portfolio/repo/dist/jinsb/repo.json')
    args = parser.parse_args()
    if args.host != '127.0.0.1':
        parser.error('bind address must be loopback')
    with Server((args.host, args.port), Handler, args.db, args.repo) as server:
        server.serve_forever(poll_interval=0.5)


if __name__ == '__main__':
    main()
