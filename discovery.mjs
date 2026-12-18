import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { normalizeProxy } from './runtime.mjs';

const exec = promisify(execFile);

// Read explicit loopback listeners only. Never resolve host names, scan ports, or run PAC scripts.
export function localEndpoints({ env = {}, windows = '', mac = '' }) {
  const endpoints = new Set();
  function add(address, scheme = 'http') {
    if (typeof address !== 'string') return;
    const raw = address.trim().replace(/\/$/, '');
    const match = /^(?:(https?|socks5):\/\/)?(localhost|127\.0\.0\.1|\[::1\]):(\d{1,5})$/i.exec(raw);
    if (!match) return;
    const host = match[2].toLowerCase() === 'localhost' ? '127.0.0.1' : match[2];
    try {
      endpoints.add(normalizeProxy(`${match[1] || scheme}://${host}:${match[3]}`));
    } catch { /* Ignore invalid ports without reflecting user input. */ }
  }
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) {
    add(env[key]);
    add(env[key.toLowerCase()]);
  }
  for (const spec of windows.split(';')) {
    // http= and https= select destination traffic, not the transport to the proxy.
    const pair = /^(?:(https?|socks)=)?([^=]+)$/i.exec(spec.trim());
    if (pair) add(pair[2], pair[1]?.toLowerCase() === 'socks' ? 'socks5' : 'http');
  }
  const values = new Map();
  for (const line of mac.split('\n')) {
    const match = /^\s*((?:HTTPS?|SOCKS)(?:Enable|Proxy|Port))\s*:\s*(\S+)\s*$/.exec(line);
    if (match) values.set(match[1], match[2]);
  }
  for (const prefix of ['HTTP', 'HTTPS', 'SOCKS']) {
    if (values.get(prefix + 'Enable') !== '1') continue;
    const host = values.get(prefix + 'Proxy');
    add(`${host === '::1' ? '[::1]' : host}:${values.get(prefix + 'Port')}`, prefix === 'SOCKS' ? 'socks5' : 'http');
  }
  return [...endpoints];
}

export async function discoverLocal() {
  const input = { env: process.env };
  const options = { timeout: 4000, maxBuffer: 65536, windowsHide: true, shell: false };
  try {
    if (process.platform === 'win32') {
      const root = process.env.SystemRoot;
      if (!/^[a-z]:\\[^:*?"<>|\x00-\x1f]+$/i.test(root)) throw Error();
      const reg = join(root, 'System32', 'reg.exe');
      const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
      const read = async (name) => (await exec(reg, ['query', key, '/v', name], options)).stdout;
      if (/ProxyEnable\s+REG_DWORD\s+0x1\s*$/im.test(await read('ProxyEnable')))
        input.windows = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(await read('ProxyServer'))?.[1];
    } else if (process.platform === 'darwin') {
      input.mac = (await exec('/usr/sbin/scutil', ['--proxy'], options)).stdout;
    }
  } catch { /* System settings may be absent or unavailable. Do not expose command output. */ }
  return localEndpoints(input);
}
