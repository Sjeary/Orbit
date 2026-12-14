import { spawn } from 'node:child_process';
import { accessSync, constants, mkdirSync, statSync } from 'node:fs';
import { connect, isIP } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join, parse, resolve } from 'node:path';
import { connect as connectTLS } from 'node:tls';
import { performance } from 'node:perf_hooks';

function executable(file) {
  if (typeof file !== 'string' || !isAbsolute(file)) return false;
  if (process.platform === 'win32' && !/\.exe$/i.test(file)) return false;
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function findBrowser() {
  const override = process.env.ORBIT_BROWSER;
  if (override) return executable(override) ? { path: override, name: '指定浏览器' } : null;

  const candidates = [];
  function add(name, ...paths) {
    for (const path of paths) candidates.push({ name, path });
  }
  if (process.platform === 'win32') {
    const roots = [
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      process.env.LOCALAPPDATA,
    ].filter((root) => root && isAbsolute(root));
    add('Chrome', ...roots.map((root) => join(root, 'Google/Chrome/Application/chrome.exe')));
    add('Edge', ...roots.map((root) => join(root, 'Microsoft/Edge/Application/msedge.exe')));
    add('Chromium', ...roots.map((root) => join(root, 'Chromium/Application/chrome.exe')));
  } else if (process.platform === 'darwin') {
    for (const app of ['Google Chrome', 'Microsoft Edge', 'Chromium']) {
      const path = `${app}.app/Contents/MacOS/${app}`;
      add(app, join('/Applications', path), join(homedir(), 'Applications', path));
    }
  } else {
    add('Chrome', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/opt/google/chrome/chrome');
    add('Chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium');
    add('Edge', '/usr/bin/microsoft-edge-stable', '/usr/bin/microsoft-edge');
  }
  return candidates.find((item) => executable(item.path)) ?? null;
}

// Read the port from the original authority. URL.port elides explicit :80 and :443.
function parseEndpoint(raw) {
  const match =
    typeof raw === 'string' &&
    /^(https?|socks5):\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+):(\d{1,5})$/i.exec(raw.trim());
  const port = match && Number(match[3]);
  if (!match || !port || port > 65535) {
    throw new Error('请填写 http、https 或 socks5 地址和 1–65535 端口，不含用户名、密码或路径');
  }
  const scheme = match[1].toLowerCase();
  const rawHost = match[2].toLowerCase();
  let host;
  try {
    host = new URL('http://' + rawHost).hostname;
    if (!host.startsWith('[')) {
      if (
        host !== rawHost ||
        host.length > 254 ||
        host
          .replace(/\.$/, '')
          .split('.')
          .some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
      )
        throw new Error();
    }
  } catch {
    throw new Error('代理主机名或 IP 地址格式不正确，IPv6 地址请用方括号包围');
  }
  return { scheme, host, port };
}

export function normalizeProxy(raw) {
  const { scheme, host, port } = parseEndpoint(raw);
  return `${scheme}://${host}:${port}`;
}

// Only ask the selected endpoint. No CONNECT, target site request or external IP lookup.
export async function checkProxy(endpoint, timeoutMs = 3500) {
  const { scheme, host: authority, port } = parseEndpoint(endpoint);
  const host = authority.replace(/^\[|\]$/g, '');
  const start = performance.now();
  return new Promise((resolveCheck, reject) => {
    let socket,
      timer,
      finished = false;
    function finish(level, message) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket?.destroy();
      if (message) reject(new Error(message));
      else resolveCheck({ ms: Math.round(performance.now() - start), level });
    }
    try {
      timer = setTimeout(() => finish(null, '代理连接或握手超时'), timeoutMs);
      if (scheme === 'https') {
        const opts = { host, port, rejectUnauthorized: true };
        if (!isIP(host)) opts.servername = host;
        socket = connectTLS(opts, () => finish('tls'));
      } else {
        socket = connect({ host, port }, () => {
          if (scheme === 'http') return finish('tcp');
          socket.write(Buffer.from([5, 1, 0]));
        });
        if (scheme === 'socks5') {
          socket.on('readable', () => {
            const reply = socket.read(2);
            if (!reply) return;
            if (reply[0] !== 5) return finish(null, '端点未返回 SOCKS5 握手响应');
            if (reply[1] !== 0) return finish(null, '代理不支持 SOCKS5 免认证连接');
            finish('socks5');
          });
        }
      }
      socket.once('error', () =>
        finish(null, scheme === 'https' ? '代理连接或 TLS 证书校验失败' : '无法连接代理，请检查主机和端口'),
      );
      socket.once('close', () => finish(null, '代理在握手完成前断开连接'));
    } catch {
      finish(null, '无法建立代理连接');
    }
  });
}

function browserUrl(value) {
  try {
    if (
      typeof value !== 'string' ||
      !/^https?:\/\/[^@/?#\\]+(?:[/?#]|$)/i.test(value) ||
      /[\x00-\x1f\x7f\\]/.test(value)
    )
      throw new Error();
    const url = new URL(value);
    if (url.username || url.password) throw new Error();
    return url.href;
  } catch {
    throw new Error('启动页必须是完整的 HTTP 或 HTTPS 网址，且不能含有登录凭据');
  }
}

export function buildArgs({ dir, urls, endpoint }) {
  if (
    typeof dir !== 'string' ||
    !isAbsolute(dir) ||
    resolve(dir) === parse(dir).root ||
    /[\x00-\x1f]/.test(dir)
  )
    throw new Error('请使用独立的绝对资料目录');
  if (!Array.isArray(urls)) throw new Error('请提供启动页列表');
  const args = [
    `--user-data-dir=${resolve(dir)}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window',
  ];
  // An invalid or missing proxy must never silently turn into system mode.
  if (endpoint !== null) args.push(`--proxy-server=${normalizeProxy(endpoint)}`);
  return [...args, ...(urls.length ? urls.map(browserUrl) : ['about:blank'])];
}

export function launch({ browser, dir, urls, endpoint }) {
  if (!executable(browser?.path)) throw new Error('未找到可执行的 Chrome、Chromium 或 Edge');
  const args = buildArgs({ dir, urls, endpoint });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return spawn(browser.path, args, { shell: false, stdio: 'ignore' });
}
