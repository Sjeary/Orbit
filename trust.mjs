import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { statSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const script = String.raw`
$ErrorActionPreference = 'Stop'
$env:PSModulePath = $PSHOME + '\Modules'
$path = $env:ORBIT_CHECK_BINARY
$signature = Get-AuthenticodeSignature -LiteralPath $path
if ($signature.Status -ne 'Valid') { throw 'Invalid signature' }
$publisher = $signature.SignerCertificate.GetNameInfo('SimpleName', $false)
$file = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($path)
@{ publisher=$publisher; original=$file.OriginalFilename; product=$file.ProductName; version=$file.ProductVersion } | ConvertTo-Json -Compress
`;

export function identifyPublisher(info, expected) {
  const chrome = info?.publisher === 'Google LLC' && info.product === 'Google Chrome' && info.original?.toLowerCase() === 'chrome.exe';
  const edge = info?.publisher === 'Microsoft Corporation' && info.product === 'Microsoft Edge' && info.original?.toLowerCase() === 'msedge.exe';
  const name = chrome ? 'Chrome' : edge ? 'Edge' : null;
  if (!name || (expected !== '指定浏览器' && expected !== name) || !/^\d+(?:\.\d+){3}$/.test(info.version))
    throw Error('浏览器产品或发布者不匹配，请使用官方 Chrome 或 Edge');
  return { name, publisher: info.publisher, version: info.version };
}

function identity(file) {
  const stat = statSync(file, { bigint: true });
  if (!stat.isFile()) throw Error();
  return [realpathSync.native(file), stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('\0');
}

// Verify once per launch batch. Check the file identity again after any asynchronous network preflight.
export async function verifyBrowser(browser) {
  if (process.platform !== 'win32') return null;
  const root = process.env.SystemRoot;
  let info, before, pinned = false;
  try {
    if (!root || !/^[a-z]:\\[^:*?"<>|\x00-\x1f]+$/i.test(root) || resolve(root) !== root) throw Error();
    before = identity(browser.path);
    const pin = process.env.ORBIT_CHROMIUM_SHA256;
    if (pin && ['Chromium', '指定浏览器'].includes(browser.name)) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(browser.path)) hash.update(chunk);
      if (!/^[a-f0-9]{64}$/i.test(pin) || hash.digest('hex') !== pin.toLowerCase()) throw Error();
      pinned = true;
    } else {
      const ps = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const { stdout } = await exec(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, ORBIT_CHECK_BINARY: browser.path },
        windowsHide: true, shell: false, timeout: 12000, maxBuffer: 16384,
      });
      info = JSON.parse(stdout);
    }
  } catch {
    throw Error('无法确认浏览器数字签名或指定的 Chromium 校验值，已阻止启动。请检查浏览器来源和系统证书后重试');
  }
  const result = pinned
    ? { name: 'Chromium', pinned: true }
    : identifyPublisher(info, browser.name);
  const recheck = () => {
    try {
      if (identity(browser.path) === before) return;
    } catch { /* It may have been replaced during an update. */ }
    throw Error('浏览器文件已变化，请等待更新完成后重试');
  };
  recheck();
  return { ...result, recheck };
}
