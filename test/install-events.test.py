#!/usr/bin/env python3
"""Run the real HTTP handler against a disposable loopback server and SQLite DB."""
import http.client
import importlib.util
import json
from pathlib import Path
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor

spec = importlib.util.spec_from_file_location('installs', Path(__file__).parents[1] / 'scripts/install_event_server.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    repo = root / 'repo.json'
    repo.write_text(json.dumps({'packages': [{'id': 'izip.camera-pop'}, {'id': 'izip.intruder-alert'}]}))
    server = m.Server(('127.0.0.1', 0), m.Handler, root / 'installs.db', repo)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    def request(method='GET', payload=None, headers=None):
        c = http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=3)
        c.request(method, '/api/jinsb/installs', body=payload, headers=headers or {})
        r = c.getresponse()
        data = json.loads(r.read())
        status = r.status
        c.close()
        return status, data
    def post(pid, token):
        return request('POST', json.dumps({'id': pid, 'token': token}), {'Content-Type': 'application/json'})
    try:
        status, data = request()
        assert status == 200 and data['counts'] == {'izip.camera-pop': 0, 'izip.intruder-alert': 0}
        a = 'd995e0c8-99c3-4f28-81f8-cb57d4c9201c'
        b = 'e862c18a-c2c9-4a02-824e-08744d787a5b'
        assert post('izip.camera-pop', a) == (200, {'recorded': True})
        assert post('izip.camera-pop', a.upper()) == (200, {'recorded': True})
        assert request()[1]['counts']['izip.camera-pop'] == 1
        assert post('izip.intruder-alert', a) == (200, {'recorded': True})  # token scoped to tweak
        assert post('izip.camera-pop', b) == (200, {'recorded': True})
        assert request()[1]['counts'] == {'izip.camera-pop': 2, 'izip.intruder-alert': 1}
        with ThreadPoolExecutor(max_workers=12) as pool:
            assert all(result == (200, {'recorded': True}) for result in pool.map(lambda _: post('izip.camera-pop', b), range(36)))
        assert request()[1]['counts']['izip.camera-pop'] == 2  # concurrent retries insert once
        server.db_path = root / 'missing-parent' / 'db.sqlite3'
        assert post('izip.camera-pop', '19c1e672-445e-4e6e-8d62-5810e32c7190')[0] == 503
        server.db_path = root / 'installs.db'
        assert request()[1]['counts']['izip.camera-pop'] == 2  # failed DB write did not acknowledge or count
        assert post('izip.fake', a)[0] == 400
        assert post('izip.camera-pop', 'not-a-uuid')[0] == 400
        assert request('POST', 'x'*257, {'Content-Type': 'application/json'})[0] == 413
        assert request('POST', '{}', {'Content-Type': 'text/plain'})[0] == 415
        assert request('POST', 'not json', {'Content-Type': 'application/json'})[0] == 400
        assert request()[1]['counts'] == {'izip.camera-pop': 2, 'izip.intruder-alert': 1}
        with m.connect(root/'installs.db') as db:
            columns = [x[1] for x in db.execute('PRAGMA table_info(installs)')]
            assert columns == ['id','token_digest','at']
            assert not any(a.lower() in x[0] for x in db.execute('SELECT token_digest FROM installs'))
        print('install event HTTP, idempotency, validation and privacy tests passed')
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
