// Opt-in desktop acceptance test. Opens real windows with temporary profiles and loopback-only proxies.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// With --packaged use the app next to the extracted runtime, never the checkout.
const base = process.argv.includes('--packaged')
  ? new URL('../app/', pathToFileURL(process.execPath))
  : new URL('../', import.meta.url);
const { serve } = await import(new URL('server.mjs', base));
const { findBrowser } = await import(new URL('runtime.mjs', base));

const choice = process.argv[2];
if (process.platform !== 'win32' || !['chrome', 'edge'].includes(choice) || process.env.ORBIT_BROWSER || !findBrowser(choice))
  throw Error('Use node e2e/desktop.mjs chrome|edge with a standard Windows installation and no ORBIT_BROWSER');
const home = mkdtempSync(join(tmpdir(), 'Orbit 桌面 '));
const endpoints = [], servers = [], receipts = [];
for (const tag of ['A', 'B']) {
  const server = createServer((req, res) => {
    if (req.headers.host !== 'workspace.test' || !req.url.startsWith('http://workspace.test/')) {
      res.writeHead(403).end();
      return;
    }
    const { pathname } = new URL(req.url);
    if (pathname.startsWith('/receipt/')) {
      receipts.push([tag, pathname, req.headers.cookie || '']);
      res.writeHead(204).end();
    } else if (pathname === '/test') {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><title>Orbit QA ${tag}</title><h1>Orbit QA ${tag}</h1>
        <script>
          const old = localStorage.getItem('qa') || 'empty';
          const cookie = document.cookie || 'empty';
          if (!document.cookie) document.cookie = 'qa=${tag}; max-age=3600; path=/';
          if (old === 'empty') localStorage.setItem('qa', '${tag}');
          fetch('/receipt/' + old + '/' + cookie);
        </script>`);
    } else res.writeHead(404).end();
  });
  server.on('connect', (req, socket) => socket.destroy());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(server);
  endpoints.push({ name: tag, endpoint: 'http://127.0.0.1:' + server.address().port });
}
const { app, origin, url } = await serve(home);
let rev = 0;
async function api(op, fields = {}) {
  const res = await fetch(origin + '/api', {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + url.split('#')[1], 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, rev, ...fields }),
  });
  const body = await res.json();
  assert.ok(res.ok, body.error);
  rev = body.rev ?? rev;
  return body;
}
async function waitFor(check, message) {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(250);
  }
  throw Error(message);
}
async function close(ids) {
  let { results } = await api('close', { ids });
  // Only in the empty QA profiles, exercise the explicit user action for an owned popup.
  for (const [index, original] of results.entries()) {
    let item = original;
    for (let n = 0; n < 3 && item.canDismiss; n++) {
      const single = { ids: [item.id] };
      const dismissed = await api('dismiss', single);
      assert.ok(dismissed.results[0].ok, dismissed.results[0].message);
      console.log('PASS', choice, 'requested close of the identified QA popup');
      const retried = await api('close', single);
      item = retried.results[0];
      results[index] = item;
    }
  }
  assert.ok(results.every((r) => r.ok), results.map((r) => r.message).join(', '));
  await waitFor(async () => !(await api('state')).profiles.some((p) => ids.includes(p.id) && p.running), 'Browser did not exit');
}
try {
  await api('browser', { choice });
  const verified = await api('browserTrust');
  assert.equal(verified.name.toLowerCase(), choice);
  console.log('PASS', choice, verified.publisher, verified.version);
  const { routes } = await api('import', { rows: endpoints });
  const { profiles } = await api('save', { count: 2, name: 'Orbit QA', urls: ['http://workspace.test/test'], route: '' });
  const ids = profiles.map((p) => p.id);
  await api('batchEdit', { ids, assignments: ids.map((id, i) => ({ id, route: routes[i].id })) });
  const started = await api('startMany', { ids });
  assert.ok(started.results.every((r) => r.ok), started.message);
  await waitFor(() => receipts.length >= 2, 'Missing initial page acknowledgement');
  assert.deepEqual(receipts.sort(), [['A', '/receipt/empty/empty', 'qa=A'], ['B', '/receipt/empty/empty', 'qa=B']]);
  console.log('PASS', choice, 'two real windows, separate routes and initial storage');
  for (const layout of ['grid', 'rows', 'columns']) {
    let result = await api('arrange', { ids, layout });
    for (let n = 0; n < 3 && result.results.some((r) => r.canDismiss); n++) {
      assert.ok(result.results.every((r) => r.ok || r.canDismiss), JSON.stringify(result.results));
      for (const item of result.results.filter((r) => r.canDismiss)) {
        const dismissed = await api('dismiss', { ids: [item.id] });
        assert.ok(dismissed.results[0].ok, dismissed.results[0].message);
        console.log('PASS', choice, 'dismissed identified QA popup before rearranging');
      }
      result = await api('arrange', { ids, layout });
    }
    assert.ok(result.results.every((r) => r.ok), JSON.stringify(result.results));
    console.log('PASS', choice, 'verified native window bounds', layout);
  }
  if (process.argv.includes('--interactive')) {
    console.log('Handle any browser prompts in the QA windows, then press Enter here.');
    await once(process.stdin, 'data');
    process.stdin.pause();
  }
  await close([ids[0]]);
  assert.equal((await api('state')).profiles[1].running, true);
  await api('bind', { ids: [ids[0]], route: routes[1].id });
  await api('start', { ids: [ids[0]] });
  await waitFor(() => receipts.length >= 3, 'Missing page acknowledgement after rebind');
  assert.deepEqual(receipts[2], ['B', '/receipt/A/qa=A', 'qa=A']);
  console.log('PASS', choice, 'scoped close and re-open on B with A cookie and localStorage');
  await close(ids);
  console.log('PASS', choice, 'native batch close');
  const preview = await api('previewRecovery');
  assert.deepEqual(preview.changes, [{ id: ids[0], values: { route: routes[0].id } }]);
  await api('recover');
  await api('start', { ids: [ids[0]] });
  await waitFor(() => receipts.length >= 4, 'Missing page acknowledgement after undo');
  assert.deepEqual(receipts[3], ['A', '/receipt/A/qa=A', 'qa=A']);
  await close([ids[0]]);
  console.log('PASS', choice, 'undo restored route A with original cookie and localStorage');
} finally {
  let running = (await api('state')).profiles.filter((p) => p.running);
  if (running.length) {
    await close(running.map((p) => p.id)).catch((e) => console.error(e.message));
    running = (await api('state')).profiles.filter((p) => p.running);
  }
  app.close();
  for (const server of servers) { server.close(); server.closeAllConnections(); }
  if (running.length) console.error('QA windows need manual close. Retained temporary data at', home);
  else rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
