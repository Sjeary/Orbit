// Run the real frontend, API, and data store, but never touch a real browser process.
import { EventEmitter } from 'node:events';
import { basename, join } from 'node:path';
import { appendFileSync, readdirSync } from 'node:fs';
import { serve } from '../server.mjs';
import { buildArgs } from '../runtime.mjs';

const base = process.env.ORBIT_HOME;
if (!base || !basename(base).startsWith('orbit-e2e-') || readdirSync(base).length) {
  throw new Error('The acceptance fixture requires a new, isolated test directory');
}
const record = (event) =>
  appendFileSync(join(base, 'fixture.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
const active = new Map();
const blocked = new Set();
const working = 'http://127.0.0.1:16001';
const broken = 'socks5://127.0.0.1:16002';
let serial = 900000;
const { app, url } = await serve(base, {
  browser: { name: 'Chromium (test)', path: process.execPath },
  alive: (pid) => active.has(pid),
  discoverLocal: async () => [working, 'http://127.0.0.1:16004'],
  check: async (endpoint) => {
    record({ op: 'check', endpoint });
    if (endpoint === broken) throw Error('模拟线路离线');
    if (endpoint !== working) throw Error('非测试线路');
    return { ms: 7, level: 'tcp' };
  },
  verify: async (endpoint) => {
    record({ op: 'verify', endpoint });
    if (![working, 'socks5://127.0.0.1:16003'].includes(endpoint)) throw Error('非测试线路');
    return { ms: 15, level: 'http', ip: '192.0.2.17' };
  },
  launch: (opts) => {
    const args = buildArgs(opts);
    const child = new EventEmitter();
    child.pid = serial++;
    child.unref = () => {};
    active.set(child.pid, opts.dir);
    if (opts.endpoint === 'socks5://127.0.0.1:16003') blocked.add(child.pid);
    record({
      op: 'launch',
      profile: basename(opts.dir),
      proxy: args.find((arg) => arg.startsWith('--proxy-server=')) || 'system',
    });
    queueMicrotask(() => child.emit('spawn'));
    return child;
  },
  windowAction: async ({ pid, dir, action }) => {
    if (!active.has(pid) || active.get(pid) !== dir) throw Error('环境不匹配');
    if (action === 'dismiss') {
      if (!blocked.delete(pid)) throw Error('无弹窗');
    } else if (blocked.has(pid)) throw Object.assign(Error('请先处理弹窗'), { canDismiss: true });
    if (action === 'close') active.delete(pid);
    record({ op: action, profile: basename(dir) });
    return action === 'close' ? '已关闭测试环境' : '已聚焦测试环境';
  },
});
// The runner receives the ephemeral login URL through a private pipe only.
if (process.stdout.isTTY) throw Error('Launch via e2e/run.py');
process.stdout.write(url + '\n');
process.stdin.resume();
process.stdin.once('end', () => {
  app.close();
  app.closeAllConnections();
});
