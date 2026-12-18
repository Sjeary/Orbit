// Only processes launched by this instance are eligible for window actions.
// Restored PIDs are useful for showing status but never constitute ownership.
import { ChildProcess, execFile } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const managed = new Map();
const exec = promisify(execFile);
const ownedDir = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const isPid = (n) => Number.isSafeInteger(n) && n > 1 && n <= 0x7fffffff && n !== process.pid;
const live = (child) => child.exitCode === null && child.signalCode === null;

function identity(path, directory) {
  const info = directory ? lstatSync(path, { bigint: true }) : statSync(path, { bigint: true });
  if (directory ? !info.isDirectory() || info.isSymbolicLink() : !info.isFile()) throw new Error();
  return [realpathSync.native(path), info.dev, info.ino, info.birthtimeNs].join('\0');
}

function ownedArguments(args, dir) {
  const flags = args.filter((x) => /^--user-data-dir(?:=|$)/i.test(x));
  return flags.length === 1 && flags[0] === '--user-data-dir=' + dir;
}

export function trackLaunch(child, { browser, dir, started }) {
  if (
    !(child instanceof ChildProcess) ||
    !isPid(child.pid) ||
    !live(child) ||
    !ownedDir.test(basename(dir)) ||
    basename(dirname(dir)) !== 'profiles' ||
    child.spawnfile !== browser.path ||
    !ownedArguments(child.spawnargs, dir)
  )
    return;
  // Directory/file replacement, process handoff, or inability to identify an
  // installation disables window controls. It must not undo a successful spawn.
  try {
    const pid = child.pid;
    const record = {
      pid,
      child,
      dir,
      started,
      file: browser.path,
      realFile: realpathSync.native(browser.path),
      profile: identity(dir, true),
      binary: identity(browser.path, false),
    };
    managed.set(pid, record);
    const release = () => {
      if (managed.get(pid) === record) managed.delete(pid);
    };
    child.once('exit', release);
    child.once('error', release);
  } catch {
    /* No reliable file identity. Leave this process unmanaged. */
  }
}

function matches(record) {
  return (
    managed.get(record.pid) === record &&
    live(record.child) &&
    record.child.pid === record.pid &&
    identity(record.dir, true) === record.profile &&
    identity(record.file, false) === record.binary
  );
}

async function command(path, args, extra = {}) {
  const { stdout } = await exec(path, args, {
    shell: false,
    windowsHide: true,
    timeout: extra.ORBIT_WINDOW_ACTION ? 20000 : 8000,
    maxBuffer: 512 * 1024,
    encoding: 'utf8',
    env: { ...process.env, ...extra },
  });
  return stdout.trim();
}

// PowerShell is a fixed, local bridge to Win32. No executable scripting text is
// formed from names, paths, URLs or browser arguments.
const winBridge = String.raw`
$ErrorActionPreference = "Stop"
$env:PSModulePath = $PSHOME + '\Modules'
$targetId = [int]$env:ORBIT_WINDOW_ID
$proc = [System.Diagnostics.Process]::GetProcessById($targetId)
$null = $proc.Handle
if ($proc.HasExited -or $proc.MainModule.FileName -ine $env:ORBIT_WINDOW_BINARY) { return "unknown" }
$launched = ([DateTimeOffset]$proc.StartTime).ToUnixTimeMilliseconds()
if ([Math]::Abs($launched - [long]$env:ORBIT_WINDOW_STARTED) -gt 2000) { return "unknown" }
$info = Get-CimInstance -ClassName Win32_Process -Filter ("ProcessId=" + $targetId)
if ($info.ParentProcessId -ne [int]$env:ORBIT_WINDOW_PARENT -or !$info.CommandLine) { return "unknown" }
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class OrbitWindow {
  delegate bool Callback(IntPtr h, IntPtr state);
  [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern IntPtr CommandLineToArgvW(string cmd, out int n);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr mem);
  [DllImport("user32.dll")] static extern bool EnumWindows(Callback visit, IntPtr state);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint command);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int mode);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left,Top,Right,Bottom; }
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint param, out Rect rect, uint flags);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr w, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect rect);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  static string Arrange(IntPtr w, System.Diagnostics.Process proc) {
    Rect area;
    if (!SystemParametersInfo(48, 0, out area, 0)) return "denied";
    int count = int.Parse(Environment.GetEnvironmentVariable("ORBIT_TILE_COUNT"));
    int index = int.Parse(Environment.GetEnvironmentVariable("ORBIT_TILE_INDEX"));
    string style = Environment.GetEnvironmentVariable("ORBIT_TILE_LAYOUT");
    int cols = style == "columns" ? count : style == "rows" ? 1 : (int)Math.Ceiling(Math.Sqrt(count));
    int rows = (count + cols - 1) / cols;
    int width = (area.Right-area.Left)/cols, height = (area.Bottom-area.Top)/rows;
    if (width < 360 || height < 240) return "small";
    int x = area.Left + (index % cols)*width, y = area.Top + (index / cols)*height;
    if (IsIconic(w) || IsZoomed(w)) {
      ShowWindowAsync(w, 9);
      for (int i = 0; i < 30 && (IsIconic(w) || IsZoomed(w)); i++) System.Threading.Thread.Sleep(25);
    }
    if (proc.HasExited || !Owned(w,proc.Id) || !IsWindowEnabled(w)) return "unknown";
    if (!SetWindowPos(w, IntPtr.Zero,x,y,width,height,0x4014)) return "denied";
    for (int i = 0; i < 35; i++) {
      Rect r;
      if (proc.HasExited || !Owned(w,proc.Id)) return "unknown";
      if (GetWindowRect(w,out r) && Math.Abs(r.Left-x)<4 && Math.Abs(r.Top-y)<4 &&
          Math.Abs(r.Right-x-width)<4 && Math.Abs(r.Bottom-y-height)<4) return "arrange";
      System.Threading.Thread.Sleep(30);
    }
    return "denied";
  }
  static bool Owned(IntPtr h, int pid) {
    uint owner;
    if (!IsWindowVisible(h) || GetWindowThreadProcessId(h, out owner) == 0 || owner != pid) return false;
    // Owned popups (tooltips, menus) are not independent workspace windows.
    if (GetWindow(h, 4) != IntPtr.Zero) return false; // GW_OWNER
    var cls = new StringBuilder(128);
    return GetClassName(h, cls, 128) > 0 && cls.ToString() == "Chrome_WidgetWin_1";
  }
  static bool Matches(string cmd, string dir) {
    int n;
    IntPtr argv = CommandLineToArgvW(cmd, out n);
    if (argv == IntPtr.Zero) return false;
    try {
      int found = 0;
      for (int i = 1; i < n; i++) {
        string flag = Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv, i * IntPtr.Size));
        if (!flag.StartsWith("--user-data-dir", StringComparison.OrdinalIgnoreCase)) continue;
        if (flag != "--user-data-dir=" + dir) return false;
        found++;
      }
      return found == 1;
    } finally { LocalFree(argv); }
  }
  public static string Request(System.Diagnostics.Process proc, string cmd, string dir, string action) {
    if (proc.HasExited || !Matches(cmd,dir)) return "unknown";
    var windows = new List<IntPtr>();
    bool ok = EnumWindows(delegate(IntPtr h, IntPtr state) {
      if (Owned(h,proc.Id)) windows.Add(h);
      return true;
    }, IntPtr.Zero);
    if (!ok || windows.Count == 0) return "unknown";
    if (windows.Count != 1) return "multiple";
    IntPtr w = windows[0];
    if (proc.HasExited || !Owned(w,proc.Id)) return "unknown";
    if (!IsWindowEnabled(w)) {
      IntPtr popup = GetWindow(w, 6); // GW_ENABLEDPOPUP
      uint owner;
      if (popup == IntPtr.Zero || popup == w || !IsWindowVisible(popup) || !IsWindowEnabled(popup)
          || GetWindow(popup, 4) != w || GetWindowThreadProcessId(popup, out owner) == 0
          || owner != proc.Id || proc.HasExited) return "unknown";
      if (action != "dismiss") return "modal:" + popup.ToInt64();
      if (popup.ToInt64().ToString() != Environment.GetEnvironmentVariable("ORBIT_EXPECTED_POPUP")) return "unknown";
      return PostMessage(popup,0x0010,IntPtr.Zero,IntPtr.Zero) ? "dismiss" : "denied";
    }
    if (action == "dismiss") return "unknown";
    if (action == "arrange") return Arrange(w,proc);
    if (action == "close") return PostMessage(w,0x0010,IntPtr.Zero,IntPtr.Zero) ? "close" : "denied";
    if (action != "focus") return "unknown";
    if (IsIconic(w)) ShowWindowAsync(w,9);
    return !proc.HasExited && Owned(w,proc.Id) && SetForegroundWindow(w) ? "focus" : "denied";
  }
}
'@
[OrbitWindow]::Request($proc, $info.CommandLine, $env:ORBIT_WINDOW_DIR, $env:ORBIT_WINDOW_ACTION)
`;

async function windows(record, action, request) {
  const root = process.env.SystemRoot;
  if (!root || !/^[A-Z]:\\[^:*?"<>|\x00-\x1f]+$/i.test(root) || resolve(root) !== root) return 'unknown';
  const path = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const expected = record.popup;
  delete record.popup;
  if (action === 'dismiss' && (!expected || Date.now() > expected.expires)) return 'unknown';
  const result = await command(path, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', winBridge], {
    ORBIT_EXPECTED_POPUP: expected?.handle || '',
    ORBIT_WINDOW_ID: String(record.pid),
    ORBIT_WINDOW_PARENT: String(process.pid),
    ORBIT_WINDOW_BINARY: record.realFile,
    ORBIT_WINDOW_STARTED: String(record.started),
    ORBIT_WINDOW_DIR: record.dir,
    ORBIT_WINDOW_ACTION: action,
    ORBIT_TILE_COUNT: String(request.count),
    ORBIT_TILE_INDEX: String(request.index),
    ORBIT_TILE_LAYOUT: String(request.layout),
  });
  if (/^modal:\d+$/.test(result)) {
    record.popup = { handle: result.slice(6), expires: Date.now() + 60000 };
    return 'modal';
  }
  return result;
}

// Focus uses the specific NSRunningApplication instance. Closing requires an
// already trusted accessibility client and a single standard window. Never
// send quit to a bundle identifier or keystrokes to the frontmost application.
const macBridge = `
use framework "AppKit"
use framework "ApplicationServices"
use scripting additions
on run argv
  set targetPid to (item 1 of argv) as integer
  set targetApp to current application's NSRunningApplication's runningApplicationWithProcessIdentifier:targetPid
  if targetApp is missing value then return "unknown"
  set targetFile to (targetApp's executableURL()'s URLByResolvingSymlinksInPath()'s |path|()) as text
  if targetFile is not (item 2 of argv) then return "unknown"
  set observed to (targetApp's launchDate()'s timeIntervalSince1970()) as real
  set launched to (item 3 of argv) as real
  if observed < (launched - 2) or observed > (launched + 2) then return "unknown"
  if (item 4 of argv) is "focus" then
    if ((targetApp's activateWithOptions:0) as boolean) then return "focus"
    return "denied"
  end if
  if (item 4 of argv) is not "close" then return "unknown"
  if not ((current application's AXIsProcessTrusted()) as boolean) then return "manual"
  tell application "System Events"
    set appList to every application process whose unix id is targetPid
    if (count of appList) is not 1 then return "unknown"
    set matched to item 1 of appList
    if (unix id of matched) is not targetPid then return "unknown"
    if (count of windows of matched) is not 1 then return "multiple"
    set targetWindow to window 1 of matched
    if subrole of targetWindow is not "AXStandardWindow" then return "unknown"
    set controls to every button of targetWindow whose subrole is "AXCloseButton"
    if (count of controls) is not 1 then return "unknown"
  end tell
  set currentApp to current application's NSRunningApplication's runningApplicationWithProcessIdentifier:targetPid
  if not ((targetApp's isEqual:currentApp) as boolean) then return "unknown"
  tell application "System Events"
    if (unix id of matched) is not targetPid or (count of windows of matched) is not 1 then return "unknown"
    click (item 1 of controls)
  end tell
  return "close"
end run`;

async function mac(record, action) {
  const raw = await command('/bin/ps', ['-ww', '-p', String(record.pid), '-o', 'ppid=', '-o', 'command=']);
  const parent = raw.match(/^(\d+)\s/);
  const marker = ' --user-data-dir=' + record.dir + ' --no-first-run ';
  if (!parent || parent[1] !== String(process.pid) || !raw.includes(marker) || !matches(record))
    return 'unknown';
  return command('/usr/bin/osascript', [
    '-e',
    macBridge,
    String(record.pid),
    record.realFile,
    String(Math.round(record.started / 1000)),
    action,
  ]);
}

function linuxOwner(record) {
  if (!matches(record)) return false;
  const proc = '/proc/' + record.pid;
  const fields = readFileSync(proc + '/stat', 'utf8')
    .split(') ')
    .at(-1)
    .split(' ');
  if (Number(fields[1]) !== process.pid) return false;
  const flags = readFileSync(proc + '/cmdline', 'utf8').split('\0');
  if (!ownedArguments(flags, record.dir)) return false;
  const binary = realpathSync.native(proc + '/exe');
  if (binary === record.realFile) return true;
  const wrappers = {
    '/usr/bin/google-chrome': '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome-stable': '/opt/google/chrome/chrome',
    '/usr/bin/microsoft-edge': '/opt/microsoft/msedge/msedge',
    '/usr/bin/microsoft-edge-stable': '/opt/microsoft/msedge/msedge',
    '/usr/bin/chromium': '/usr/lib/chromium/chromium',
  };
  return wrappers[record.file] && binary === realpathSync.native(wrappers[record.file]);
}

async function x11(record, action) {
  if (
    process.env.WAYLAND_DISPLAY ||
    process.env.XDG_SESSION_TYPE === 'wayland' ||
    !/^:\d+(?:\.\d+)?$/.test(process.env.DISPLAY || '')
  )
    return 'manual';
  if (!linuxOwner(record)) return 'unknown';
  const wm = '/usr/bin/wmctrl';
  const lines = (await command(wm, ['-lp'])).split('\n');
  const ids = lines
    .map((line) => /^(0x[0-9a-f]{1,8})\s+-?\d+\s+(\d+)\s+/i.exec(line))
    .filter((hit) => hit && Number(hit[2]) === record.pid)
    .map((hit) => hit[1]);
  if (!ids.length) return 'unknown';
  if (ids.length !== 1) return 'multiple';
  // Re-read the selected XID independently so window titles cannot decide ownership.
  const props = await command('/usr/bin/xprop', ['-id', ids[0], '_NET_WM_PID', 'WM_CLASS']);
  if (
    !props.split('\n').includes('_NET_WM_PID(CARDINAL) = ' + record.pid) ||
    !/^WM_CLASS\(STRING\) = [^\n]*"(Chromium|Google-chrome|Microsoft-edge)"$/im.test(props) ||
    !linuxOwner(record)
  )
    return 'unknown';
  await command(wm, ['-i', action === 'focus' ? '-a' : '-c', ids[0]]);
  return action;
}

export async function windowAction(request) {
  const { action, pid, dir, browser } = request ?? {};
  if (action === 'arrange') {
    if (process.platform !== 'win32' || !['grid', 'rows', 'columns'].includes(request.layout) ||
        !Number.isInteger(request.count) || !Number.isInteger(request.index) || request.count < 1 ||
        request.count > 10 || request.index < 0 || request.index >= request.count) throw Error('窗口布局参数无效');
  } else if (action !== 'focus' && action !== 'close' && !(action === 'dismiss' && process.platform === 'win32'))
    throw new Error('仅支持聚焦或请求关闭窗口及其弹窗');
  const manual = action === 'arrange' ? '请手动排列目标窗口' : action === 'focus' ? '请手动切换到目标窗口' : '请在浏览器中手动关闭目标窗口';
  const record = managed.get(pid);
  if (
    !isPid(pid) ||
    !record ||
    typeof dir !== 'string' ||
    !isAbsolute(dir) ||
    dir !== record.dir ||
    browser?.path !== record.file
  ) {
    throw new Error('无法核实该窗口由本次管理器启动，' + manual);
  }
  let result = 'unknown';
  try {
    if (matches(record)) {
      if (process.platform === 'win32') result = await windows(record, action, request);
      else if (process.platform === 'darwin') result = await mac(record, action);
      else if (process.platform === 'linux') result = await x11(record, action);
    }
  } catch (e) {
    if (e.killed || e.code === 'ETIMEDOUT') throw new Error('系统窗口操作超时，请检查窗口状态后重试');
    throw new Error('系统窗口工具不可用或权限不足，' + manual);
  }
  if (result === 'small') throw Error('屏幕空间不足，请减少窗口数或改为网格');
  if (action === 'arrange' && result === action) return '已核对窗口位置和尺寸';
  if (action === 'dismiss' && result === action) return '已请求关闭弹窗，请确认后重试原操作';
  if (result === action)
    return action === 'focus'
      ? '已请求将该环境切换到前台'
      : '已向该窗口发送关闭请求，请在浏览器中处理保存提示并等待退出';
  if (result === 'modal') {
    const error = new Error('请先在浏览器中处理弹窗，再重试窗口操作');
    error.canDismiss = process.platform === 'win32' && !!record.popup;
    throw error;
  }
  if (result === 'multiple') throw new Error('无法唯一确定环境窗口，' + manual);
  if (result === 'manual') throw new Error('当前桌面不支持此窗口操作，' + manual);
  if (result === 'denied') throw new Error('系统未接受窗口请求，' + manual);
  throw new Error('无法核实窗口归属，' + manual);
}
