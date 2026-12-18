import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openStore } from './store.mjs';

const a = 'http://127.0.0.1:7811',
  b = 'socks5://127.0.0.1:7812';
const profile = {
  name: '论文',
  group: '研究',
  route: '',
  urls: ['https://example.org/', 'https://example.com/?q=paper'],
};

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'orbit-store-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const calls = [],
    probes = [],
    live = new Set();
  const adapter = {
    browser: { name: 'Mock', path: 'unused' },
    alive: (pid) => live.has(pid),
    check: async (endpoint) => {
      probes.push(endpoint);
      return { ms: 7, level: endpoint === a ? 'tcp' : 'socks5' };
    },
    launch: (options) => {
      calls.push(options);
      const child = new EventEmitter();
      child.pid = 3000 + calls.length;
      live.add(child.pid);
      child.unref = () => {};
      queueMicrotask(() => child.emit('spawn'));
      return child;
    },
  };
  const reopen = () => openStore(root, adapter);
  return {
    root,
    file: join(root, 'orbit.json'),
    adapter,
    calls,
    probes,
    live,
    reopen,
    profileDir: (id) => join(root, 'profiles', id),
  };
}

async function seed(store, count = 1) {
  const { rev, routes } = await store({
    op: 'import',
    rev: 0,
    rows: [{ endpoint: a }, { endpoint: b }, { endpoint: a.toUpperCase() }],
  });
  assert.equal(routes.length, 2);
  return store({ op: 'save', rev, ...profile, route: routes[0].id, count });
}

test('Profile copies keep settings and never inherit running state or browser data', async (t) => {
  const f = fixture(t),
    store = f.reopen();
  const s = await seed(store);
  const first = s.profiles[0];
  const started = await store({ op: 'start', rev: s.rev, ids: [first.id] });
  writeFileSync(join(f.calls[0].dir, 'local-marker'), 'fixture');
  const copies = await store({
    op: 'save',
    rev: started.rev,
    name: '副本',
    urls: first.urls,
    group: first.group,
    route: first.route,
    count: 2,
  });
  assert.equal(new Set(copies.profiles.map((item) => item.id)).size, 3);
  assert.deepEqual(
    copies.profiles.map((item) => item.running),
    [true, false, false],
  );
  for (const p of copies.profiles.slice(1)) {
    assert.equal(p.route, first.route);
    assert.deepEqual(p.urls, first.urls);
    assert.equal(p.last, undefined);
  }
  const copy = copies.profiles[1];
  const open = await store({ op: 'start', rev: copies.rev, ids: [copy.id] });
  assert.equal(f.calls[1].dir, f.profileDir(copy.id));
  assert.ok(!existsSync(join(f.calls[1].dir, 'local-marker')));
  const restored = await f.reopen()({ op: 'state' });
  assert.equal(restored.rev, open.rev);
  assert.deepEqual(restored.profiles, open.profiles);
  assert.deepEqual(restored.routes, open.routes);
  assert.ok(restored.profiles.every((p) => !('pid' in p)));
});

test('Changing routes preserves the same profile directory and does not change other profiles', async (t) => {
  const f = fixture(t),
    store = f.reopen(),
    s = await seed(store, 2);
  const ids = [s.profiles[0].id],
    route = s.routes[1].id;
  const started = await store({ op: 'start', rev: s.rev, ids });
  f.live.clear();
  const changed = await store({ op: 'bind', rev: started.rev, route, ids });
  assert.equal(changed.profiles[1].route, s.routes[0].id);
  const again = await store({ op: 'start', rev: changed.rev, ids });
  f.live.clear();
  const system = await store({ op: 'bind', rev: again.rev, route: '', ids });
  await store({ op: 'start', rev: system.rev, ids });
  assert.deepEqual(f.probes, [a, b]);
  assert.deepEqual(
    f.calls.map((c) => c.endpoint),
    [a, b, null],
  );
  assert.ok(f.calls.every((c) => c.dir === f.profileDir(ids[0])));
});

test('Concurrent launch and mutation use one revision and cannot start a second process', async (t) => {
  const f = fixture(t),
    gate = Promise.withResolvers(),
    begun = Promise.withResolvers();
  f.adapter.check = async () => {
    begun.resolve();
    await gate.promise;
  };
  const store = f.reopen(),
    s = await seed(store);
  const req = { op: 'start', rev: s.rev, ids: [s.profiles[0].id] };
  const first = store(req);
  await begun.promise;
  const racing = Promise.allSettled([store(req), store({ ...req, op: 'bind', route: '' })]);
  gate.resolve();
  const started = await first;
  for (const item of await racing) {
    assert.equal(item.status, 'rejected');
    assert.match(item.reason.message, /刷新|更新/);
  }
  for (const op of ['start', 'bind', 'archive']) {
    await assert.rejects(store({ ...req, op, rev: started.rev, route: '' }), /关闭/);
  }
  await assert.rejects(store({ op: 'save', ...profile, rev: started.rev, id: req.ids[0] }), /关闭/);
  assert.equal(f.calls.length, 1);
  assert.equal((await store({ op: 'state' })).profiles[0].route, s.routes[0].id);
});

test('Failed preflight never launches or switches to the system network. Queue recovers', async (t) => {
  const f = fixture(t);
  let failed = true;
  f.adapter.check = async (endpoint) => {
    assert.equal(endpoint, a);
    if (failed) throw new Error('代理握手超时');
    return { ms: 5, level: 'tcp' };
  };
  const store = f.reopen(),
    s = await seed(store);
  const req = { op: 'start', rev: s.rev, ids: [s.profiles[0].id] };
  const previous = readFileSync(f.file);
  await assert.rejects(store(req), /超时/);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(readFileSync(f.file), previous);
  failed = false;
  const checked = await store({ op: 'check', rev: s.rev, id: s.routes[0].id });
  assert.equal(checked.probe.level, 'tcp');
  assert.equal(checked.rev, s.rev);
  await store(req);
  assert.equal(f.calls[0].endpoint, a);
});

test('Spawn errors never persist a running profile or bump its revision', async (t) => {
  const f = fixture(t);
  f.adapter.launch = () => {
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('error', new Error('spawn failed')));
    return child;
  };
  const store = f.reopen(),
    s = await seed(store);
  await assert.rejects(store({ op: 'start', ids: [s.profiles[0].id], rev: s.rev }), /启动/);
  const after = await store({ op: 'state' });
  assert.equal(after.rev, s.rev);
  assert.deepEqual(after.profiles, s.profiles);
});

test('Archived and active profiles protect their routes. Removing a route requires explicit reassignment', async (t) => {
  const f = fixture(t),
    store = f.reopen(),
    s = await seed(store, 2);
  const ids = s.profiles.map((p) => p.id),
    id = s.routes[0].id;
  const drop = (rev) => store({ op: 'dropRoute', rev, id });
  await assert.rejects(drop(s.rev), /环境/);
  const archived = await store({ op: 'archive', ids, rev: s.rev });
  await assert.rejects(drop(archived.rev), /环境/);
  for (const op of ['start', 'bind', 'archive']) {
    await assert.rejects(store({ op, ids: ids.slice(0, 1), rev: archived.rev, route: '' }), /归档/);
  }
  const active = await store({ op: 'restore', ids, rev: archived.rev });
  assert.deepEqual(active.profiles, s.profiles);
  const changed = await store({ op: 'bind', ids, rev: active.rev, route: s.routes[1].id });
  const deleted = await drop(changed.rev);
  assert.deepEqual(deleted.routes, [s.routes[1]]);
  await assert.rejects(store({ op: 'bind', ids, rev: deleted.rev, route: id }), /线路/);
  assert.equal(f.calls.length, 0);
});

test('Invalid imports, unknown IDs and URL injection attempts leave memory and disk untouched', async (t) => {
  const f = fixture(t),
    store = f.reopen(),
    s = await seed(store);
  const before = await store({ op: 'state' }),
    fileBefore = readFileSync(f.file);
  const save = { op: 'save', ...profile };
  for (const payload of [
    { op: 'import', rows: [{ endpoint: 'http://127.0.0.1:8080' }, { endpoint: 'http://u:p@host:80' }] },
    { op: 'bind', ids: [s.profiles[0].id, 'nonexistent'], route: '' },
    { ...save, count: 31 },
    { ...save, route: 'missing' },
    { ...save, name: '   ' },
    ...[
      '--user-data-dir=/tmp/other',
      '--proxy-server=direct://',
      'https://a/\n--new-window',
      'file:///etc/hosts',
      'javascript:alert(1)',
      'https://user:pass@example.org/',
    ].map((url) => ({ ...save, urls: [...profile.urls, url] })),
  ]) {
    await assert.rejects(store({ ...payload, rev: s.rev }));
    assert.deepEqual(await store({ op: 'state' }), before);
    assert.deepEqual(readFileSync(f.file), fileBefore);
  }
});

test('Damaged file cannot redirect a profile outside its root or replace a missing route with system mode', async (t) => {
  const f = fixture(t);
  await seed(f.reopen());
  const raw = JSON.parse(readFileSync(f.file, 'utf8'));
  raw.routes = [];
  writeFileSync(f.file, JSON.stringify(raw));
  await assert.rejects(
    async () => f.reopen()({ op: 'start', rev: raw.rev, ids: [raw.profiles[0].id] }),
    /线路/,
  );
  assert.equal(f.calls.length, 0);
  raw.profiles[0].id = '../escape';
  const broken = JSON.stringify(raw);
  writeFileSync(f.file, broken);
  assert.throws(() => f.reopen());
  assert.equal(readFileSync(f.file, 'utf8'), broken);
});

test('State snapshots cannot change the next launch or the configured route', async (t) => {
  const f = fixture(t),
    store = f.reopen(),
    s = await seed(store);
  s.routes[0].endpoint = 'http://127.0.0.1:9000';
  s.profiles[0].urls[0] = 'https://mutated.invalid/';
  await store({ op: 'start', rev: s.rev, ids: [s.profiles[0].id] });
  assert.equal(f.calls[0].endpoint, a);
  assert.deepEqual(f.calls[0].urls, profile.urls);
});

test('Batch names leave room for suffixes so every profile remains editable', async (t) => {
  const f = fixture(t),
    store = f.reopen();
  const req = { op: 'save', ...profile, count: 2, rev: 0 };
  await assert.rejects(store({ ...req, name: '长'.repeat(46) }));
  const s = await store({ ...req, name: '长'.repeat(45) });
  const item = s.profiles[0];
  assert.equal(item.name.length, 48);
  const edited = await store({ op: 'save', ...item, group: '新分组', rev: s.rev });
  assert.equal(edited.profiles[0].group, '新分组');
  assert.equal(edited.profiles[1].group, profile.group);
});

test('Independent read-only probes run together and do not report results for an old revision', async (t) => {
  const f = fixture(t);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let total = 0;
  f.adapter.check = async () => {
    total++;
    await gate;
    return { ms: 1, level: 'tcp' };
  };
  const store = f.reopen();
  const s = await seed(store);
  const pending = s.routes.map((r) => store({ op: 'check', id: r.id, rev: s.rev }));
  assert.equal(total, 2);
  await store({ op: 'save', rev: s.rev, ...profile });
  release();
  for (const promise of pending) await assert.rejects(promise, /配置已变动/);
});

test('Batches limit concurrency, retain request order, checkpoint successes and isolate an unavailable route', async (t) => {
  const f = fixture(t);
  let current = 0,
    high = 0;
  f.adapter.check = async (endpoint) => {
    high = Math.max(high, ++current);
    await new Promise((resolve) => setImmediate(resolve));
    current--;
    if (endpoint === b) throw Error('离线');
  };
  const store = f.reopen(),
    s = await seed(store, 8);
  const ids = s.profiles.map((p) => p.id).reverse();
  const bound = await store({ op: 'bind', rev: s.rev, ids: [ids[3]], route: s.routes[1].id });
  const response = await store({ op: 'startMany', ids, rev: bound.rev });
  assert.equal(high, 3);
  assert.equal(response.rev, bound.rev + 3);
  assert.equal(f.calls.length, 7);
  assert.equal(response.results[3].ok, false);
  assert.equal(response.results[3].message, '离线');
  assert.deepEqual(
    response.results.map((r) => r.id),
    ids,
  );
  assert.equal(response.profiles.filter((p) => p.running).length, 7);
  assert.equal((await f.reopen()({ op: 'state' })).profiles.filter((p) => p.running).length, 7);
  assert.ok(f.calls.every((c) => c.endpoint === a));
});

test('Batch prevalidation rejects duplicates, missing profiles and over-capacity requests before any launch', async (t) => {
  const f = fixture(t),
    store = f.reopen(),
    s = await seed(store, 11);
  const all = s.profiles.map((p) => p.id);
  for (const ids of [[], all, [all[0], all[0]], [all[1], 'missing']]) {
    await assert.rejects(store({ op: 'startMany', ids, rev: s.rev }));
  }
  assert.equal(f.calls.length, 0);
});

test('Batch editing maps by profile ID and commits once, preserving profile identity across restarts', async (t) => {
  const f = fixture(t), store = f.reopen();
  const s = await seed(store, 3);
  const ids = s.profiles.map((p) => p.id);
  const routes = [s.routes[1].id, '', s.routes[0].id];
  const urls = ['https://example.org/project'];
  const result = await store({
    op: 'batchEdit', rev: s.rev, ids: [...ids].reverse(), group: '项目', urls,
    assignments: ids.map((id, i) => ({ id, route: routes[i] })).reverse(),
  });
  assert.equal(result.rev, s.rev + 1);
  const saved = await f.reopen()({ op: 'state' });
  assert.deepEqual(saved.profiles, s.profiles.map((p, i) => ({ ...p, group: '项目', urls, route: routes[i] })));
  const cleared = await store({ op: 'batchEdit', rev: result.rev, ids, urls: [] });
  assert.deepEqual(cleared.profiles, saved.profiles.map((p) => ({ ...p, urls: [] })));
});

test('Invalid assignments, URL, group, stale edits and mixed running or archived selections cannot partially apply', async (t) => {
  const f = fixture(t), store = f.reopen();
  const s = await seed(store, 2);
  const ids = s.profiles.map((p) => p.id);
  const request = { op: 'batchEdit', rev: s.rev, ids };
  const first = { id: ids[0], route: '' };
  const before = readFileSync(f.file);
  for (const fields of [
    {}, { group: ' ' }, { group: null }, { urls: ['file:///foo'] }, { urls: null },
    { group: '新组', assignments: [first] }, { assignments: [first, first] },
    { assignments: [first, { id: ids[1], route: 'unknown' }] },
    { group: '新组', rev: 0 }, { group: '新组', ids: [ids[0], ids[0]] },
  ]) await assert.rejects(store({ ...request, ...fields }));
  assert.deepEqual(readFileSync(f.file), before);
  const started = await store({ op: 'start', ids: [ids[0]], rev: s.rev });
  await assert.rejects(store({ ...request, rev: started.rev, group: '不能改' }), /关闭/);
  f.live.clear();
  const archived = await store({ op: 'archive', ids: [ids[1]], rev: started.rev });
  await assert.rejects(store({ ...request, rev: archived.rev, group: '不能改' }), /归档/);
  assert.deepEqual((await store({ op: 'state' })).profiles.map((p) => p.group), ['研究', '研究']);
});

test('Exit guard persists locally, rechecks every launch, blocks system routes and never exports the policy or IP', async (t) => {
  const f = fixture(t), checked = [];
  f.adapter.verify = async (endpoint) => {
    checked.push(endpoint);
    if (endpoint === b || checked.length > 2) throw Error('验证失败');
    return { ip: '192.0.2.99', level: 'http', ms: 1 };
  };
  const store = f.reopen();
  const s = await seed(store, 3);
  assert.equal(s.requireExit, false);
  const ids = s.profiles.map((p) => p.id);
  const bound = await store({ op: 'batchEdit', rev: s.rev, ids,
    assignments: ids.map((id, i) => ({ id, route: s.routes[i]?.id || '' })) });
  await assert.rejects(store({ op: 'networkGuard', rev: bound.rev, enabled: 'false' }));
  const enabled = await store({ op: 'networkGuard', rev: bound.rev, enabled: true });
  const second = f.reopen();
  const result = await second({ op: 'startMany', rev: enabled.rev, ids });
  assert.equal(result.requireExit, true);
  assert.deepEqual(result.results.map((r) => r.ok), [true, false, false]);
  assert.deepEqual(checked, [a, b]);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].endpoint, a);
  assert.deepEqual(f.probes, []);
  f.live.clear();
  await assert.rejects(second({ op: 'start', rev: result.rev, ids: [ids[0]] }), /验证失败/);
  await assert.rejects(second({ op: 'start', rev: result.rev, ids: [ids[2]] }), /绑定代理/);
  assert.deepEqual(checked, [a, b, a]);
  assert.equal(f.calls.length, 1);
  const { backup } = await second({ op: 'exportConfig', rev: result.rev });
  assert.ok(!Object.hasOwn(backup, 'requireExit'));
  assert.doesNotMatch(readFileSync(f.file, 'utf8'), /192\.0\.2\.99/);
  const disabled = await second({ op: 'networkGuard', rev: result.rev, enabled: false });
  await second({ op: 'start', rev: disabled.rev, ids: [ids[0]] });
  assert.deepEqual(f.probes, [a]);
});

test('Malformed persisted exit policy cannot silently fall back to basic checks', async (t) => {
  const f = fixture(t);
  await seed(f.reopen());
  const data = JSON.parse(readFileSync(f.file));
  writeFileSync(f.file, JSON.stringify({ ...data, requireExit: null }));
  assert.throws(f.reopen, /保护设置/);
});

test('Trust errors block proxy and launch, file replacement during preflight blocks spawn', async (t) => {
  const f = fixture(t);
  let blocked = true;
  f.adapter.verifyBrowser = async () => {
    if (blocked) throw Error('签名不符');
    return { name: 'Chrome', recheck: () => { throw Error('文件变化'); } };
  };
  const store = f.reopen(), s = await seed(store);
  const start = { op: 'start', rev: s.rev, ids: [s.profiles[0].id] };
  await assert.rejects(store(start), /签名/);
  assert.deepEqual(f.probes, []);
  blocked = false;
  await assert.rejects(store(start), /文件变化/);
  assert.deepEqual(f.probes, [a]);
  assert.equal(f.calls.length, 0);
});

test('Verified browser family survives restart and prevents cross-engine writes to the same profile', async (t) => {
  const f = fixture(t);
  let name = 'Chrome';
  f.adapter.verifyBrowser = async () => ({ name, recheck: () => {} });
  const store = f.reopen(), s = await seed(store);
  const ids = [s.profiles[0].id];
  const started = await store({ op: 'start', rev: s.rev, ids });
  f.live.clear();
  const reopened = f.reopen();
  const saved = (await reopened({ op: 'state' })).profiles[0];
  assert.equal(saved.browserFamily, 'Chrome');
  name = 'Edge';
  await assert.rejects(reopened({ op: 'start', rev: started.rev, ids }), /切回原浏览器/);
  assert.equal(f.calls.length, 1);
  const exported = await reopened({ op: 'exportConfig', rev: started.rev });
  assert.ok(!Object.hasOwn(exported.backup.profiles[0], 'browserFamily'));
  const copy = await reopened({ op: 'save', rev: started.rev, ...profile, name: '新环境' });
  const result = await reopened({ op: 'start', rev: copy.rev, ids: [copy.profiles[1].id] });
  assert.deepEqual(result.profiles.map((p) => p.browserFamily), ['Chrome', 'Edge']);
});

test('Tags persist, merge uniquely, round-trip in v2 and keep untagged backups on v1', async (t) => {
  const f = fixture(t), store = f.reopen();
  let s = await seed(store, 2);
  const ids = s.profiles.map((p) => p.id);
  const edit = async (tagMode, tags, selection = ids) => {
    s = await store({ op: 'batchEdit', rev: s.rev, ids: selection, tagMode, tags });
  };
  assert.equal((await store({ op: 'exportConfig', rev: s.rev })).backup.version, 1);
  await edit('add', ['课题', '常用', '课题']);
  await edit('add', ['常用', '收藏'], [ids[0]]);
  await edit('remove', ['常用']);
  assert.deepEqual(s.profiles.map((p) => p.tags), [['课题', '收藏'], ['课题']]);
  const { backup } = await store({ op: 'exportConfig', rev: s.rev });
  assert.equal(backup.version, 2);
  const copy = await fixture(t).reopen()({ op: 'importConfig', rev: 0, backup });
  assert.deepEqual(copy.profiles.map((p) => p.tags), s.profiles.map((p) => p.tags));
  assert.deepEqual((await f.reopen()({ op: 'state' })).profiles, s.profiles);
  for (const invalid of [null, 'not an array', ['a,b'], ['x'.repeat(25)], [42], ['\n']]) {
    backup.profiles[0].tags = invalid;
    await assert.rejects(store({ op: 'importConfig', rev: s.rev, backup }));
  }
  await edit('replace', Array.from({ length: 12 }, (_, i) => 'tag' + i), [ids[1]]);
  await assert.rejects(edit('add', ['extra']), /12/);
  assert.deepEqual((await store({ op: 'state' })).profiles, s.profiles);
  await edit('replace', []);
  assert.equal((await store({ op: 'exportConfig', rev: s.rev })).backup.version, 1);
});

test('Route preview reports physical lines, separate duplicate types and all errors without writing', async (t) => {
  const f = fixture(t), store = f.reopen();
  const { rev } = await seed(store);
  const before = readFileSync(f.file);
  const args = { rev, scheme: 'https', text: `\n${a}\r\n新 名称 EXAMPLE.test:00443\n\nhttps://example.test:443\nhttp://user:secret@host:99\ninvalid` };
  const plan = await store({ op: 'previewRoutes', ...args });
  assert.deepEqual(plan.items.map((i) => [i.line, i.status]),
    [[2, 'existing'], [3, 'new'], [5, 'repeated'], [6, 'invalid'], [7, 'invalid']]);
  assert.equal(plan.items[2].first, 3);
  assert.equal(plan.items[1].endpoint, 'https://example.test:443');
  assert.equal(plan.items[1].name, '新 名称');
  assert.equal(plan.invalid, 2);
  assert.doesNotMatch(JSON.stringify(plan), /secret/);
  await assert.rejects(store({ op: 'import', ...args }), /第 6 行/);
  assert.deepEqual(readFileSync(f.file), before);
  assert.deepEqual(f.probes, []);
});

test('Route preview is revision-bound, revalidated at commit and duplicate-only imports are no-ops', async (t) => {
  const f = fixture(t), store = f.reopen();
  const args = { rev: 0, text: 'localhost:7890\n[::1]:7890', scheme: 'socks5' };
  const preview = await store({ op: 'previewRoutes', ...args });
  assert.equal(existsSync(f.file), false);
  const saved = await store({ op: 'import', ...args });
  assert.deepEqual(saved.routes.map((r) => r.endpoint), preview.items.map((i) => i.endpoint));
  await assert.rejects(store({ op: 'import', ...args }), /刷新/);
  const duplicate = await store({ op: 'import', ...args, rev: saved.rev });
  assert.equal(duplicate.rev, saved.rev);
  for (const fields of [{ text: '\n' }, { text: 'localhost:7890\n'.repeat(101) }, { scheme: 'direct' }, { rows: [] }])
    await assert.rejects(store({ op: 'previewRoutes', ...args, rev: saved.rev, ...fields }));
});

test('Undo and redo survive restart, retain IDs and current launch identity, and stay out of export', async (t) => {
  const f = fixture(t);
  f.adapter.verifyBrowser = async () => ({ name: 'Chrome', recheck() {} });
  let store = f.reopen();
  const s = await seed(store, 2), ids = s.profiles.map((p) => p.id);
  const edited = await store({ op: 'batchEdit', rev: s.rev, ids, group: '新分组', tagMode: 'add',
    tags: ['新'], urls: ['https://example.com/'], assignments: ids.map((id) => ({ id, route: s.routes[1].id })) });
  const started = await store({ op: 'start', rev: edited.rev, ids: [ids[1]] });
  const before = readFileSync(f.file);
  for (const op of ['previewRecovery', 'recover']) await assert.rejects(store({ op, rev: started.rev }), /关闭/);
  assert.deepEqual(readFileSync(f.file), before);
  f.live.clear();
  store = f.reopen();
  const preview = await store({ op: 'previewRecovery', rev: started.rev });
  assert.equal(preview.changes.length, 2);
  assert.deepEqual(readFileSync(f.file), before);
  const { backup } = await store({ op: 'exportConfig', rev: started.rev });
  assert.doesNotMatch(JSON.stringify(backup), /recovery|研究|paper|browserFamily/);
  const undone = await store({ op: 'recover', rev: started.rev });
  const actual = JSON.parse(readFileSync(f.file));
  assert.equal(actual.profiles[1].pid, 3001);
  assert.equal(undone.profiles[1].last, started.profiles[1].last);
  assert.equal(undone.profiles[1].browserFamily, 'Chrome');
  assert.deepEqual(undone.profiles[0], s.profiles[0]);
  assert.equal(undone.recovery.redo, true);
  const redone = await f.reopen()({ op: 'recover', rev: undone.rev });
  assert.deepEqual(redone.profiles, started.profiles.map((p) => ({ ...p, running: false })));
  assert.equal(redone.recovery.redo, false);
});

test('Recovery refuses changed or deleted original endpoints even after reopening', async (t) => {
  for (const op of ['editRoute', 'dropRoute']) {
    const f = fixture(t), store = f.reopen();
    const s = await seed(store, 2), ids = s.profiles.map((p) => p.id);
    const bound = await store({ op: 'bind', rev: s.rev, ids, route: s.routes[1].id });
    const changed = await store({ op, id: s.routes[0].id, name: '新', endpoint: 'http://localhost:8888', rev: bound.rev });
    const before = readFileSync(f.file);
    await assert.rejects(f.reopen()({ op: 'recover', rev: changed.rev, confirmSystem: true }), /原代理/);
    assert.deepEqual(readFileSync(f.file), before);
  }
});

test('Recovery to system networking requires confirmation and cannot replay a stale preview', async (t) => {
  const f = fixture(t), store = f.reopen();
  const s = await seed(store);
  const off = await store({ op: 'bind', ids: [s.profiles[0].id], route: '', rev: s.rev });
  const back = await store({ op: 'recover', rev: off.rev });
  assert.equal((await store({ op: 'previewRecovery', rev: back.rev })).system, 1);
  await assert.rejects(store({ op: 'recover', rev: back.rev, confirmSystem: 'true' }), /跟随系统/);
  const guard = await store({ op: 'networkGuard', rev: back.rev, enabled: true });
  await assert.rejects(store({ op: 'recover', rev: back.rev, confirmSystem: true }), /刷新/);
  const done = await store({ op: 'recover', rev: guard.rev, confirmSystem: true });
  assert.equal(done.profiles[0].route, '');
  assert.equal(done.requireExit, true);
  await assert.rejects(store({ op: 'start', ids: [s.profiles[0].id], rev: done.rev }), /绑定代理/);
});

test('Only the latest real edit is reversible, including archive, and its record can be cleared', async (t) => {
  const f = fixture(t), store = f.reopen();
  const s = await seed(store), id = s.profiles[0].id;
  const renamed = await store({ op: 'save', ...profile, id, name: '新版', route: s.routes[0].id, rev: s.rev });
  const same = await store({ op: 'bind', ids: [id], route: s.routes[0].id, rev: renamed.rev });
  assert.deepEqual((await store({ op: 'previewRecovery', rev: same.rev })).changes, [{ id, values: { name: profile.name } }]);
  const archived = await store({ op: 'archive', ids: [id], rev: same.rev });
  const undone = await store({ op: 'recover', rev: archived.rev });
  assert.deepEqual(undone.profiles, renamed.profiles);
  const cleared = await store({ op: 'clearRecovery', rev: undone.rev });
  await assert.rejects(f.reopen()({ op: 'recover', rev: cleared.rev }), /没有可恢复/);
});

test('Corrupt undo metadata cannot inject process data, unsafe URLs or duplicate profile targets', async (t) => {
  const f = fixture(t), store = f.reopen();
  const s = await seed(store, 2), id = s.profiles[0].id;
  const raw = JSON.parse(readFileSync(f.file));
  for (const values of [{ pid: 123 }, { browserFamily: 'Edge' }, { urls: ['file:///secret'] }, { tags: [null] }, { route: 'missing' }]) {
    raw.recovery = { at: 1, redo: false, items: [{ id, values }] };
    writeFileSync(f.file, JSON.stringify(raw));
    assert.equal((await f.reopen()({ op: 'state' })).recovery, undefined);
  }
  raw.recovery.items = Array(2).fill({ id, values: { name: 'duplicate' } });
  writeFileSync(f.file, JSON.stringify(raw));
  await assert.rejects(f.reopen()({ op: 'recover', rev: s.rev }), /没有可恢复/);
});

test('Policy batch persists, rejects invalid date/status and refuses partially active routes', async (t) => {
  const f = fixture(t), store = f.reopen();
  const s = await seed(store), ids = s.routes.map((r) => r.id), rev = s.rev;
  const before = readFileSync(f.file);
  for (const patch of [{ expires: '2025-02-29' }, { expires: '2025-2-02' }, { disabled: 'false' },
    { group: '' }, { ids: [ids[1], 'missing'], group: 'X' }, { ids: [ids[1], ids[1]], group: 'X' }])
    await assert.rejects(store({ op: 'routePolicy', ids, rev, ...patch }));
  assert.deepEqual(readFileSync(f.file), before);
  const updated = await store({ op: 'routePolicy', ids, rev, group: 'QA', expires: '2096-02-29' });
  assert.deepEqual((await f.reopen()({ op: 'state' })).routes, updated.routes);
  const active = await store({ op: 'start', ids: [s.profiles[0].id], rev: updated.rev });
  await assert.rejects(store({ op: 'routePolicy', ids, rev: active.rev, disabled: true }), /关闭/);
  assert.deepEqual((await store({ op: 'state' })).routes, updated.routes);
});

test('Expiry is inclusive, blocks checks, prevents midnight race and never falls back', async (t) => {
  const f = fixture(t);
  let day = '2026-12-17';
  f.adapter.localDay = () => day;
  let calls = 0;
  f.adapter.check = async () => { calls++; day = '2026-12-18'; return { level: 'tcp' }; };
  const store = f.reopen(), s = await seed(store), id = s.routes[0].id;
  const policy = await store({ op: 'routePolicy', rev: s.rev, ids: [id], expires: day });
  const start = { op: 'start', ids: [s.profiles[0].id], rev: policy.rev };
  await assert.rejects(store(start), /过期/);
  await assert.rejects(store(start), /过期/);
  for (const op of ['check', 'verify']) await assert.rejects(store({ op, id, rev: policy.rev }), /过期/);
  const disabled = await store({ op: 'routePolicy', ids: [id], rev: policy.rev, disabled: true, expires: '' });
  await assert.rejects(store({ ...start, rev: disabled.rev }), /停用/);
  assert.equal(calls, 1);
  assert.equal(f.calls.length, 0);
  const enabled = await store({ op: 'routePolicy', ids: [id], rev: disabled.rev, disabled: false, expires: day });
  await store({ ...start, rev: enabled.rev });
  assert.equal(f.calls[0].endpoint, a);
});

test('Backup v3 round-trips route policy and refuses to downgrade conflicting endpoints', async (t) => {
  const store = fixture(t).reopen(), seedState = await seed(store);
  const changed = await store({ op: 'routePolicy', ids: [seedState.routes[0].id], rev: seedState.rev,
    group: '归档', disabled: true, expires: '2024-02-29' });
  const { backup } = await store({ op: 'exportConfig', rev: changed.rev });
  assert.equal(backup.version, 3);
  const dest = fixture(t).reopen();
  const imported = await dest({ op: 'importConfig', rev: 0, backup });
  assert.equal(imported.routes[0].group, '归档');
  assert.equal(imported.routes[0].expires, '2024-02-29');
  assert.equal(imported.routes[0].disabled, true);
  backup.routes[0].disabled = false;
  await assert.rejects(dest({ op: 'importConfig', rev: imported.rev, backup }), /同地址/);
  assert.equal((await dest({ op: 'state' })).rev, imported.rev);
});

test('History survives restart, limits to 20 steps and invalidates redo on branch', async (t) => {
  const f = fixture(t);
  let store = f.reopen(), s = await seed(store);
  const ids = [s.profiles[0].id];
  for (let i = 0; i < 24; i++) s = await store({ op: 'batchEdit', rev: s.rev, ids, group: 'g' + i });
  assert.equal(s.recovery.undoCount, 20);
  store = f.reopen();
  for (let i = 0; i < 20; i++) s = await store({ op: 'recover', rev: s.rev, direction: 'undo' });
  assert.equal(s.profiles[0].group, 'g3');
  assert.equal(s.recovery.redoCount, 20);
  await assert.rejects(store({ op: 'recover', rev: s.rev, direction: 'undo' }), /没有可恢复/);
  store = f.reopen();
  for (let i = 0; i < 2; i++) s = await store({ op: 'recover', rev: s.rev, direction: 'redo' });
  assert.equal(s.profiles[0].group, 'g5');
  const branched = await store({ op: 'batchEdit', ids, group: 'branch', rev: s.rev });
  assert.equal(branched.recovery.redoCount, 0);
  await assert.rejects(store({ op: 'recover', rev: branched.rev, direction: 'redo' }), /没有可恢复/);
});

test('Legacy one-step history migrates and upgrade snapshot preserves the old config bytes', async (t) => {
  const f = fixture(t), s = await seed(f.reopen());
  const old = JSON.parse(readFileSync(f.file));
  delete old.history;
  delete old.savedBy;
  old.recovery = { at: 10, redo: false, items: [{ id: s.profiles[0].id, values: { group: '原分组' } }] };
  writeFileSync(f.file, JSON.stringify(old));
  const store = f.reopen();
  const undone = await store({ op: 'recover', rev: s.rev });
  assert.equal(undone.profiles[0].group, '原分组');
  await store({ op: 'recover', rev: undone.rev });
  assert.equal(readFileSync(f.file + '.before-' + s.version, 'utf8'), JSON.stringify(old));
});

test('Config recovery requires opt-in, validates previous state and preserves damaged bytes', async (t) => {
  const f = fixture(t), s = await seed(f.reopen());
  const restore = () => openStore(f.root, { ...f.adapter, restorePrevious: true });
  assert.throws(restore, /正常/);
  const good = readFileSync(f.file);
  writeFileSync(f.file, '{broken');
  writeFileSync(f.file + '.prev', 'broken');
  assert.throws(restore);
  writeFileSync(f.file + '.prev', good);
  assert.throws(() => openStore(f.root, { ...f.adapter, offerRepair: true }), { code: 'ORBIT_REPAIR' });
  assert.equal(readFileSync(f.file, 'utf8'), '{broken');
  const recovered = await restore()({ op: 'state' });
  assert.deepEqual(recovered.profiles, s.profiles);
  const { readdirSync } = await import('node:fs');
  const copy = readdirSync(f.root).find((n) => n.startsWith('orbit.json.damaged-'));
  assert.equal(readFileSync(join(f.root, copy), 'utf8'), '{broken');
  writeFileSync(f.file, '{"v":2}');
  assert.throws(restore, /版本/);
  writeFileSync(f.file + '.prev', JSON.stringify({ ...JSON.parse(good), profiles: [{ ...JSON.parse(good).profiles[0], pid: process.pid }] }));
  writeFileSync(f.file, '{');
  assert.throws(restore, /关闭/);
});

test('Arrangement derives slots, directories and PIDs, rejects stopped targets and arbitrary layouts', async (t) => {
  const f = fixture(t), seen = [];
  f.adapter.windowAction = async (request) => { seen.push(request); return 'ok'; };
  const store = f.reopen(), s = await seed(store, 2), ids = s.profiles.map((p) => p.id);
  const args = { op: 'arrange', layout: 'columns', ids, index: 80, pid: 1, count: 200, dir: 'other' };
  await assert.rejects(store({ ...args, rev: s.rev }), /运行中/);
  const active = await store({ op: 'startMany', rev: s.rev, ids });
  await assert.rejects(store({ ...args, rev: active.rev, layout: 'unknown' }), /排列方式/);
  await store({ ...args, rev: active.rev });
  assert.deepEqual(seen.map((r) => [r.index, r.count, r.pid, r.dir]), ids.map((id, i) => [i, 2, 3001+i, f.profileDir(id)]));
});
