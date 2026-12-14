"""Local-only Orbit profile benchmark. See docs/browser-bench.md for methodology."""
import argparse
import asyncio
from contextlib import AsyncExitStack, ExitStack
from functools import partial
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version
import json
import math
import os
from pathlib import Path
import platform
import statistics
import subprocess
import sys
import tempfile
import threading
from time import perf_counter
from urllib.parse import urlsplit

import psutil
from playwright.async_api import Error as BrowserError, async_playwright

RUNTIME = Path(__file__).resolve().parents[1] / 'runtime.mjs'
MIB = 1 << 20
CHROME = os.environ.get('ORBIT_TEST_CHROME') or None
HTML = b"""<!doctype html><meta charset="utf-8"><title>Orbit test</title>
<style>body{font:18px sans-serif;margin:56px;background:#f9fafb}h1{color:#234893}</style>
<h1>Orbit</h1><p>Local workspace test. No external resources.</p>"""
PAINT = """() => new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(Error('No first-contentful-paint')), 10000);
    const observer = new PerformanceObserver(list => {
        const fcp = list.getEntriesByName('first-contentful-paint')[0];
        if (fcp) { clearTimeout(timer); observer.disconnect(); resolve(fcp.startTime); }
    });
    observer.observe({type:'paint', buffered:true});
})"""
STATE = """() => [document.cookie,localStorage.getItem('orbit')]"""
STORE = """id => {
    document.cookie='orbit='+id+'; path=/; SameSite=Lax; max-age=3600';
    localStorage.setItem('orbit',String(id));
}"""


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def elapsed(start):
    return round((perf_counter() - start) * 1000, 2)


class LocalPage(BaseHTTPRequestHandler):
    """Every endpoint serves the same bytes, never forwarding any request."""
    def log_message(self, *_):
        pass

    def do_CONNECT(self):
        self.send_error(502)

    def do_GET(self):
        if (not self.headers.get('Host', '').startswith('orbit.test:')
                or urlsplit(self.path).path != '/bench'):
            self.send_error(404)
            return
        self.server.hits += 1
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(HTML)))
        self.send_header('X-Orbit-Route', str(self.server.tag))
        self.end_headers()
        self.wfile.write(HTML)


def serve(stack, tag):
    server = ThreadingHTTPServer(('127.0.0.1', 0), LocalPage)
    server.hits = 0
    server.tag = tag
    threading.Thread(target=partial(server.serve_forever, poll_interval=0.02), daemon=True).start()
    stack.callback(server.server_close)
    stack.callback(server.shutdown)
    return server


def launch_plan(dirs, servers, url):
    """Resolve Orbit switches outside the timer. Playwright handles the path and URL."""
    js = ('import {buildArgs} from ' + json.dumps(RUNTIME.as_uri()) + ';'
          'import {readFileSync} from "node:fs";'
          'console.log(JSON.stringify(JSON.parse(readFileSync(0,"utf8")).map(buildArgs)))')
    params = [dict(dir=str(d), urls=[url], endpoint=f'http://127.0.0.1:{s.server_port}')
              for d, s in zip(dirs, servers)]
    output = subprocess.check_output(
        ['node', '--input-type=module', '-e', js], input=json.dumps(params).encode())
    rows = json.loads(output)
    require(len(rows) == len(params), 'Missing launch parameters')
    for args, param in zip(rows, params):
        require('--proxy-server=' + param['endpoint'] in args, 'Missing Orbit proxy rule')
        args.remove('--user-data-dir=' + param['dir'])
        args.remove(url)
        args.extend(['--disable-gpu', '--disable-background-networking',
                     '--host-resolver-rules=MAP orbit.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    return rows


def process_trees(dirs):
    """Identify only roots whose exact data directories belong to this test."""
    roots = {}
    wanted = {os.path.normcase(str(d)) for d in dirs}
    for p in psutil.Process().children(recursive=True):
        try:
            args = p.cmdline()
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
        if any(a.startswith('--type=') for a in args):
            continue
        for arg in args:
            if arg.startswith('--user-data-dir='):
                key = os.path.normcase(arg.split('=', 1)[1])
                if key in wanted:
                    require(key not in roots, 'Duplicate Chromium root')
                    roots[key] = p
    require(set(roots) == wanted, 'Could not identify all test browser roots')
    trees = []
    for directory in dirs:
        root = roots[os.path.normcase(str(directory))]
        trees.append([root, *root.children(recursive=True)])
    flat = [p for tree in trees for p in tree]
    require(len(flat) == len(set(flat)), 'Unexpected browser tree overlap')
    return trees


def memory(dirs, with_pss):
    procs = [p for tree in process_trees(dirs) for p in tree]
    rss, pss = 0, 0
    complete = with_pss and sys.platform == 'linux'
    for p in procs:
        rss += p.memory_info().rss
        if complete:
            try:
                pss += p.memory_full_info().pss
            except (AttributeError, psutil.AccessDenied):
                complete = False
    sample = dict(processes=len(procs), rss_mib=round(rss / MIB, 2))
    if complete:
        sample['pss_mib'] = round(pss / MIB, 2)
    return sample


def alive(p):
    try:
        return p.is_running() and p.status() != psutil.STATUS_ZOMBIE
    except psutil.NoSuchProcess:
        return False


async def close(ctx, tree):
    start = perf_counter()
    await ctx.close()
    while any(alive(p) for p in tree):
        require(perf_counter() - start < 12, 'Browser tree still running after close')
        await asyncio.sleep(0.02)
    return elapsed(start)


async def launch(pw, stack, directory, args, url, index, fresh):
    start = perf_counter()
    ctx = await pw.chromium.launch_persistent_context(
        directory, executable_path=CHROME, args=args, headless=True,
        viewport={'width': 1200, 'height': 800}, timeout=30000)
    stack.push_async_callback(ctx.close)
    ready_ms = elapsed(start)
    page = ctx.pages[0] if ctx.pages else await ctx.new_page()
    response = await page.goto(url, wait_until='domcontentloaded', timeout=20000)
    paint = await page.evaluate(PAINT)
    observed_ms = elapsed(start)
    require(response and response.status == 200 and response.headers.get('x-orbit-route') == str(index),
            'Wrong initial route')
    if fresh:
        require(await page.evaluate(STATE) == ['', None], 'Profile was not empty')
        await page.evaluate(STORE, index)
    return ctx, page, dict(ready_ms=ready_ms, launch_to_fcp_ms=observed_ms,
                           page_fcp_ms=round(paint, 2))


async def check_state(page, index):
    require(await page.evaluate(STATE) == [f'orbit={index}', str(index)], 'Cross-profile state mismatch')


async def together(*calls):
    # Wait for every launch to finish before disposing the contexts on an error.
    values = await asyncio.gather(*calls, return_exceptions=True)
    for value in values:
        if isinstance(value, BaseException):
            raise value
    return values


async def cohort(pw, size, fault_check):
    with ExitStack() as stack:
        root = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix='orbit-bench-'))).resolve()
        dirs = [root / f'profile {i}' for i in range(size)]
        direct = serve(stack, -1)
        servers = [serve(stack, i) for i in range(size)]
        url = f'http://orbit.test:{direct.server_port}/bench'
        plan = launch_plan(dirs, servers, url)

        async def open_all(resources, fresh):
            return await together(*(launch(pw, resources, dirs[i], plan[i], url, i, fresh)
                                    for i in range(size)))

        async with AsyncExitStack() as resources:
            batch = await open_all(resources, True)
            browser_version = batch[0][0].browser.version
            require(all(ctx.browser.version == browser_version for ctx, _, _ in batch),
                    'Mixed browser versions')
            await together(*(check_state(page, i) for i, (_, page, _) in enumerate(batch)))
            samples = []
            steady = perf_counter()
            for offset in (0.25, 0.50, 0.75):
                await asyncio.sleep(max(0, steady + offset - perf_counter()))
                sample = memory(dirs, offset == 0.75)
                sample['sample_end_ms'] = elapsed(steady)
                samples.append(sample)
            trees = process_trees(dirs)
            closing = perf_counter()
            times = await together(*(close(ctx, trees[i]) for i, (ctx, _, _) in enumerate(batch)))
            closed_ms = elapsed(closing)
            rows = [dict(record, close_ms=times[i]) for i, (_, _, record) in enumerate(batch)]
            result = dict(profiles=rows, memory=samples, close_batch_ms=closed_ms)

        if fault_check:
            # Simulate loss of one route only after performance measurements.
            async with AsyncExitStack() as resources:
                batch = await open_all(resources, False)
                await together(*(check_state(page, i) for i, (_, page, _) in enumerate(batch)))
                servers[0].shutdown()
                servers[0].server_close()
                try:
                    await batch[0][1].goto(url+'?offline', timeout=10000)
                except BrowserError as exc:
                    require('ERR_PROXY_CONNECTION_FAILED' in str(exc), 'Unexpected route failure')
                else:
                    raise RuntimeError('Offline route allowed the test navigation')

                async def confirm(i, page):
                    response = await page.goto(url+'?confirm', timeout=15000)
                    require(response and response.headers.get('x-orbit-route') == str(i),
                            'Wrong route after disconnect')
                    await check_state(page, i)

                await together(*(confirm(i, page) for i, (_, page, _) in enumerate(batch) if i))
                result['reopen_fault_test'] = dict(restored=size, unaffected=size-1,
                    offline_error='ERR_PROXY_CONNECTION_FAILED', direct_page_hits=direct.hits)
        require(direct.hits == 0, 'Unexpected direct request')
        return result, browser_version


def distribution(values):
    ordered = sorted(values)
    return dict(n=len(values), min=ordered[0], p50=round(statistics.median(ordered), 2),
                p95=ordered[math.ceil(0.95 * len(values)) - 1], max=ordered[-1])


def summarize(runs):
    timings = [profile for run in runs for profile in run['profiles']]
    samples = [s for run in runs for s in run['memory']]
    out = {key: distribution([t[key] for t in timings]) for key in timings[0]}
    out['close_batch_ms'] = distribution([run['close_batch_ms'] for run in runs])
    for key in ('rss_mib', 'pss_mib', 'processes'):
        values = [sample[key] for sample in samples if key in sample]
        if values:
            out[key] = distribution(values)
    return out


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sizes', nargs='+', type=int, choices=range(2, 11), default=[2, 5, 10])
    parser.add_argument('--rounds', type=int, default=5)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.rounds < 1 or len(set(args.sizes)) != len(args.sizes):
        parser.error('Use positive rounds and unique sizes')
    env = dict(os=platform.system(), kernel=platform.release(), arch=platform.machine(),
               python=platform.python_version(), node=subprocess.check_output(['node', '-v'], text=True).strip(),
               playwright=version('playwright'), psutil=version('psutil'),
               logical_cpus=os.cpu_count(), total_memory_mib=round(psutil.virtual_memory().total / MIB),
               chromium_source='ORBIT_TEST_CHROME' if CHROME else 'playwright', headless=True)
    groups = {str(n): dict(runs=[]) for n in args.sizes}
    doc = dict(schema=1, environment=env, rounds=args.rounds, launch='parallel',
               page_sha256=sha256(HTML).hexdigest(), runtime_sha256=sha256(RUNTIME.read_bytes()).hexdigest(),
               groups=groups)
    async with async_playwright() as pw:
        for r in range(args.rounds):
            for size in args.sizes:
                print(f'{size} profiles, round {r+1}/{args.rounds}', file=sys.stderr, flush=True)
                run, browser = await cohort(pw, size, r == args.rounds - 1)
                require(env.setdefault('chromium', browser) == browser, 'Browser changed between rounds')
                groups[str(size)]['runs'].append(run)
    for group in groups.values():
        group['summary'] = summarize(group['runs'])
    require(doc['runtime_sha256'] == sha256(RUNTIME.read_bytes()).hexdigest(), 'Runtime changed during testing')
    output = json.dumps(doc, ensure_ascii=False, indent=2) + '\n'
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(output, encoding='utf-8')
        for size, group in groups.items():
            summary = group['summary']
            fcp = summary['launch_to_fcp_ms']
            print(f"{env['os']} {env['arch']} Chromium {env['chromium']} | {size} profiles | "
                  f"FCP n={fcp['n']} p50={fcp['p50']} p95={fcp['p95']} ms | "
                  f"close p50={summary['close_batch_ms']['p50']} ms")
    else:
        sys.stdout.write(output)


if __name__ == '__main__':
    asyncio.run(main())
