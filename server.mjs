import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, realpathSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { openStore, version } from './store.mjs';
import { MAX_CONFIG } from './config.mjs';
import { verifyBrowser } from './trust.mjs';
import { findBrowser } from './runtime.mjs';

export async function serve(base, options = {}) {
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const root = realpathSync(base);
  // All managers for the same directory claim one loopback port before reading data.
  const key = process.platform === 'win32' ? root.toLowerCase() : root;
  const port = 39000 + (createHash('sha256').update(key).digest().readUInt16LE(0) % 8000);
  const host = '127.0.0.1:' + port;
  const origin = 'http://' + host;
  const secret = randomBytes(32).toString('hex');
  const assets = new Map([
    ['/', ['text/html', 'index.html']],
    ['/ui.js', ['text/javascript', 'ui.js']],
    ['/theme.css', ['text/css', 'theme.css']],
  ]);
  for (const [url, [mime, path]] of assets)
    assets.set(url, [mime, readFileSync(new URL(path, import.meta.url))]);
  let handle, pending = 0, stopping = false;
  const app = http.createServer({ requestTimeout: 10000, headersTimeout: 8000 }, async (req, res) => {
    const send = (status, data, type = 'application/json') => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Frame-Options': 'DENY',
      });
      res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
    };
    if (req.headers.host !== host) return send(403, { error: '无效的主机名' });
    if (req.method === 'GET' && assets.has(req.url)) {
      const [type, body] = assets.get(req.url);
      return send(200, body, type);
    }
    if (req.method !== 'POST' || req.url !== '/api') return send(404, {});
    if (
      req.headers.origin !== origin ||
      req.headers.authorization !== 'Bearer ' + secret ||
      req.headers['content-type'] !== 'application/json'
    )
      return send(403, { error: '访问已过期，请重新打开终端中显示的完整链接' });
    try {
      const chunks = [];
      let bytes = 0;
      for await (const part of req) {
        bytes += part.length;
        if (bytes > MAX_CONFIG + 1024) return send(413, { error: '备份上限为 16 MiB' });
        chunks.push(part);
      }
      const command = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (
        !command ||
        typeof command !== 'object' ||
        Array.isArray(command) ||
        typeof command.op !== 'string'
      )
        return send(400, { error: '请求格式无效' });
      if (bytes > 65536 && !['previewConfig', 'importConfig'].includes(command.op))
        return send(413, { error: '单次普通请求超过 64 KiB，请分批操作' });
      if (stopping) return send(503, { error: '管理端正在退出' });
      pending++;
      try {
        send(200, await handle(command));
      } finally { pending--; }
    } catch (e) {
      send(400, {
        error:
          e instanceof SyntaxError
            ? '请求中的 JSON 格式无效'
            : e.code
              ? '本机操作失败，请检查目录和权限'
              : e.message,
      });
    }
  });
  app.listen({ host: '127.0.0.1', port, exclusive: true });
  await once(app, 'listening');
  try {
    handle = openStore(root, options);
  } catch (error) {
    app.close();
    throw error;
  }
  const handleState = () => handle({ op: 'state' });
  async function requestStop() {
    if (pending || stopping) return false;
    stopping = true;
    if ((await handleState()).profiles.some((p) => p.running)) {
      stopping = false;
      return false;
    }
    return true;
  }
  return { app, origin, url: origin + '/#' + secret, handleState, requestStop };
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
) {
  try {
    const base = process.env.ORBIT_HOME
      ? resolve(process.env.ORBIT_HOME)
      : join(homedir(), '.orbit-workspaces');
    const desktop = process.argv.includes('--desktop');
    const { app, url, handleState, requestStop } = await serve(base, {
      offerRepair: desktop, restorePrevious: process.argv.includes('--restore-previous'),
    });
    if (desktop) {
      // Private stdin from the tray. Never persist or pass the panel key on the tray command line.
      const input = createInterface({ input: process.stdin });
      console.log('ready');
      let opening = false;
      input.on('line', async (command) => {
        if (command === 'stop') {
          if (!(await requestStop())) return console.log('busy');
          input.close();
        } else if (command === 'open' && !opening) {
          opening = true;
          try {
            const browser = findBrowser((await handleState()).browserChoice);
            if (!browser) console.log('unavailable');
            else await openPanel(browser, url);
          } finally { opening = false; }
        } else if (command === 'status') {
          const state = await handleState();
          console.log('running ' + state.profiles.filter((p) => p.running).length);
        }
      });
      input.once('close', () => { process.stdin.pause(); app.close(); });
    } else console.log(
      '\nOrbit  ·  本机环境管理  /  v' +
        version +
        '\n\n请保留此窗口。若未自动打开，请在浏览器中打开下面的本次访问链接，请勿转发。\n\n' +
        url +
        '\n\n按 Ctrl+C 关闭管理端。退出前请先在浏览器中关闭工作环境。\n',
    );
    const browser = findBrowser((await handleState()).browserChoice);
    if (!desktop && browser && !process.argv.includes('--no-open')) await openPanel(browser, url);
    async function openPanel(browser, url) {
      try {
        const verified = await verifyBrowser(browser);
        verified?.recheck();
      } catch (error) {
        if (desktop) return console.log('unavailable');
        console.error(error.message + '。管理端仍在运行，可用受信任的浏览器手动打开上方本机链接。');
        return;
      }
      const opener = spawn(browser.path, ['--new-window', url], { shell: false, stdio: 'ignore' });
      opener.on('error', () => console.log(desktop ? 'unavailable' : '未能打开管理页，请复制上方地址。'));
      opener.unref();
    }
  } catch (e) {
    console.error(
      e.code === 'EADDRINUSE' ? '该数据目录的管理端已在运行，或本机端口被占用。请返回原窗口。' : e.message,
    );
    process.exitCode = e.code === 'ORBIT_REPAIR' ? 42 : 1;
  }
}
