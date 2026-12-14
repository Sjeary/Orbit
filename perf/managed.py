"""Linux-only Orbit /api startup benchmark. No external requests."""
import argparse
from contextlib import ExitStack
import ctypes
from hashlib import sha256
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import platform
import re
import select
import signal
import statistics
import subprocess
import sys
import tempfile
import threading
from time import perf_counter as clock, sleep

import psutil

ROOT = Path(__file__).resolve().parents[1]
WRAPPER = """#!/bin/sh
exec "$ORBIT_TEST_CHROME" --headless --disable-background-networking --disable-gpu \
  --disable-sync --disable-component-update --disable-extensions \
  '--host-resolver-rules=MAP orbit.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1' "$@"
"""
PAGE = b"""<!doctype html><meta charset="utf-8"><title>Orbit</title><h1>Local profile</h1>
<script>fetch('/ack/'+location.pathname.split('/').pop(), {method:'POST'});</script>"""


def require(test, message):
    if not test:
        raise RuntimeError(message)


def ms(seconds):
    return round(1000 * seconds, 2)


class Handler(BaseHTTPRequestHandler):
    """One synthetic page per endpoint. CONNECT and unrelated requests never forward."""
    def log_message(self, *_):
        pass

    def do_CONNECT(self):
        self.send_error(502)

    def reply(self, phase, body):
        stamp = clock()
        srv = self.server
        expected = f'http://{srv.host}/{phase}/{srv.index}'
        if self.headers.get('Host') == srv.host:
            if self.path != expected:
                if self.path.endswith('/favicon.ico'):
                    self.send_error(404)
                    return
                srv.unexpected = True
            else:
                srv.seen.setdefault(phase, stamp)
        if self.path != expected:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.reply('start', PAGE)

    def do_POST(self):
        self.reply('ack', b'ok')


def endpoint(stack, index, host=None):
    srv = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    srv.host = host or f'orbit.test:{srv.server_port}'
    srv.index, srv.seen, srv.unexpected = index, {}, False
    threading.Thread(target=srv.serve_forever, args=(0.02,), daemon=True).start()
    stack.callback(srv.server_close)
    stack.callback(srv.shutdown)
    return srv


def manager(stack, home, chrome):
    wrapper = home / 'browser'
    wrapper.write_text(WRAPPER, encoding='utf-8')
    wrapper.chmod(0o700)
    env = {k: os.environ[k] for k in ['PATH', 'LANG', 'LD_LIBRARY_PATH'] if k in os.environ}
    env.update(HOME=str(home), ORBIT_HOME=str(home), ORBIT_BROWSER=str(wrapper),
               ORBIT_TEST_CHROME=str(chrome), TMPDIR=str(home))
    app = subprocess.Popen(['node', 'server.mjs', '--no-open'], cwd=ROOT,
                           env=env, stdout=subprocess.PIPE, start_new_session=True)
    stack.callback(stop_owned, app)
    require(select.select([app.stdout], [], [], 10)[0], 'Manager startup timed out')
    raw = app.stdout.read1(8192).decode('utf-8')
    info = re.search(r'http://127[.]0[.]0[.]1:(\d+)/#([0-9a-f]{64})', raw)
    require(info, 'Could not start local manager')
    port = int(info.group(1))
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=12)
    stack.callback(conn.close)
    headers = {'Authorization': 'Bearer ' + info.group(2), 'Origin': f'http://127.0.0.1:{port}',
               'Content-Type': 'application/json'}
    rev = 0

    def api(op, **params):
        nonlocal rev
        payload = json.dumps(dict(op=op, rev=rev, **params)).encode()
        before = clock()
        conn.request('POST', '/api', payload, headers)
        resp = conn.getresponse()
        body = resp.read()
        after = clock()
        require(resp.status == 200, f'Manager rejected {op}, status {resp.status}')
        state = json.loads(body)
        rev = state['rev']
        return state, before, after

    return app, api


def stop_owned(app):
    """Only this standalone harness's children in its private manager session."""
    # Only the test manager and spawned browsers are alive in this process tree.
    # A pidfd prevents a signal being retargeted if a numeric PID gets reused.
    def notify(p, sig):
        try:
            fd = os.pidfd_open(p.pid)
            try:
                if p.is_running() and os.getsid(p.pid) == app.pid:
                    signal.pidfd_send_signal(fd, sig)
            finally:
                os.close(fd)
        except (ProcessLookupError, psutil.NoSuchProcess):
            pass

    own = psutil.Process()
    try:
        if app.poll() is None:
            for child in psutil.Process(app.pid).children():
                notify(child, signal.SIGTERM)
            deadline = clock() + 2
            while app.poll() is None and psutil.Process(app.pid).children() and clock() < deadline:
                sleep(0.02)
            if app.poll() is None:
                app.terminate()
                try:
                    app.wait(2)
                except subprocess.TimeoutExpired:
                    app.kill()
                    app.wait()
    finally:
        app.stdout.close()

    # Linux subreaper mode adopts orphaned renderers; reap only this program's children.
    for sig in (signal.SIGTERM, signal.SIGKILL):
        for p in own.children(recursive=True):
            notify(p, sig)
        deadline = clock() + 3
        while clock() < deadline:
            try:
                if os.waitpid(-1, os.WNOHANG)[0] == 0:
                    sleep(0.02)
            except ChildProcessError:
                return
    raise RuntimeError('Test child did not exit cleanly')


def run(size, chrome, serial):
    with tempfile.TemporaryDirectory(prefix='orbit-managed-') as temp, ExitStack() as stack:
        home = Path(temp).resolve()
        app, api = manager(stack, home, chrome)
        direct = endpoint(stack, -1)
        routes = [endpoint(stack, i, direct.host) for i in range(size)]
        rows = [dict(name=f'local-{i}', endpoint=f'http://127.0.0.1:{s.server_port}')
                for i, s in enumerate(routes)]
        state, _, _ = api('import', rows=rows)
        for i, route in enumerate(state['routes']):
            state, _, _ = api('save', name=route['name'], route=route['id'],
                              urls=[f'http://{direct.host}/start/{i}'])
        require(len(state['profiles']) == size, 'Incorrect number of saved profiles')

        ids = [p['id'] for p in state['profiles']]
        batches = [[p] for p in ids] if serial else [ids]
        calls = []
        for batch in batches:
            op = 'start' if len(batch) == 1 else 'startMany'
            state, start, end = api(op, ids=batch)
            calls.append((start, end, op, len(batch)))
            if op == 'startMany':
                results = state['results']
                require(len(results) == size and
                        {r['id'] for r in results if r['ok']} == set(ids),
                        'Not every profile launched successfully')
        first = calls[0][0]
        deadline = clock() + 10
        while any('ack' not in s.seen for s in routes):
            require(clock() < deadline, 'Missing page callback')
            sleep(0.01)
        require(all(not s.unexpected for s in [direct, *routes]) and not direct.seen,
                'Unexpected route or direct request')
        require({p['id'] for p in state['profiles'] if p['running']} == set(ids),
                'Browser exited during batch')
        saved = {p['id']: p for p in json.loads((home / 'orbit.json').read_text())['profiles']}
        require(len({p['pid'] for p in saved.values()}) == size, 'Duplicate browser process')
        for i, profile_id in enumerate(ids):
            p = saved[profile_id]
            child = psutil.Process(p['pid'])
            require(child.ppid() == app.pid and os.getsid(child.pid) == app.pid and
                    chrome.samefile(child.exe()) and
                    '--user-data-dir=' + str(home / 'profiles' / p['id']) in child.cmdline() and
                    '--proxy-server=' + rows[i]['endpoint'] in child.cmdline(), 'Browser identity mismatch')
        # A startMany response belongs to the whole batch. Never copy that
        # latency to individual profiles, which have their own measured events.
        requests = [dict(op=op, count=count, offset_ms=ms(start - first),
                         response_ms=ms(end - start)) for start, end, op, count in calls]
        profiles = []
        for i, route in enumerate(routes):
            request_index = i if serial else 0
            start = calls[request_index][0]
            require(start <= route.seen['start'] <= route.seen['ack'], 'Invalid event order')
            profiles.append(dict(request_index=request_index, get_ms=ms(route.seen['start'] - first),
                                 ack_ms=ms(route.seen['ack'] - first)))
        return dict(all_response_ms=ms(calls[-1][1] - first),
                    last_get_ms=ms(max(s.seen['start'] for s in routes) - first),
                    last_ack_ms=ms(max(s.seen['ack'] for s in routes) - first),
                    requests=requests, profiles=profiles)


def hashes():
    files = ['server.mjs', 'store.mjs', 'runtime.mjs', 'lifecycle.mjs', 'config.mjs', 'verify.mjs']
    return {name: sha256((ROOT / name).read_bytes()).hexdigest() for name in files}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rounds', type=int, default=3)
    parser.add_argument('--sizes', nargs='+', type=int, choices=range(1, 11), default=[1, 2, 5, 10])
    parser.add_argument('--serial', action='store_true', help='Use one start request per profile')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    require(sys.platform == 'linux' and hasattr(os, 'pidfd_open') and hasattr(signal, 'pidfd_send_signal'),
            'Requires Linux with pidfd support')
    require(args.rounds > 0 and len(set(args.sizes)) == len(args.sizes), 'Invalid run configuration')
    chrome = Path(os.environ.get('ORBIT_TEST_CHROME', ''))
    require(chrome.is_absolute() and chrome.is_file(), 'Set ORBIT_TEST_CHROME to a trusted absolute executable')
    require(not psutil.Process().children(), 'Run as a standalone process')
    # PR_SET_CHILD_SUBREAPER ensures all test descendants can be accounted for on exit.
    require(ctypes.CDLL(None).prctl(36, 1, 0, 0, 0) == 0, 'Cannot enable subreaper mode')
    version = subprocess.check_output([chrome, '--version'], text=True)
    env = dict(os='Linux', kernel=platform.release(), arch=platform.machine(), headless=True,
               node=subprocess.check_output(['node', '-v'], text=True).strip(),
               chromium=re.search(r'\d+\.\d+\.\d+\.\d+', version).group(),
               python=platform.python_version(), logical_cpus=os.cpu_count(),
               total_memory_mib=round(psutil.virtual_memory().total / (1 << 20)))
    groups = {str(n): dict(runs=[]) for n in args.sizes}
    out = dict(schema=2, environment=env, sha256=hashes(), rounds=args.rounds,
               launch='sequential' if args.serial else 'ui', groups=groups)
    for r in range(args.rounds):
        for n in args.sizes:
            print(f'{n} profiles, round {r+1}/{args.rounds}', file=sys.stderr, flush=True)
            groups[str(n)]['runs'].append(run(n, chrome, args.serial))
            require(not psutil.Process().children(), 'Unreaped child')
    for g in groups.values():
        g['median_ms'] = {k: statistics.median(row[k] for row in g['runs'])
                          for k in ('all_response_ms', 'last_get_ms', 'last_ack_ms')}
    require(hashes() == out['sha256'], 'Source changed during measurement')
    data = json.dumps(out, indent=2) + '\n'
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(data, encoding='utf-8')
    else:
        sys.stdout.write(data)


if __name__ == '__main__':
    main()
