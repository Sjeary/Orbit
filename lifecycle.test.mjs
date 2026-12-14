import assert from 'node:assert/strict';
import childProcess, { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { windowAction } from './lifecycle.mjs';
import { launch, waitForBrowserStart } from './runtime.mjs';

function data(t) {
  const root = mkdtempSync(join(tmpdir(), 'orbit window-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'profiles', randomUUID());
  mkdirSync(dir, { recursive: true });
  return { root, dir, browser: { path: process.execPath, name: 'Test' } };
}

function fixtureProcess(dir) {
  // Real, harmless child. Await end-of-input instead of attaching to a user's browser.
  return spawn(process.execPath, ['-e', 'process.stdin.resume()', '--', '--user-data-dir=' + dir], {
    stdio: ['pipe', 'ignore', 'ignore'],
    shell: false,
  });
}

async function release(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const done = once(child, 'close');
  child.stdin.end();
  await done;
}

test('Processes that cannot start or immediately exit do not report a running browser', async (t) => {
  const { root } = data(t);
  const missing = spawn(join(root, 'no-such-program.exe'), [], { stdio: 'ignore' });
  await assert.rejects(waitForBrowserStart(missing), /启动浏览器/);
  for (const code of [0, 1]) {
    const child = spawn(process.execPath, ['-e', 'process.exit(' + code + ')'], { stdio: 'ignore' });
    await assert.rejects(waitForBrowserStart(child), /退出/);
    assert.equal(child.exitCode, code);
  }
});

test('A live startup survives observation without being declared a ready window', async (t) => {
  const { dir } = data(t);
  const child = fixtureProcess(dir);
  t.after(() => release(child));
  await waitForBrowserStart(child);
  assert.equal(child.exitCode, null);
  assert.equal(child.listenerCount('exit'), 0);
  assert.equal(child.listenerCount('error'), 0);
});

test('Restored PIDs, unrelated processes, malformed requests and other directories are refused', async (t) => {
  const req = data(t);
  const child = fixtureProcess(req.dir);
  t.after(() => release(child));
  for (const pid of [process.pid, child.pid, 0, -9, 0x100000001, '123', NaN, undefined]) {
    for (const action of ['close', 'focus']) {
      await assert.rejects(windowAction({ ...req, action, pid }), /手动/);
    }
  }
  await assert.rejects(windowAction({ ...req, pid: child.pid, action: 'quit' }), /仅支持/);
  assert.equal(child.exitCode, null);
});

test('Linked profile directories are not launched', { skip: process.platform === 'win32' }, (t) => {
  const { dir, root, browser } = data(t);
  const path = join(root, 'linked');
  symlinkSync(dir, path, 'dir');
  assert.throws(() => launch({ browser, dir: path, urls: [], endpoint: null }), /链接/);
});

test(
  'Tracked child rejects another directory, executable, replacement folder and expired PID',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root, dir } = data(t);
    const path = join(root, 'mock browser.mjs');
    writeFileSync(path, '#!/usr/bin/env node\nsetTimeout(()=>{},250);\n', { mode: 0o700 });
    const browser = { path, name: 'Mock' };
    const child = launch({ browser, dir, urls: [], endpoint: null });
    const done = once(child, 'close');
    const req = { browser, dir, action: 'close', pid: child.pid };
    await assert.rejects(windowAction({ ...req, dir: dir + '-other' }), /本次管理器/);
    await assert.rejects(windowAction({ ...req, browser: { path: process.execPath } }), /本次管理器/);
    renameSync(dir, dir + '-old');
    mkdirSync(dir);
    await assert.rejects(windowAction(req), /手动/);
    await done;
    await assert.rejects(windowAction(req), /本次管理器/);
  },
);

// Capture the OS command adapter only inside a separately imported lifecycle module.
// No wmctrl, AppleScript or PowerShell command ever reaches the local desktop here.
async function isolatedBridge(stub) {
  const original = childProcess.execFile;
  try {
    childProcess.execFile = (file, args, options, callback) => {
      try {
        callback(null, { stdout: stub(file, args, options), stderr: '' });
      } catch (error) {
        callback(error);
      }
    };
    syncBuiltinESMExports();
    return await import('./lifecycle.mjs?mock=' + randomUUID());
  } finally {
    childProcess.execFile = original;
    syncBuiltinESMExports();
  }
}

test(
  'Linux verifies real child exe, parent, argv and a single XID before requesting focus or close',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const { dir, browser } = data(t);
    const before = Object.fromEntries(
      ['WAYLAND_DISPLAY', 'XDG_SESSION_TYPE', 'DISPLAY'].map((k) => [k, process.env[k]]),
    );
    t.after(() => {
      for (const [key, val] of Object.entries(before)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    });
    delete process.env.WAYLAND_DISPLAY;
    process.env.XDG_SESSION_TYPE = 'x11';
    process.env.DISPLAY = ':45';
    const child = fixtureProcess(dir);
    t.after(() => release(child));
    await once(child, 'spawn');
    const pid = child.pid;
    const applied = [];
    let windows = '0x00123456  0 ' + pid + ' localhost Test\n';
    let props = '_NET_WM_PID(CARDINAL) = ' + pid + '\nWM_CLASS(STRING) = "chromium", "Chromium"\n';
    const bridge = await isolatedBridge((file, args, options) => {
      assert.equal(options.shell, false);
      if (file === '/usr/bin/xprop') {
        assert.deepEqual(args, ['-id', '0x00123456', '_NET_WM_PID', 'WM_CLASS']);
        return props;
      }
      assert.equal(file, '/usr/bin/wmctrl');
      if (args[0] === '-lp') return windows;
      applied.push(args);
      return '';
    });
    bridge.trackLaunch(child, { browser, dir, started: Date.now() });
    const req = { browser, dir, pid, action: 'close' };
    assert.match(await bridge.windowAction({ ...req, action: 'focus' }), /请求/);
    assert.match(await bridge.windowAction(req), /关闭请求/);
    assert.deepEqual(applied, [
      ['-i', '-a', '0x00123456'],
      ['-i', '-c', '0x00123456'],
    ]);
    props = props.replace(String(pid), String(pid + 100));
    await assert.rejects(bridge.windowAction(req), /核实/);
    windows += '0x00123457  0 ' + pid + ' localhost Another window\n';
    await assert.rejects(bridge.windowAction(req), /唯一/);
    process.env.WAYLAND_DISPLAY = 'wayland-0';
    await assert.rejects(bridge.windowAction(req), /手动/);
    await release(child);
    await assert.rejects(bridge.windowAction(req), /本次管理器/);
    assert.equal(applied.length, 2);
  },
);
