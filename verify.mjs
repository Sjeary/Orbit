import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { performance } from 'node:perf_hooks';
import { normalizeProxy } from './runtime.mjs';

// Manual checks only. The destination, port and request path cannot come from the user or the proxy.
const target = 'api.ipify.org';
const authority = target + ':443';
const responseLimit = 1024;
const headerLimit = 16 * 1024;

class ProbeError extends Error {}
function fail(message) {
  throw new ProbeError(message);
}

// A one-shot agent gives Node's HTTP parser the *existing* socket. Do not use the
// ambient HTTP(S) agent or resolve the target locally, even if this socket fails.
function onSocket(socket, options) {
  const agent = new http.Agent({ keepAlive: false });
  agent.createConnection = () => socket;
  const request = http.request({
    host: target,
    port: 443,
    agent,
    maxHeaderSize: headerLimit,
    lookup: (_name, _options, callback) => callback(new ProbeError('出口核验不允许直连')),
    ...options,
  });
  // Once the response or tunnel is handed off, an abort can also signal a late request error.
  request.on('error', () => {});
  return request;
}

async function httpTunnel(socket, signal) {
  const req = onSocket(socket, {
    method: 'CONNECT',
    path: authority,
    headers: { Host: authority, Connection: 'keep-alive' },
    signal,
  });
  const ready = once(req, 'connect', { signal });
  req.end();
  const [response, tunnel, remainder] = await ready;
  if (response.statusCode === 407) fail('代理要求认证，无法使用免认证连接');
  if (response.statusCode !== 200) fail('代理拒绝连接核验服务，HTTP ' + response.statusCode);
  if (tunnel !== socket || remainder.length) fail('代理返回了异常的隧道响应');
}

function readExactly(socket, size) {
  return new Promise((resolve, reject) => {
    function cleanup() {
      socket.off('readable', read);
      socket.off('end', stop);
      socket.off('error', stop);
      socket.off('close', stop);
    }
    function stop() {
      cleanup();
      reject(new ProbeError('SOCKS5 代理在握手期间断开'));
    }
    function read() {
      const bytes = socket.read(size);
      if (bytes === null) return;
      if (bytes.length !== size) return stop();
      cleanup();
      resolve(bytes);
    }
    if (socket.destroyed || socket.readableEnded) return stop();
    socket.on('readable', read).once('end', stop).once('error', stop).once('close', stop);
    read();
  });
}

async function socksTunnel(socket) {
  socket.write(Buffer.from([5, 1, 0]));
  const [version, method] = await readExactly(socket, 2);
  if (version !== 5 || method !== 0) fail('代理不支持 SOCKS5 免认证握手');
  // RFC 1928 ATYP 03 keeps destination name resolution at the proxy.
  const domain = Buffer.from(target, 'ascii');
  socket.write(Buffer.from([5, 1, 0, 3, domain.length, ...domain, 0x01, 0xbb]));
  const [protocol, result, reserved, type] = await readExactly(socket, 4);
  if (protocol !== 5 || reserved !== 0 || result !== 0) fail('SOCKS5 代理无法建立到核验服务的连接');
  const length = type === 1 ? 4 : type === 4 ? 16 : type === 3 ? (await readExactly(socket, 1))[0] : 0;
  if (!length) fail('SOCKS5 代理响应的地址格式无效');
  await readExactly(socket, length + 2);
  if (socket.readableLength) fail('SOCKS5 代理返回了异常的隧道响应');
}

async function fetchAddress(socket, signal) {
  const req = onSocket(socket, {
    method: 'GET',
    path: '/?format=json',
    headers: {
      Host: target,
      Accept: 'application/json',
      'Accept-Encoding': 'identity',
      Connection: 'close',
    },
    signal,
  });
  const received = once(req, 'response', { signal });
  req.end();
  const [res] = await received;
  if (res.statusCode !== 200) {
    const note = res.statusCode >= 300 && res.statusCode < 400 ? '，未跟随重定向' : '';
    fail('出口核验服务返回 HTTP ' + res.statusCode + note);
  }
  if (Number(res.headers['content-length']) > responseLimit) fail('出口核验响应过大');
  const chunks = [];
  let total = 0;
  for await (const chunk of res) {
    total += chunk.length;
    if (total > responseLimit) fail('出口核验响应过大');
    chunks.push(chunk);
  }
  let ip;
  try {
    ip = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.ip;
  } catch {
    fail('出口核验服务未返回有效 JSON');
  }
  if (typeof ip !== 'string' || !net.isIP(ip) || ip.includes('%')) fail('出口核验服务未返回有效 IP');
  return ip;
}

export async function verifyProxy(endpoint, timeoutMs = 8000) {
  const canonical = normalizeProxy(endpoint);
  const url = new URL(canonical);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const level = url.protocol.slice(0, -1);
  // URL strips default ports (80 and 443). normalizeProxy requires an explicit port.
  const port = Number(canonical.slice(canonical.lastIndexOf(':') + 1));
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000)
    fail('出口核验时限必须在 1–30000 毫秒之间');
  const start = performance.now();
  const controller = new AbortController();
  const { signal } = controller;
  const sockets = [];
  function track(socket) {
    // Handle late stream errors after the HTTP parser has detached or the deadline has expired.
    socket.on('error', () => {});
    sockets.unshift(socket);
    return socket;
  }
  async function secure(socket, name) {
    const stream = track(
      tls.connect({
        socket,
        host: name,
        servername: net.isIP(name) ? undefined : name,
        rejectUnauthorized: true,
        checkServerIdentity: (_name, certificate) => tls.checkServerIdentity(name, certificate),
        minVersion: 'TLSv1.2',
        ALPNProtocols: ['http/1.1'],
      }),
    );
    await once(stream, 'secureConnect', { signal });
    return stream;
  }
  function close() {
    for (const socket of sockets) socket.destroy();
  }
  const timer = setTimeout(() => {
    controller.abort();
    close();
  }, timeoutMs);
  let stage = '无法连接指定代理';
  try {
    let socket = track(net.connect({ host, port }));
    await once(socket, 'connect', { signal });
    if (level === 'https') {
      stage = '代理 TLS 握手或证书校验失败';
      socket = await secure(socket, host);
    }
    stage = '代理隧道建立失败';
    if (level === 'socks5') await socksTunnel(socket);
    else await httpTunnel(socket, signal);
    stage = '出口核验服务 TLS 握手或证书校验失败';
    const targetSocket = await secure(socket, target);
    stage = '出口核验响应不完整或格式异常';
    const ip = await fetchAddress(targetSocket, signal);
    return { level, ip, ms: Math.round(performance.now() - start) };
  } catch (error) {
    if (signal.aborted) fail('出口核验超时');
    if (error instanceof ProbeError) throw error;
    fail(stage);
  } finally {
    clearTimeout(timer);
    close();
  }
}
