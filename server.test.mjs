import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from './server.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'orbit-server-'));
  const servers = [];
  t.after(async () => {
    for (const app of servers) {
      if (app.listening) await new Promise((resolve) => app.close(resolve));
    }
    rmSync(root, { recursive: true, force: true });
  });
  async function open(options = {}) {
    const instance = await serve(root, {
      browser: { name: 'Test browser' },
      check: () => assert.fail('Unexpected proxy check'),
      launch: () => assert.fail('Unexpected browser launch'),
      ...options,
    });
    servers.push(instance.app);
    return instance;
  }
  return { open, file: join(root, 'orbit.json') };
}

// Always connect to the loopback socket, independently of the Host header under test.
function send({ app, origin, url }, { method = 'POST', path = '/api', headers = {}, body } = {}) {
  const defaults =
    method === 'POST'
      ? {
          origin,
          authorization: 'Bearer ' + new URL(url).hash.slice(1),
          'content-type': 'application/json',
        }
      : {};
  const fields = { ...defaults, ...headers };
  for (const name in fields) if (fields[name] === null) delete fields[name];
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port: app.address().port,
        agent: false,
        method,
        path,
        headers: fields,
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('error', reject);
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('Loopback request timed out')));
    req.end(method === 'POST' ? (body ?? JSON.stringify({ op: 'state' })) : undefined);
  });
}

test('Manager only listens on IPv4 loopback and serves a fixed set of public assets', async (t) => {
  const instance = await fixture(t).open();
  const { address, port } = instance.app.address();
  assert.equal(address, '127.0.0.1');
  assert.equal(instance.origin, 'http://127.0.0.1:' + port);
  const link = new URL(instance.url);
  assert.equal(link.origin, instance.origin);
  assert.equal(link.search, '');
  assert.match(link.hash, /^#[a-f0-9]{64}$/);
  for (const [path, type] of [
    ['/', 'text/html'],
    ['/ui.js', 'text/javascript'],
    ['/theme.css', 'text/css'],
  ]) {
    const response = await send(instance, { method: 'GET', path });
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-type'].split(';')[0], type);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.ok(response.text.length > 0);
    assert.ok(!response.text.includes(link.hash.slice(1)));
  }
  for (const path of ['/api', '/orbit.json', '/server.mjs']) {
    assert.equal((await send(instance, { method: 'GET', path })).status, 404);
  }
});

test('Rejects incorrect Host, Origin, authorization or content type before mutating data', async (t) => {
  const instance = await fixture(t).open();
  const host = 'localhost:' + instance.app.address().port;
  assert.equal((await send(instance, { method: 'GET', path: '/', headers: { host } })).status, 403);
  const body = JSON.stringify({ op: 'save', rev: 0, name: 'Denied', route: '', urls: [] });
  for (const headers of [
    { host },
    { origin: 'http://' + host },
    { origin: 'null' },
    { origin: null },
    { authorization: null },
    { authorization: 'Bearer wrong' },
    { 'content-type': null },
    { 'content-type': 'text/plain' },
  ]) {
    const result = await send(instance, { headers, body });
    assert.equal(result.status, 403, JSON.stringify(headers));
    assert.ok(!result.headers['access-control-allow-origin']);
  }
  assert.equal(JSON.parse((await send(instance)).text).rev, 0);
});

test('Valid requests persist in the temporary directory and restart rotates the token', async (t) => {
  const { open, file } = fixture(t);
  const first = await open();
  const body = JSON.stringify({ op: 'save', rev: 0, name: '测试环境', route: '', urls: [] });
  const result = await send(first, { body });
  assert.equal(result.status, 200);
  const saved = JSON.parse(result.text);
  assert.equal(saved.rev, 1);
  assert.equal(saved.profiles[0].name, '测试环境');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).profiles[0].id, saved.profiles[0].id);
  await new Promise((resolve) => first.app.close(resolve));
  const second = await open();
  assert.equal(second.origin, first.origin);
  assert.notEqual(second.url, first.url);
  const authorization = 'Bearer ' + new URL(first.url).hash.slice(1);
  assert.equal((await send(second, { headers: { authorization } })).status, 403);
  const state = await send(second);
  assert.equal(state.status, 200);
  assert.deepEqual(JSON.parse(state.text).profiles, saved.profiles);
});

test('Malformed or oversized JSON leaves the manager responsive', async (t) => {
  const instance = await fixture(t).open();
  assert.equal((await send(instance, { body: '{' })).status, 400);
  const body = JSON.stringify({ op: 'state', padding: 'x'.repeat(65536) });
  assert.equal((await send(instance, { body })).status, 413);
  assert.equal((await send(instance)).status, 200);
});

test('A second manager for the same directory cannot take over the first instance', async (t) => {
  const { open } = fixture(t);
  const first = await open();
  await assert.rejects(open(), { code: 'EADDRINUSE' });
  assert.equal((await send(first)).status, 200);
});

test('Damaged settings fail closed, preserve the original bytes and release the port', async (t) => {
  const { open, file } = fixture(t);
  for (const damaged of ['{"v":', '{"v":1,"rev":0,"profiles":{},"routes":[]}']) {
    writeFileSync(file, damaged);
    await assert.rejects(open(), (error) => error.code !== 'EADDRINUSE');
    assert.equal(readFileSync(file, 'utf8'), damaged);
  }
  writeFileSync(file, JSON.stringify({ v: 1, rev: 2, profiles: [], routes: [] }));
  const result = await send(await open());
  assert.equal(result.status, 200);
  assert.equal(JSON.parse(result.text).rev, 2);
});

test('Tray exit is refused while checks are in flight, then seals the API against late commands', async (t) => {
  let notify, finish;
  const started = new Promise((resolve) => { notify = resolve; });
  const pending = new Promise((resolve) => { finish = resolve; });
  const instance = await fixture(t).open({ check: () => { notify(); return pending; } });
  const added = await send(instance, { body: JSON.stringify({ op: 'import', rev: 0, rows: [{ endpoint: 'http://localhost:1111' }] }) });
  const { rev, routes } = JSON.parse(added.text);
  const probe = send(instance, { body: JSON.stringify({ op: 'check', rev, id: routes[0].id }) });
  await started;
  assert.equal(await instance.requestStop(), false);
  finish({ ms: 1, level: 'tcp' });
  assert.equal((await probe).status, 200);
  assert.equal(await instance.requestStop(), true);
  assert.equal((await send(instance)).status, 503);
});

test('Tray exit waits for active workspaces and leaves API usable after refusal', async (t) => {
  const { open, file } = fixture(t);
  const p = { id: '00000000-0000-4000-8000-000000000001', name: 'QA', route: '', urls: [], archived: false, pid: 4321 };
  writeFileSync(file, JSON.stringify({ v: 1, rev: 1, profiles: [p], routes: [] }));
  let running = true;
  const instance = await open({ alive: () => running });
  assert.equal(await instance.requestStop(), false);
  assert.equal((await send(instance)).status, 200);
  running = false;
  assert.equal(await instance.requestStop(), true);
});
