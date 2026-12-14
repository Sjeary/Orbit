import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildArgs, checkProxy, findBrowser, launch, normalizeProxy } from './runtime.mjs';

const base = { dir: join(tmpdir(), 'Orbit test A'), urls: [], endpoint: null };

test('Only explicit absolute executables override the browser', () => {
  const previous = process.env.ORBIT_BROWSER;
  try {
    process.env.ORBIT_BROWSER = process.execPath;
    assert.equal(findBrowser()?.path, process.execPath);
    process.env.ORBIT_BROWSER = 'random-relative-name';
    assert.equal(findBrowser(), null);
  } finally {
    if (previous === undefined) delete process.env.ORBIT_BROWSER;
    else process.env.ORBIT_BROWSER = previous;
  }
});

test('Proxy normalization preserves default ports and canonicalizes IPv6', () => {
  assert.equal(normalizeProxy(' HTTPS://Proxy.Example:443 '), 'https://proxy.example:443');
  assert.equal(normalizeProxy('http://127.0.0.1:80'), 'http://127.0.0.1:80');
  assert.equal(normalizeProxy('socks5://[0:0:0:0:0:0:0:1]:1080'), 'socks5://[::1]:1080');
  for (const raw of [
    null,
    '',
    'http://host',
    'http://host:0',
    'http://host:65536',
    'http://@host:80',
    'http://user:pass@host:80',
    'https://host:443/',
    'https://host:99?a',
    'http://host:80#x',
    'ftp://host:80',
    'http://host:80,direct://',
    'http://[fe80::zz]:80',
    'http://::1:8080',
    'http://127.1:80',
    'http://a..b:80',
    'http://host:80\n--switch',
    'socks5://localhost:1080;direct://',
  ]) {
    assert.throws(() => normalizeProxy(raw));
  }
});

test('One user data directory, optional fixed route, and only http(s) pages', () => {
  const args = buildArgs(base);
  assert.equal(args.at(-1), 'about:blank');
  assert.equal(args.filter((a) => a.startsWith('--proxy-')).length, 0);
  assert.ok(args.includes('--user-data-dir=' + base.dir));
  const fixed = buildArgs({
    ...base,
    endpoint: 'socks5://127.0.0.1:1080',
    urls: ['https://example.org', 'http://localhost:8888/a?q=@yes'],
  });
  assert.ok(fixed.includes('--proxy-server=socks5://127.0.0.1:1080'));
  assert.deepEqual(fixed.slice(-2), ['https://example.org/', 'http://localhost:8888/a?q=@yes']);
  for (const url of [
    'javascript:alert(1)',
    '--user-data-dir=/x',
    'file:///etc',
    'http://a:b@host/',
    'https://@host',
    'https://host\\other',
    'https://host\n--switch',
    'http:///path',
    null,
  ]) {
    assert.throws(() => buildArgs({ ...base, urls: [url] }));
  }
  for (const entry of [{ dir: 'relative' }, { urls: 1 }, { endpoint: undefined }, { endpoint: '' }]) {
    assert.throws(() => buildArgs({ ...base, ...entry }));
  }
});

async function loopback(t, onConnect) {
  const server = createServer((socket) => {
    socket.on('error', () => socket.destroy());
    onConnect(socket);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return '127.0.0.1:' + server.address().port;
}

test('HTTP availability means TCP only. TLS rejects plaintext replies', async (t) => {
  const addr = await loopback(t, (socket) =>
    socket.once('data', () => socket.end('HTTP/1.0 200 OK\r\n\r\n')),
  );
  const result = await checkProxy('http://' + addr);
  assert.ok(result.ms >= 0);
  assert.equal(result.level, 'tcp');
  await assert.rejects(checkProxy('https://' + addr), /TLS|断开/);
});

test('SOCKS5 accepts fragmented no-auth response without issuing requests', async (t) => {
  let bytes = Buffer.alloc(0);
  const addr = await loopback(t, (socket) =>
    socket.on('data', (chunk) => {
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length === 3) {
        socket.write(Buffer.from([5]));
        setTimeout(() => socket.end(Buffer.from([0])), 15);
      }
    }),
  );
  const result = await checkProxy('socks5://' + addr);
  assert.equal(result.level, 'socks5');
  assert.deepEqual([...bytes], [5, 1, 0]);
});

test('SOCKS5 rejects authentication requests, early closure and timeout', async (t) => {
  const auth = await loopback(t, (socket) => socket.once('data', () => socket.end(Buffer.from([5, 2]))));
  const closed = await loopback(t, (socket) => socket.once('data', () => socket.end()));
  const idle = await loopback(t, (socket) => socket.resume());
  await assert.rejects(checkProxy('socks5://' + auth), /免认证/);
  await assert.rejects(checkProxy('socks5://' + closed), /断开/);
  await assert.rejects(checkProxy('socks5://' + idle, 100), /超时/);
});

test(
  'Launch hands arguments as separate strings to a mock executable',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'orbit-mock-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const mock = join(root, 'mock browser.mjs');
    const result = join(root, 'args.json');
    writeFileSync(
      mock,
      '#!/usr/bin/env node\nimport { writeFileSync } from "node:fs";\n' +
        'writeFileSync(' +
        JSON.stringify(result) +
        ', JSON.stringify(process.argv.slice(2)));\n',
      { mode: 0o700 },
    );
    const opts = {
      ...base,
      dir: join(root, 'A B'),
      urls: ['https://example.org/path?a=1&b=2'],
      browser: { path: mock, name: 'Mock' },
    };
    const child = launch(opts);
    assert.equal((await once(child, 'close'))[0], 0);
    assert.deepEqual(JSON.parse(readFileSync(result, 'utf8')), buildArgs(opts));
  },
);

test('Named browser choices never silently select another family', () => {
  const previous = process.env.ORBIT_BROWSER;
  try {
    delete process.env.ORBIT_BROWSER;
    assert.equal(findBrowser('other'), null);
    assert.equal(findBrowser('__proto__'), null);
    const choices = [
      ['chrome', 'Chrome'],
      ['edge', 'Edge'],
      ['chromium', 'Chromium'],
    ];
    let first = null;
    for (const [id, label] of choices) {
      const found = findBrowser(id);
      if (found) {
        assert.equal(found.name, label);
        first ??= found;
      }
    }
    assert.deepEqual(findBrowser('auto'), first);
    process.env.ORBIT_BROWSER = process.execPath;
    for (const id of ['auto', 'chrome', 'edge', 'chromium'])
      assert.equal(findBrowser(id).path, process.execPath);
    process.env.ORBIT_BROWSER = process.execPath + '\t.exe';
    assert.equal(findBrowser('edge'), null);
  } finally {
    if (previous === undefined) delete process.env.ORBIT_BROWSER;
    else process.env.ORBIT_BROWSER = previous;
  }
});

test('Launch arguments reject directory traversal, control characters and sparse URL entries', () => {
  const dirs = [base.dir + '/../../escape', base.dir + '\x7f', base.dir + '\nextra'];
  if (process.platform === 'win32') {
    dirs.push('\\\\host\\share\\example', 'C:\\temp\\con', 'C:\\Profile:other', 'C:\\temp\\trailing.');
  }
  for (const dir of dirs) assert.throws(() => buildArgs({ ...base, dir }));
  assert.throws(() => buildArgs({ ...base, urls: Array(1) }));
});
