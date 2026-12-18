import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawn } from 'node:child_process';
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

test('Linked profile directories are not launched', (t) => {
  const { dir, root, browser } = data(t);
  const path = join(root, 'linked');
  symlinkSync(dir, path, process.platform === 'win32' ? 'junction' : 'dir');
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

// Check the actual scripts with native compilers, without running desktop actions.
if (process.platform === 'darwin' || process.platform === 'win32') {
  test('Native window bridge compiles and maps permission, ambiguity and success results', async (t) => {
    const { root, dir, browser } = data(t);
    const child = fixtureProcess(dir);
    t.after(() => release(child));
    await once(child, 'spawn');
    const pid = child.pid;
    const requests = [];
    let answer = 'focus';
    const bridge = await isolatedBridge((file, args, options) => {
      assert.equal(options.shell, false);
      if (file === '/bin/ps') {
        assert.equal(args[2], String(pid));
        return process.pid + ' node --user-data-dir=' + dir + ' --no-first-run --new-window';
      }
      if (process.platform === 'darwin') {
        assert.equal(file, '/usr/bin/osascript');
        assert.equal(args[2], String(pid));
        requests.push([args[1], args.at(-1)]);
      } else {
        assert.match(file, /powershell\.exe$/i);
        assert.equal(options.env.ORBIT_WINDOW_ID, String(pid));
        assert.equal(options.env.ORBIT_WINDOW_PARENT, String(process.pid));
        assert.equal(options.env.ORBIT_WINDOW_DIR, dir);
        requests.push([args.at(-1), options.env.ORBIT_WINDOW_ACTION]);
      }
      return answer;
    });
    bridge.trackLaunch(child, { browser, dir, started: Date.now() });
    const req = { browser, dir, action: 'close', pid };
    assert.match(await bridge.windowAction({ ...req, action: 'focus' }), /请求/);
    answer = 'multiple';
    await assert.rejects(bridge.windowAction(req), /唯一/);
    answer = process.platform === 'win32' ? 'modal:173' : 'modal';
    await assert.rejects(bridge.windowAction(req), /弹窗/);
    if (process.platform === 'win32') {
      answer = 'dismiss';
      const popup = { ...req, action: 'dismiss' };
      assert.match(await bridge.windowAction(popup), /关闭弹窗/);
      await assert.rejects(bridge.windowAction(popup), /手动/);
    }
    answer = 'denied';
    await assert.rejects(bridge.windowAction(req), /系统未接受/);
    answer = 'close';
    assert.match(await bridge.windowAction(req), /关闭请求/);
    assert.deepEqual(requests.map((row) => row[1]), [
      'focus', 'close', 'close', ...(process.platform === 'win32' ? ['dismiss'] : []), 'close', 'close',
    ]);
    const code = requests[0][0];
    assert.ok(requests.every(([script]) => script === code));
    assert.ok(!code.includes(dir));
    if (process.platform === 'darwin') {
      execFileSync('/usr/bin/osacompile', ['-o', join(root, 'check.scpt'), '-e', code], { timeout: 20000 });
    } else {
      const file = join(root, 'check.ps1');
      writeFileSync(file, code);
      const ps = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const check = [
        "$ErrorActionPreference = 'Stop'",
        '$null = [scriptblock]::Create([IO.File]::ReadAllText($env:ORBIT_TEST_SCRIPT))',
        'Add-Type -TypeDefinition ([IO.File]::ReadAllText($env:ORBIT_TEST_CS))',
      ].join('\n');
      const cs = join(root, 'check.cs');
      const source = code.match(/Add-Type -TypeDefinition @'\r?\n([\s\S]+?)\r?\n'@/);
      assert.ok(source);
      writeFileSync(cs, source[1]);
      execFileSync(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', check], {
        env: { ...process.env, ORBIT_TEST_SCRIPT: file, ORBIT_TEST_CS: cs },
        timeout: 20000,
      });
    }
    assert.equal(child.exitCode, null);
  });
}
