#!/usr/bin/env python3
"""Log counter: accepted requests only, cumulative and idempotent."""
import importlib.util
import json
import tempfile
from pathlib import Path

spec = importlib.util.spec_from_file_location('downloads', Path(__file__).parents[1] / 'scripts/count_package_downloads.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    repo = root / 'repo.json'
    repo.write_text(json.dumps({'packages': [{'id': 'izip.camera-pop'}, {'id': 'izip.homebar-status'}]}))
    log, state, out = (root / x for x in ('container.log', 'state.json', 'downloads.json'))
    def entry(path, status=200, ua='jinsb/1 CFNetwork/3860 Darwin/25'):
        line = f'192.168.1.1 - - [01/Jan/2027:21:00:00 +0000] "GET {path} HTTP/1.1" {status} 500 "-" "{ua}" "1.2.3.4"\n'
        return json.dumps({'log': line, 'time': '2027-01-01T21:00:00Z'}) + '\n'
    log.write_text(entry('/jinsb/packages/izip.camera-pop-0.6.2.json') +
                   entry('/jinsb/packages/izip.homebar-status-0.5.0.json', 404) +
                   entry('/jinsb/packages/izip.homebar-status-0.5.0.json', ua='curl/8') +
                   entry('/jinsb-dev-ae6a8fb42186/packages/izip.homebar-status-0.5.0.json') +
                   entry('/jinsb/packages/izip.unknown-1.0.json') +
                   entry('/jinsb/packages/izip.camera-pop-0.6.3.json?hbs-check=1', ua='Hermes-audit/1'))
    m.count(log, state, out, repo)
    assert json.loads(out.read_text())['counts'] == {'izip.camera-pop': 1, 'izip.homebar-status': 0}
    m.count(log, state, out, repo)
    assert json.loads(out.read_text())['counts']['izip.camera-pop'] == 1
    with log.open('a') as f:
        f.write(entry('/jinsb/packages/izip.homebar-status-0.5.0.json'))
    m.count(log, state, out, repo)
    assert json.loads(out.read_text())['counts'] == {'izip.camera-pop': 1, 'izip.homebar-status': 1}
    # New inode (container restart) retains accumulated totals.
    log.rename(root / 'old.log')
    log.write_text(entry('/jinsb/packages/izip.camera-pop-0.6.3.json'))
    m.count(log, state, out, repo)
    assert json.loads(out.read_text())['counts'] == {'izip.camera-pop': 2, 'izip.homebar-status': 1}
print('download counter tests passed')
