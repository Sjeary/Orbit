import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { verifyProxy } from './verify.mjs';

const loopback = '127.0.0.1';
const target = 'api.ipify.org';
const answer = '{"ip":"192.0.2.80"}';
const ok = 'HTTP/1.1 200 OK\r\nContent-Length: ' + answer.length + '\r\n\r\n' + answer;
const connectOK = 'HTTP/1.1 200 Connection Established\r\n\r\n';
let work, service, gateway;

// Throwaway test-only self-signed identities. Trust lives only inside each test's mocked client.
function identity(id, san) {
  const openssl =
    [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
      .filter(Boolean)
      .map((root) => join(root, 'Git', 'usr', 'bin', 'openssl.exe'))
      .find(existsSync) || 'openssl';
  const cfg = join(work, id + '.cnf');
  const cert = join(work, id + '.crt');
  const key = join(work, id + '.key');
  writeFileSync(
    cfg,
    [
      '[req]',
      'prompt=no',
      'distinguished_name=dn',
      'x509_extensions=extensions',
      '[dn]',
      'CN=Orbit local ' + id + ' test',
      '[extensions]',
      'subjectAltName=' + san,
      '',
    ].join('\n'),
  );
  execFileSync(
    openssl,
    [
      'req',
      '-x509',
      '-nodes',
      '-newkey',
      'rsa:2048',
      '-days',
      '1',
      '-config',
      cfg,
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'pipe' },
  );
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

before(() => {
  work = mkdtempSync(join(tmpdir(), 'orbit-tls-'));
  service = identity('service', 'DNS:' + target);
  gateway = identity('gateway', 'IP:' + loopback);
});
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

async function localServer(t, identity, accept) {
  const sockets = new Set();
  const server = identity ? tls.createServer(identity, accept) : net.createServer(accept);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  server.listen(0, loopback);
  await once(server, 'listening');
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return server.address().port;
}

async function fixture(t, scheme, opts = {}) {
  const events = { dns: [], handshakes: [], requests: [], connections: [] };
  const servicePort = await localServer(t, opts.targetCert || service, (socket) => {
    events.dns.push(socket.servername);
    socket.on('error', () => {});
    let received = '';
    socket.on('data', (chunk) => {
      received += chunk.toString('ascii');
      if (!received.includes('\r\n\r\n')) return;
      events.requests.push(received);
      if (opts.reply) opts.reply(socket);
      else socket.end(ok);
    });
  });
  function tunnel(client) {
    // The test gateway connects only to this fixture. It never follows a received hostname.
    const server = new net.Socket().connect(servicePort, loopback);
    client.on('close', () => server.destroy());
    server.on('error', () => client.destroy());
    server.pipe(client).pipe(server);
  }
  const proxyPort = await localServer(
    t,
    scheme === 'https' ? opts.proxyCert || gateway : null,
    (client) => {
      client.on('error', () => {});
      if (opts.gateway) return opts.gateway(client);
      let input = Buffer.alloc(0);
      let greeting = true;
      function receive(chunk) {
        input = Buffer.concat([input, chunk]);
        if (scheme === 'socks5') {
          if (greeting) {
            if (input.length < 3) return;
            greeting = false;
            events.handshakes.push([...input]);
            input = Buffer.alloc(0);
            client.write(Buffer.from([5]));
            setImmediate(() => client.write(Buffer.from([0])));
            return;
          }
          if (input.length < 5 || input.length < 7 + input[4]) return;
          events.handshakes.push([...input]);
          client.off('data', receive);
          client.write(Buffer.from([5, 0, 0, 3]));
          setImmediate(() => {
            client.write(Buffer.from([3, 97, 98, 99, 0, 1]));
            tunnel(client);
          });
        } else {
          if (!input.includes('\r\n\r\n')) return;
          events.handshakes.push(input.toString('ascii'));
          client.off('data', receive);
          client.write(connectOK);
          tunnel(client);
        }
      }
      client.on('data', receive);
    },
  );

  // Deny any additional TCP dial attempts from the verifier itself.
  const connect = net.connect;
  t.mock.method(net, 'connect', (options) => {
    events.connections.push({ host: options.host, port: options.port });
    assert.deepEqual(options, { host: loopback, port: proxyPort });
    return connect(options);
  });
  const secure = tls.connect;
  t.mock.method(tls, 'connect', (options) => {
    assert.ok(options.socket, 'must only upgrade existing streams');
    assert.equal(options.rejectUnauthorized, true);
    return secure({ ...options, ca: opts.trusted || [service.cert, gateway.cert] });
  });
  const endpoint = scheme + '://' + loopback + ':' + proxyPort;
  return { endpoint, events, proxyPort };
}

for (const level of ['http', 'https', 'socks5']) {
  test('Verify the fixed destination through one ' + level + ' proxy', async (t) => {
    const { endpoint, events, proxyPort } = await fixture(t, level);
    const data = await verifyProxy(endpoint, 3000);
    assert.deepEqual(data, { level, ip: '192.0.2.80', ms: data.ms });
    assert.ok(Number.isInteger(data.ms) && data.ms >= 0);
    assert.deepEqual(events.connections, [{ host: loopback, port: proxyPort }]);
    if (level === 'socks5') {
      assert.deepEqual(events.handshakes, [
        [5, 1, 0],
        [5, 1, 0, 3, target.length, ...Buffer.from(target), 1, 187],
      ]);
    } else {
      assert.equal(events.handshakes.length, 1);
      assert.match(
        events.handshakes[0],
        /^CONNECT api\.ipify\.org:443 HTTP\/1\.1\r\nHost: api\.ipify\.org:443\r\n/,
      );
    }
    assert.deepEqual(events.dns, [target]);
    assert.equal(events.requests.length, 1);
    assert.match(events.requests[0], /^GET \/\?format=json HTTP\/1\.1\r\nHost: api\.ipify\.org\r\n/);
    assert.doesNotMatch(events.requests[0], /authorization|cookie/i);
  });
}

test('Handle chunked transfer and split IP response', async (t) => {
  const { endpoint } = await fixture(t, 'http', {
    reply: (s) => {
      s.write('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n7\r\n{"ip":"\r\n');
      setImmediate(() => s.end('d\r\n2001:db8::1"}\r\n0\r\n\r\n'));
    },
  });
  assert.equal((await verifyProxy(endpoint, 3000)).ip, '2001:db8::1');
});

for (const [name, options, expected] of [
  ['wrong proxy identity', () => ({ proxyCert: service }), /代理 TLS/],
  ['wrong destination identity', () => ({ targetCert: gateway }), /核验服务 TLS/],
  ['untrusted destination issuer', () => ({ trusted: [gateway.cert] }), /核验服务 TLS/],
  [
    'proxy rejects CONNECT',
    () => ({
      gateway: (s) => s.once('data', () => s.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')),
    }),
    /认证/,
  ],
  [
    'oversized CONNECT headers',
    () => ({
      gateway: (s) =>
        s.once('data', () => s.end('HTTP/1.1 200 OK\r\nX-Test: ' + 'x'.repeat(20000) + '\r\n\r\n')),
    }),
    /隧道/,
  ],
]) {
  test(name + ' fails before the address request', async (t) => {
    const { endpoint, events } = await fixture(t, 'https', options());
    await assert.rejects(verifyProxy(endpoint, 3000), expected);
    assert.equal(events.requests.length, 0);
    assert.equal(events.connections.length, 1);
  });
}

for (const [name, raw, expected] of [
  [
    'redirect',
    'HTTP/1.1 302 Found\r\nLocation: https://other.invalid/\r\nContent-Length: 0\r\n\r\n',
    /302/,
  ],
  ['malformed JSON', 'HTTP/1.1 200 OK\r\n\r\nnot-json', /JSON/],
  ['invalid IP', 'HTTP/1.1 200 OK\r\n\r\n{"ip":"not an IP"}', /有效 IP/],
  ['oversized declared body', 'HTTP/1.1 200 OK\r\nContent-Length: 1025\r\n\r\n', /过大/],
  ['oversized streamed body', 'HTTP/1.1 200 OK\r\n\r\n' + ' '.repeat(1025), /过大/],
  ['truncated body', 'HTTP/1.1 200 OK\r\nContent-Length: 120\r\n\r\n' + answer, /不完整/],
]) {
  test('Reject ' + name + ' without a second network request', async (t) => {
    const { endpoint, events } = await fixture(t, 'http', { reply: (s) => s.end(raw) });
    await assert.rejects(verifyProxy(endpoint, 3000), expected);
    assert.equal(events.connections.length, 1);
    assert.equal(events.requests.length, 1);
  });
}

test('SOCKS5 authentication rejected', async (t) => {
  const { endpoint } = await fixture(t, 'socks5', {
    gateway: (s) => s.once('data', () => s.end(Buffer.from([5, 2]))),
  });
  await assert.rejects(verifyProxy(endpoint, 3000), /免认证/);
});
test('Incomplete SOCKS5 reply fails closed', async (t) => {
  const { endpoint } = await fixture(t, 'socks5', {
    gateway: (s) => s.once('data', () => s.end(Buffer.from([5]))),
  });
  await assert.rejects(verifyProxy(endpoint, 3000), /断开/);
});
test('Slow SOCKS5 handshake reaches the end-to-end deadline', async (t) => {
  const { endpoint } = await fixture(t, 'socks5', { gateway: (s) => s.resume() });
  await assert.rejects(verifyProxy(endpoint, 150), /超时/);
});
test('Slow response reaches the end-to-end deadline after headers arrive', async (t) => {
  const { endpoint } = await fixture(t, 'http', {
    reply: (s) => s.write('HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n{'),
  });
  await assert.rejects(verifyProxy(endpoint, 350), /超时/);
});
test('Reject unsupported addresses and invalid deadlines before opening any connection', async (t) => {
  const attempted = t.mock.method(net, 'connect', () => assert.fail('no dial expected'));
  await assert.rejects(verifyProxy('https://user:secret@localhost:123'), /用户名/);
  await assert.rejects(verifyProxy('https://localhost:123/?url=other'), /路径/);
  await assert.rejects(verifyProxy('socks5://localhost:123', 0), /时限/);
  assert.equal(attempted.mock.callCount(), 0);
});

test('A silent HTTP proxy times out without opening a fallback connection', async (t) => {
  const { endpoint, events } = await fixture(t, 'http', { gateway: (s) => s.resume() });
  await assert.rejects(verifyProxy(endpoint, 150), /超时/);
  assert.equal(events.connections.length, 1);
  assert.equal(events.requests.length, 0);
});

test('Do not trust unsolicited tunnel bytes preceding destination TLS', async (t) => {
  const { endpoint } = await fixture(t, 'http', {
    gateway: (s) => s.once('data', () => s.end(connectOK + 'extra')),
  });
  await assert.rejects(verifyProxy(endpoint, 3000), /异常的隧道/);
});
