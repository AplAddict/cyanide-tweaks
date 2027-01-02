#!/usr/bin/env python3
"""Count successful jinsb app package requests in the local origin log.

No IPs, user agents, or request lines are written to disk. This is a request
counter, not unique users, devices, installs, or active tweaks. Requests served
by GitHub/raw or Cloudflare cache do not reach this origin and are excluded.
"""
import argparse
import datetime as dt
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

REQUEST = re.compile(
    r'"GET /jinsb/packages/(izip\.[a-z0-9-]+)-[0-9][0-9A-Za-z.\-]*\.json(?:\?[^ ]*)? HTTP/[0-9.]+" 200 [0-9]+ "[^"]*" "jinsb/[^"]*"'
)


def atomic_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix='.downloads-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(data, f, sort_keys=True, separators=(',', ':'))
            f.write('\n')
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, 0o644 if path.name == 'downloads.json' else 0o600)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def count(logpath, statepath, output, repo):
    allowed = {p['id'] for p in json.loads(Path(repo).read_text())['packages']}
    state = json.loads(Path(statepath).read_text()) if Path(statepath).exists() else {}
    counts = state.get('counts', {})
    offset = state.get('offset', 0)
    st = os.stat(logpath)
    identity = f'{st.st_dev}:{st.st_ino}'
    # Rotated or truncated: start at the beginning of the new file, never reset totals.
    if state.get('identity') != identity or st.st_size < offset:
        offset = 0
    with open(logpath, 'rb') as log:
        log.seek(offset)
        while True:
            pos = log.tell()
            line = log.readline()
            if not line or not line.endswith(b'\n'):
                offset = pos
                break
            offset = log.tell()
            try:
                record = json.loads(line)
            except (UnicodeDecodeError, json.JSONDecodeError):
                continue
            match = REQUEST.search(record.get('log', ''))
            if not match or match.group(1) not in allowed:
                continue
            pkg = match.group(1)
            counts[pkg] = counts.get(pkg, 0) + 1
            if not state.get('since'):
                state['since'] = record.get('time', dt.datetime.now(dt.timezone.utc).isoformat())
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    state.update(identity=identity, offset=offset, counts=counts)
    # With no eligible request, start the measured window now, not before logs existed.
    state.setdefault('since', now)
    atomic_json(statepath, state)
    atomic_json(output, {'metric': 'jinsb-package-requests', 'since': state['since'],
                         'updated': now, 'counts': {pkg: counts.get(pkg, 0) for pkg in sorted(allowed)}})


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--log', help='Docker json-file log path; defaults to portfolio-static log')
    p.add_argument('--state', default='/var/lib/izip-repo/downloads-state.json')
    p.add_argument('--output', default='/srv/appdata/portfolio/repo/dist/jinsb/downloads.json')
    p.add_argument('--repo', default='/srv/appdata/portfolio/repo/dist/jinsb/repo.json')
    a = p.parse_args()
    log = a.log or subprocess.check_output(
        ['docker', 'inspect', 'portfolio-static', '--format', '{{.LogPath}}'], text=True
    ).strip()
    count(log, a.state, a.output, a.repo)


if __name__ == '__main__':
    main()
