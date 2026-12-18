import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, lstatSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { normalizeProxy, checkProxy, findBrowser, launch, waitForBrowserStart } from './runtime.mjs';
import { windowAction } from './lifecycle.mjs';
import { verifyBrowser } from './trust.mjs';
import { discoverLocal } from './discovery.mjs';
import { planRecovery, loadHistory, historyView, rememberChanges } from './recovery.mjs';
import { verifyProxy } from './verify.mjs';
import {
  browsers,
  exportConfig,
  fail,
  field,
  planImport,
  planRoutes,
  localDay,
  routeFields,
  requireRoute,
  normalizeTags,
  readSettings,
  settings,
  MAX_CONFIG,
} from './config.mjs';

export const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== 'ESRCH';
  }
}
function privateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const attr = lstatSync(dir);
  if (attr.isSymbolicLink() || !attr.isDirectory()) fail('资料目录不能是链接');
}
function atomicWrite(file, text) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, text, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}
// Caller holds the management port. Refuse to roll a valid or newer config back silently.
function repairSettings(root, file, current, confirmed) {
  const backup = file + '.prev';
  if (current !== null) {
    let raw;
    try { raw = JSON.parse(current); } catch { /* truncated JSON */ }
    if (raw?.v !== undefined && raw.v !== 1) fail('请使用匹配的 Orbit 版本打开此配置');
    if (raw) {
      let valid = false;
      try { readSettings(raw, root); valid = true; } catch { /* invalid schema */ }
      if (valid) fail('主配置正常，已拒绝覆盖');
    }
  }
  const stat = lstatSync(backup);
  if (!stat.isFile() || stat.size > MAX_CONFIG) fail('上一版配置不可用');
  const text = readFileSync(backup, 'utf8');
  const prior = readSettings(JSON.parse(text), root);
  if (prior.profiles.some((p) => p.pid && alive(p.pid))) fail('请先关闭之前打开的工作环境');
  if (!confirmed) throw Object.assign(Error('主配置异常，可在关闭工作环境后恢复上一版配置'), { code: 'ORBIT_REPAIR' });
  if (current !== null) writeFileSync(file + '.damaged-' + randomUUID(), readFileSync(file),
    { flag: 'wx', mode: 0o600, flush: true });
  atomicWrite(file, text);
  return text;
}
export function openStore(base, adapter = {}) {
  const root = resolve(base),
    file = join(root, 'orbit.json');
  privateDir(root);
  const today = adapter.localDay || localDay;
  const test = adapter.check || checkProxy;
  const verify = adapter.verify || verifyProxy;
  const spawn = adapter.launch || launch;
  const inspect = adapter.verifyBrowser || (adapter.launch ? async () => null : verifyBrowser);
  const operate = adapter.windowAction || windowAction;
  const detect = adapter.findBrowser || findBrowser;
  const running = adapter.alive || alive;
  if (existsSync(file) && !lstatSync(file).isFile()) fail('配置文件不能是链接或目录');
  let previous = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (adapter.restorePrevious) previous = repairSettings(root, file, previous, true);
  let raw, data;
  try {
    if (previous === null && existsSync(file + '.prev')) fail('主配置已缺失，请检查 orbit.json.prev 后再恢复');
    raw = previous === null ? { v: 1, rev: 0, profiles: [], routes: [] } : JSON.parse(previous);
    data = readSettings(raw, root);
  } catch (error) {
    if (adapter.offerRepair && existsSync(file + '.prev')) repairSettings(root, file, previous, false);
    throw error;
  }
  let upgradePending = previous !== null && raw.savedBy !== version;
  data.history = loadHistory(raw, data.profiles, root);
  const browserFor = (choice) => adapter.browser || detect(choice);
  let browser = browserFor(data.browserChoice);
  const isRunning = (p) => Boolean(p.pid && running(p.pid));
  const routeFor = (id) => data.routes.find((r) => r.id === id) || fail('线路不存在，请先重新绑定');
  const idOnly = (args) => {
    if (!Array.isArray(args.ids) || !args.ids.length || new Set(args.ids).size !== args.ids.length)
      fail('请选择有效的工作环境');
    const ids = new Set(args.ids);
    const list = data.profiles.filter((p) => ids.has(p.id));
    if (list.length !== ids.size) fail('工作环境不存在，请刷新');
    return list;
  };
  function view() {
    return structuredClone({
      rev: data.rev,
      version,
      today: today(),
      browser: browser?.name || '',
      chromiumPin: !!process.env.ORBIT_CHROMIUM_SHA256,
      platform: process.platform + ' / ' + process.arch,
      browserChoice: data.browserChoice,
      requireExit: data.requireExit,
      events: data.events,
      recovery: historyView(data.history),
      templates: data.templates,
      routes: data.routes,
      profiles: data.profiles.map(({ pid, ...p }) => ({ ...p, running: isRunning({ pid }) })),
    });
  }
  function commit(next, event) {
    next.rev++;
    next.savedBy = version;
    if (event) next.events = [{ at: Date.now(), text: event }, ...next.events].slice(0, 50);
    const text = JSON.stringify(next);
    if (Buffer.byteLength(text) > MAX_CONFIG) fail('本机配置超过 16 MiB，尚未保存');
    if (upgradePending) {
      const snapshot = file + '.before-' + version;
      if (!existsSync(snapshot)) atomicWrite(snapshot, previous);
      else if (!lstatSync(snapshot).isFile()) fail('升级快照不是普通文件，请检查资料目录');
      upgradePending = false;
    }
    if (previous !== null) atomicWrite(file + '.prev', previous);
    atomicWrite(file, text);
    previous = text;
    data = next;
  }
  function sameVersion(rev) {
    if (rev !== data.rev) fail('另一窗口刚更新了配置，请刷新后重试');
  }
  async function launchOne(p, trust) {
    if (isRunning(p)) fail('请先关闭该环境，避免重复启动');
    if (p.archived) fail('归档环境请先恢复');
    if (p.browserFamily && p.browserFamily !== trust?.name)
      fail('此环境之前使用 ' + p.browserFamily + '，请在设置中切回原浏览器，或复制配置创建新环境');
    const route = p.route ? routeFor(p.route) : null;
    if (route) requireRoute(route, today());
    const endpoint = route?.endpoint ?? null;
    if (data.requireExit) {
      if (!endpoint) fail('启动保护已开启，请先绑定代理线路');
      await verify(endpoint);
    } else if (endpoint) await test(endpoint);
    const dir = join(root, 'profiles', p.id);
    privateDir(dir);
    if (route) requireRoute(route, today());
    trust?.recheck();
    const child = spawn({ browser, dir, urls: p.urls, endpoint });
    try {
      await waitForBrowserStart(child);
    } catch (error) {
      fail(error.message.includes('浏览器') ? error.message : '无法启动浏览器，请检查浏览器路径和权限');
    }
    child.unref();
    if (trust) p.browserFamily = trust.name;
    p.pid = child.pid;
    p.last = Date.now();
  }
  // The mutation queue owns the entire batch. Each wave has a separate durable checkpoint.
  async function startBatch(args, single) {
    idOnly(args);
    if (single && args.ids.length !== 1) fail('请使用批量启动');
    if (args.ids.length > 10) fail('一次最多启动 10 个环境');
    if (!browser) fail('未检测到浏览器，请设置 ORBIT_BROWSER');
    if (Buffer.byteLength(JSON.stringify(data)) > MAX_CONFIG - 4096)
      fail('配置接近容量上限，请先精简配置再启动');
    const trust = await inspect(browser);
    privateDir(join(root, 'profiles'));
    const results = [];
    for (let i = 0; i < args.ids.length; i += 3) {
      const next = structuredClone(data);
      const wave = args.ids.slice(i, i + 3).map((id) => next.profiles.find((p) => p.id === id));
      const replies = await Promise.all(
        wave.map(async (p) => {
          try {
            await launchOne(p, trust);
            return { id: p.id, ok: true, message: '已请求启动' };
          } catch (e) {
            if (single) throw e;
            return { id: p.id, ok: false, message: e.code ? '请检查浏览器和目录权限' : e.message };
          }
        }),
      );
      results.push(...replies);
      const successful = replies.filter((r) => r.ok);
      if (!successful.length) continue;
      try {
        commit(next, '已启动 ' + successful.length + ' 个工作环境');
      } catch {
        // A child is an external side effect. Keep its guard even when persistence fails.
        for (const item of successful) {
          const p = wave.find((p) => p.id === item.id);
          Object.assign(
            data.profiles.find((old) => old.id === p.id),
            { pid: p.pid, last: p.last, browserFamily: p.browserFamily },
          );
        }
        fail('浏览器已启动，但进程状态保存失败。后续启动已停止，请检查磁盘并手动确认已开窗口');
      }
    }
    return { ...view(), results, message: '已发出 ' + results.filter((r) => r.ok).length + ' 个启动请求' };
  }
  let activeChecks = 0;
  async function execute({ op, rev, ...args }) {
    if (op === 'state') return view();
    sameVersion(rev);
    if (op === 'start' || op === 'startMany') return startBatch(args, op === 'start');
    if (op === 'browserTrust') {
      if (!browser) fail('未检测到浏览器');
      const trust = await inspect(browser);
      if (!trust) fail('当前系统未启用浏览器签名检查');
      const { name, publisher, version, pinned } = trust;
      return { rev, name, publisher, version, pinned };
    }
    if (op === 'discoverLocal') {
      const endpoints = await (adapter.discoverLocal || discoverLocal)();
      return { rev, endpoints };
    }
    if (op === 'exportConfig') return { backup: exportConfig(data) };
    if (op === 'check' || op === 'verify') {
      if (activeChecks >= 8) fail('正在检查的线路较多，请稍后再试');
      const route = routeFor(args.id);
      requireRoute(route, today());
      ++activeChecks;
      try {
        const probe = await (op === 'check' ? test : verify)(route.endpoint);
        if (rev !== data.rev) fail('检查期间配置已变动，请重试');
        return { rev, probe };
      } finally {
        --activeChecks;
      }
    }
    if (['focus', 'close', 'dismiss', 'arrange'].includes(op)) {
      const list = idOnly(args);
      if (!browser) fail('未找到对应的浏览器，请手动操作');
      if (op === 'arrange') {
        if (list.length > 10 || !['grid', 'columns', 'rows'].includes(args.layout) || !list.every(isRunning))
          fail('请选择 1–10 个运行中的环境和有效的排列方式');
      } else if ((op !== 'close' && list.length !== 1) || list.length > 30)
        fail('请每次聚焦一个环境，或选择最多 30 个环境关闭');
      const results = [];
      for (const p of list) {
        try {
          if (!isRunning(p)) fail('该环境已停止');
          const message = await operate({
            action: op,
            ...(op === 'arrange' ? { layout: args.layout, index: results.length, count: list.length } : {}),
            pid: p.pid,
            dir: join(root, 'profiles', p.id),
            browser,
          });
          results.push({ id: p.id, ok: true, message });
        } catch (error) {
          results.push({ id: p.id, ok: false, message: error.message, ...(error.canDismiss ? { canDismiss: true } : {}) });
        }
      }
      const failed = results.filter((r) => !r.ok);
      const message =
        results.length === 1
          ? results[0].message
          : '已发送 ' +
            (results.length - failed.length) +
            ' 个请求，' +
            failed.length +
            ' 个未执行' +
            (failed.length ? '。' + failed[0].message : '');
      return { ...view(), results, message };
    }
    const next = structuredClone(data);
    let message = '',
      nextBrowser = browser;
    if (op === 'previewRecovery' || op === 'recover') {
      const direction = args.direction ?? data.history.preferred;
      const plan = planRecovery(next, isRunning, direction);
      if (op === 'previewRecovery') return plan;
      if (plan.system && args.confirmSystem !== true) fail('请确认恢复为跟随系统网络');
      rememberChanges(data, next, plan.changes.map((c) => c.id), direction);
      message = (direction === 'redo' ? '已重做 ' : '已撤销 ') + plan.changes.length + ' 个环境的修改';
    } else if (op === 'clearRecovery') {
      next.history = loadHistory({}, [], root);
      message = '已清除本机撤销记录';
    } else if (op === 'previewConfig' || op === 'importConfig') {
      const { added, summary } = planImport(data, args.backup, root);
      for (const k of ['routes', 'profiles', 'templates']) next[k] = next[k].concat(added[k]);
      if (Buffer.byteLength(JSON.stringify(next)) > MAX_CONFIG - 512)
        fail('合并后本机配置将超过 16 MiB，无法导入');
      if (op === 'previewConfig') return { summary };
      message =
        '已导入 ' +
        summary.profiles +
        ' 个环境、' +
        summary.templates +
        ' 个模板和 ' +
        summary.routes +
        ' 条新线路';
    } else if (op === 'networkGuard') {
      if (typeof args.enabled !== 'boolean') fail('请选择启动网络保护状态');
      next.requireExit = args.enabled;
      message = args.enabled ? '已开启启动前出口验证' : '已恢复基础网络检查';
    } else if (op === 'browser') {
      if (!browsers.includes(args.choice)) fail('未知的浏览器选项');
      if (data.profiles.some(isRunning)) fail('请关闭所有工作环境后再切换浏览器');
      nextBrowser = browserFor(args.choice);
      if (!nextBrowser && args.choice !== 'auto') fail('未检测到所选浏览器，请检查安装位置');
      next.browserChoice = args.choice;
      message = '已保存浏览器设置';
    } else if (op === 'saveTemplate') {
      const fields = settings(args, root);
      if (args.id) {
        const template = next.templates.find((t) => t.id === args.id) || fail('模板不存在');
        Object.assign(template, fields);
      } else next.templates.push({ id: randomUUID(), ...fields });
      message = '已保存启动模板';
    } else if (op === 'dropTemplate') {
      const i = next.templates.findIndex((t) => t.id === args.id);
      if (i < 0) fail('模板不存在');
      next.templates.splice(i, 1);
      message = '已删除模板，之前创建的环境不变';
    } else if (op === 'previewRoutes' || op === 'import') {
      const meta = routeFields(args);
      const plan = planRoutes(data.routes, args);
      if (op === 'previewRoutes') return plan;
      const bad = plan.items.find((item) => item.status === 'invalid');
      if (bad) fail('第 ' + bad.line + ' 行未通过，整批未保存。' + bad.reason);
      for (const { name, endpoint, status } of plan.items)
        if (status === 'new') next.routes.push({ id: randomUUID(), name, endpoint, ...meta });
      message = '已添加 ' + plan.added + ' 条线路，跳过 ' + plan.duplicates + ' 条重复地址';
      if (!plan.added) return { ...view(), message };
    } else if (op === 'routePolicy') {
      if (!Array.isArray(args.ids) || !args.ids.length || args.ids.length > 100 || new Set(args.ids).size !== args.ids.length)
        fail('每次请选择 1–100 条不同的线路');
      const patch = Object.fromEntries(['group', 'disabled', 'expires'].filter((k) => Object.hasOwn(args, k)).map((k) => [k, args[k]]));
      if (!Object.keys(patch).length) fail('请选择需要修改的项目');
      const selected = new Set(args.ids);
      if (data.profiles.some((p) => selected.has(p.route) && isRunning(p))) fail('请先关闭使用这些线路的环境');
      for (const id of selected) {
        const fields = routeFields({ ...routeFor(id), ...patch });
        Object.assign(next.routes.find((r) => r.id === id), fields);
      }
      message = '已更新 ' + selected.size + ' 条线路';
    } else if (op === 'editRoute') {
      const route = routeFor(args.id);
      if (data.profiles.some((p) => p.route === route.id && isRunning(p)))
        fail('请先关闭所有使用这条线路的环境');
      const endpoint = normalizeProxy(args.endpoint);
      if (data.routes.some((r) => r.id !== route.id && r.endpoint === endpoint))
        fail('该代理地址已存在，请直接使用已有线路');
      Object.assign(
        next.routes.find((r) => r.id === route.id),
        { endpoint, name: field(args.name, '线路名称', 64), ...routeFields({ ...route, ...args }) },
      );
      message = '已更新代理线路';
    } else if (op === 'dropRoute') {
      const route = routeFor(args.id);
      if (next.profiles.some((p) => p.route === route.id))
        fail('仍有环境使用这条线路，请先换绑。归档环境也会保留绑定');
      next.routes = next.routes.filter((r) => r.id !== route.id);
      message = '已移除线路';
    } else if (op === 'save') {
      const fields = settings({ ...args, group: args.group || '未分组' }, root);
      if (!args.id || args.tags !== undefined) fields.tags = normalizeTags(args.tags);
      fields.route = args.route === '' ? '' : routeFor(args.route).id;
      if (args.id) {
        const p = next.profiles.find((p) => p.id === args.id);
        if (!p || p.archived || isRunning(p)) fail('请先关闭浏览器，归档环境要先恢复');
        Object.assign(p, fields);
      } else {
        const count = args.count ?? 1;
        if (!Number.isInteger(count) || count < 1 || count > 30) fail('单次可以创建 1–30 个环境');
        if (count > 1 && fields.name.length > 45) fail('批量创建时请将名称缩短至 45 个字符以内');
        for (let i = 1; i <= count; i++)
          next.profiles.push({
            ...fields,
            id: randomUUID(),
            name: count === 1 ? fields.name : fields.name + ' ' + String(i).padStart(2, '0'),
            archived: false,
          });
      }
      message = args.id ? '已更新环境' : '已创建 ' + (args.count || 1) + ' 个独立环境';
    } else if (['bind', 'batchEdit', 'archive', 'restore'].includes(op)) {
      idOnly(args);
      const ids = new Set(args.ids);
      const list = next.profiles.filter((p) => ids.has(p.id));
      if (list.some(isRunning)) fail('请先在浏览器中关闭所选环境的所有窗口，再等待进程退出');
      if (list.some((p) => p.archived !== (op === 'restore'))) fail('环境已归档或已恢复，请刷新后重试');
      if (op === 'batchEdit') {
        if (list.length > 100) fail('单次最多修改 100 个环境');
        const { group, urls, assignments, tagMode } = args;
        if (tagMode !== undefined && !['add', 'remove', 'replace'].includes(tagMode)) fail('标签操作无效');
        const tags = normalizeTags(args.tags);
        if (tagMode && tagMode !== 'replace' && !tags.length) fail('请填写需要增减的标签');
        if (group === undefined && urls === undefined && assignments === undefined && !tagMode)
          fail('请选择要修改的内容');
        if (assignments !== undefined) {
          if (!Array.isArray(assignments) || assignments.length !== list.length)
            fail('每个环境都需要指定线路');
          const routes = new Map(assignments.map((a) => [a?.id, a?.route]));
          for (const p of list) {
            const route = routes.get(p.id);
            p.route = route === '' ? '' : routeFor(route).id;
          }
        }
        if (group !== undefined) field(group, '分组', 32);
        for (const p of list) {
          if (tagMode === 'add') p.tags = normalizeTags([...p.tags, ...tags]);
          if (tagMode === 'remove') p.tags = p.tags.filter((tag) => !tags.includes(tag));
          if (tagMode === 'replace') p.tags = [...tags];
          const fields = settings({ ...p, group: group ?? p.group, urls: urls === undefined ? p.urls : urls }, root);
          Object.assign(p, fields);
        }
        message = '已批量更新 ' + list.length + ' 个环境';
      } else if (op === 'bind') {
        const route = args.route === '' ? '' : routeFor(args.route).id;
        list.forEach((p) => (p.route = route));
        message = '已更新 ' + list.length + ' 个环境的网络';
      } else {
        list.forEach((p) => (p.archived = op === 'archive'));
        message = op === 'archive' ? '已归档，浏览器数据保留在本机' : '已恢复环境';
      }
    } else fail('未知操作');
    if (op === 'save' && args.id) rememberChanges(data, next, [args.id]);
    if (['batchEdit', 'bind', 'archive', 'restore'].includes(op)) rememberChanges(data, next, args.ids);
    commit(next, message);
    browser = nextBrowser;
    return { ...view(), message };
  }
  let tail = Promise.resolve();
  return (request) => {
    if (['check', 'verify', 'state'].includes(request?.op)) return execute(request);
    const result = tail.then(() => execute(request));
    tail = result.catch(() => {});
    return result;
  };
}
