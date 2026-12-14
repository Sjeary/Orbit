import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from './store.mjs';

const profile = { name: '论文工作', group: '研究', urls: ['https://example.org/'] };
const addr = 'http://127.0.0.1:7890';
function make(t) {
  const root = mkdtempSync(join(tmpdir(), 'Orbit 验收 空格 '));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const file = join(root, 'orbit.json');
  const active = new Set(),
    calls = [];
  const adapter = {
    findBrowser: (choice) => (choice === 'edge' ? null : { name: choice, path: 'mock' }),
    verify: async () => ({ ip: '192.0.2.42', level: 'http', ms: 2 }),
    check: async () => ({ level: 'tcp', ms: 1 }),
    alive: (pid) => active.has(pid),
    windowAction: async ({ action, pid, dir }) => {
      calls.push({ action, pid, dir });
      if (action === 'close') active.delete(pid);
      return action;
    },
    launch: () => {
      const child = new EventEmitter();
      child.pid = 321;
      child.unref = () => {};
      active.add(child.pid);
      queueMicrotask(() => child.emit('spawn'));
      return child;
    },
  };
  const open = () => openStore(root, adapter);
  return { root, file, open, active, calls, adapter };
}
async function fill(store) {
  const r = await store({ op: 'import', rows: [{ endpoint: addr }], rev: 0 });
  const s = await store({ op: 'save', ...profile, route: r.routes[0].id, rev: r.rev });
  return store({ op: 'saveTemplate', ...profile, rev: s.rev });
}
test('0.1 config upgrade preserves original bytes in previous snapshot and retains all profile IDs', async (t) => {
  const { open, file } = make(t);
  const initial = await fill(open());
  const legacy = {
    v: 1,
    rev: 1,
    profiles: initial.profiles.map(({ running, ...p }) => p),
    routes: initial.routes,
  };
  writeFileSync(file, JSON.stringify(legacy));
  const store = open();
  const state = await store({ op: 'state' });
  assert.equal(state.browserChoice, 'auto');
  assert.deepEqual(state.templates, []);
  assert.deepEqual(state.events, []);
  assert.equal(state.profiles[0].id, initial.profiles[0].id);
  const after = await store({ op: 'browser', choice: 'chrome', rev: 1 });
  assert.deepEqual(JSON.parse(readFileSync(file + '.prev')), legacy);
  assert.equal(after.browser, 'chrome');
  assert.equal((await open()({ op: 'state' })).browserChoice, 'chrome');
});
test('Template snapshots remain independent and exclude proxy credentials and profiles', async (t) => {
  const store = make(t).open();
  let s = await fill(store);
  const id = s.templates[0].id;
  assert.deepEqual(Object.keys(s.templates[0]).sort(), ['group', 'id', 'name', 'urls']);
  s = await store({ op: 'saveTemplate', id, rev: s.rev, ...profile, urls: ['https://example.com/'] });
  assert.deepEqual(s.profiles[0].urls, profile.urls);
  s = await store({ op: 'dropTemplate', id, rev: s.rev });
  assert.equal(s.templates.length, 0);
  assert.equal(s.profiles.length, 1);
  await assert.rejects(store({ op: 'saveTemplate', rev: s.rev, ...profile, urls: ['file:///tmp/readme'] }));
});
test('Backups include archived definitions but no browser data, run IDs, IP probes or history', async (t) => {
  const f = make(t),
    store = f.open();
  let s = await fill(store);
  const ids = [s.profiles[0].id];
  s = await store({ op: 'start', ids, rev: s.rev });
  await store({ op: 'verify', id: s.routes[0].id, rev: s.rev });
  const { backup } = await store({ op: 'exportConfig', rev: s.rev });
  const json = JSON.stringify(backup);
  for (const value of [...ids, 'events', 'running', 'pid', '192.0.2.42', 'last', f.root])
    assert.ok(!json.includes(value));
  assert.ok(!readFileSync(f.file, 'utf8').includes('192.0.2.42'));
  f.active.clear();
  s = await store({ op: 'archive', ids, rev: s.rev });
  assert.equal((await store({ op: 'exportConfig', rev: s.rev })).backup.profiles[0].archived, true);
});
test('Preview is side-effect free. Import remaps bindings then reuses existing endpoints and resolves name conflicts', async (t) => {
  const f = make(t),
    store = f.open();
  let s = await fill(store);
  const { backup } = await store({ op: 'exportConfig', rev: s.rev });
  const g = make(t),
    target = g.open();
  const pre = await target({ op: 'previewConfig', backup, rev: 0 });
  assert.deepEqual(pre.summary, { profiles: 1, templates: 1, duplicates: 0, routes: 1 });
  assert.equal(existsSync(g.file), false);
  s = await target({ op: 'importConfig', backup, rev: 0 });
  assert.notEqual(s.routes[0].id, backup.routes[0].id);
  assert.equal(s.profiles[0].route, s.routes[0].id);
  assert.equal((await target({ op: 'previewConfig', backup, rev: s.rev })).summary.duplicates, 1);
  for (let i = 0; i < 2; i++) s = await target({ op: 'importConfig', backup, rev: s.rev });
  assert.equal(s.routes.length, 1);
  assert.equal(new Set(s.profiles.map((p) => p.id)).size, 3);
  assert.deepEqual(
    s.profiles.map((p) => p.name),
    ['论文工作', '论文工作 (2)', '论文工作 (3)'],
  );
  assert.equal(s.profiles[2].route, s.routes[0].id);
  assert.equal(existsSync(join(g.root, 'profiles')), false);
});
test('Malformed data and unrecognized configuration fields roll back the entire import', async (t) => {
  const { open, file } = make(t),
    store = open(),
    s = await fill(store);
  const original = readFileSync(file);
  for (const mutate of [
    (b) => (b.profiles[0].pid = 300),
    (b) => (b.profiles[0].urls = ['--unsafe']),
    (b) => (b.profiles[0].route = 'missing'),
    (b) => (b.routes[0].endpoint = 'socks5://user:pwd@server:8000'),
    (b) => b.routes.push(b.routes[0]),
    (b) => (b.templates[0].group = false),
    (b) => (b.templates[0].path = '../'),
    (b) => (b.templates[0].urls = ['https://u:p@example.com']),
    (b) => (b.version = 10),
  ]) {
    const { backup } = await store({ op: 'exportConfig', rev: s.rev });
    mutate(backup);
    for (const op of ['previewConfig', 'importConfig'])
      await assert.rejects(store({ op, backup, rev: s.rev }));
    assert.deepEqual(readFileSync(file), original);
  }
});
test('Running route mutation and changing browser are blocked; window operations derive PID and directory on the host', async (t) => {
  const { open, root, calls } = make(t),
    store = open();
  let s = await fill(store);
  const id = s.routes[0].id,
    ids = [s.profiles[0].id];
  s = await store({ op: 'start', ids, rev: s.rev });
  await assert.rejects(store({ op: 'editRoute', id, name: 'unused', endpoint: addr, rev: s.rev }), /关闭/);
  await assert.rejects(store({ op: 'browser', choice: 'chrome', rev: s.rev }), /关闭/);
  await store({ op: 'focus', ids, dir: 'bad', pid: 111, rev: s.rev });
  assert.deepEqual(calls[0], { action: 'focus', pid: 321, dir: join(root, 'profiles', ids[0]) });
  s = await store({ op: 'close', ids, rev: s.rev });
  assert.equal(s.profiles[0].running, false);
  s = await store({ op: 'editRoute', id, name: 'new', endpoint: 'http://127.0.0.1:7891', rev: s.rev });
  assert.equal(s.profiles[0].route, id);
  await assert.rejects(store({ op: 'browser', choice: 'edge', rev: s.rev }), /未检测/);
  await assert.rejects(store({ op: 'browser', choice: 'bad', rev: s.rev }), /未知/);
});
test('Activity summaries are capped and do not include profile names, URLs or proxy addresses', async (t) => {
  const store = make(t).open();
  let s = await fill(store);
  const id = s.templates[0].id;
  for (let n = 0; n < 52; n++) s = await store({ op: 'saveTemplate', id, ...profile, rev: s.rev });
  assert.equal(s.events.length, 50);
  for (const secret of [profile.name, profile.urls[0], addr])
    assert.ok(!JSON.stringify(s.events).includes(secret));
});
