import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { buildArgs, normalizeProxy, checkProxy, findBrowser, launch } from './runtime.mjs';

const fail = (message) => {
  throw new Error(message);
};
function field(value, name, max = 48) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1F\x7f]/.test(value))
    fail(name + '需要 1–' + max + ' 个字符');
  return value.trim();
}
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}
function privateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const attr = lstatSync(dir);
  if (attr.isSymbolicLink() || !attr.isDirectory()) fail('资料目录不能是链接');
}
function verify(data, root) {
  if (
    data?.v !== 1 ||
    !Number.isSafeInteger(data.rev) ||
    !Array.isArray(data.profiles) ||
    !Array.isArray(data.routes)
  )
    fail('配置文件格式不正确，已停止读取，未覆盖原件');
  const ids = new Set();
  for (const item of [...data.routes, ...data.profiles]) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(item?.id) || ids.has(item.id))
      fail('记录标识损坏');
    ids.add(item.id);
    field(item.name, '名称', 64);
  }
  for (const route of data.routes) normalizeProxy(route.endpoint);
  for (const p of data.profiles) {
    field(p.group, '分组', 32);
    if (typeof p.route !== 'string' || typeof p.archived !== 'boolean') fail('环境数据损坏');
    buildArgs({ dir: join(root, 'profiles', p.id), urls: p.urls, endpoint: null });
  }
}
export function openStore(base, adapter = {}) {
  const root = resolve(base),
    file = join(root, 'orbit.json');
  privateDir(root);
  const test = adapter.check || checkProxy;
  const spawn = adapter.launch || launch;
  const browser = adapter.browser || findBrowser();
  const running = adapter.alive || alive;
  let data = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : { v: 1, rev: 0, profiles: [], routes: [] };
  verify(data, root);
  const isRunning = (p) => Boolean(p.pid && running(p.pid));
  const routeFor = (id) =>
    data.routes.find((r) => r.id === id) || fail('绑定线路不存在，请重新选择，不会改用系统网络');
  function view() {
    return structuredClone({
      rev: data.rev,
      browser: browser?.name || '',
      routes: data.routes,
      profiles: data.profiles.map(({ pid, ...p }) => ({ ...p, running: isRunning({ pid }) })),
    });
  }
  function commit(next) {
    verify(next, root);
    next.rev++;
    const temp = file + '.' + randomUUID() + '.tmp';
    writeFileSync(temp, JSON.stringify(next, null, 2), { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, file);
    data = next;
  }
  async function execute({ op, rev, ...args }) {
    if (op === 'state') return view();
    if (rev !== data.rev) fail('另一个窗口刚更新了配置，请刷新后重试');
    if (op === 'check') {
      const route = routeFor(args.id);
      const result = await test(route.endpoint);
      if (rev !== data.rev) fail('检查期间配置已变动，请重试');
      return { rev, probe: result };
    }
    const next = structuredClone(data);
    let message = '';
    if (op === 'import') {
      if (!Array.isArray(args.rows) || args.rows.length < 1 || args.rows.length > 100)
        fail('每次可导入 1–100 条代理');
      const endpoints = new Set(next.routes.map((r) => r.endpoint));
      let added = 0;
      for (const [index, r] of args.rows.entries()) {
        try {
          const endpoint = normalizeProxy(r.endpoint);
          if (endpoints.has(endpoint)) continue;
          const name = field(r.name || endpoint.split('://')[1], '线路名称', 64);
          next.routes.push({ id: randomUUID(), name, endpoint });
          endpoints.add(endpoint);
          added++;
        } catch (e) {
          fail('第 ' + (index + 1) + ' 行未通过，整批未保存。' + e.message);
        }
      }
      message = '已添加 ' + added + ' 条线路，跳过 ' + (args.rows.length - added) + ' 条重复地址';
    } else if (op === 'dropRoute') {
      const route = routeFor(args.id);
      if (next.profiles.some((p) => p.route === route.id))
        fail('仍有环境使用这条线路，请先换绑。归档环境也会保留绑定');
      next.routes = next.routes.filter((r) => r.id !== route.id);
      message = '已移除线路';
    } else if (op === 'save') {
      const name = field(args.name, '环境名称', 48);
      const group = field(args.group || '未分组', '分组', 32);
      if (!Array.isArray(args.urls) || args.urls.length > 12) fail('每个环境最多可设置 12 个启动页');
      const urls = args.urls.map((u) => field(u, '启动页', 1800));
      if (urls.join(' ').length > 12000) fail('启动页总长度过长');
      const route = args.route === '' ? '' : routeFor(args.route).id;
      const fields = { name, group, route, urls };
      if (args.id) {
        const p = next.profiles.find((p) => p.id === args.id);
        if (!p || p.archived || isRunning(p)) fail('请先关闭浏览器，归档环境要先恢复');
        Object.assign(p, fields);
      } else {
        const count = args.count ?? 1;
        if (!Number.isInteger(count) || count < 1 || count > 30) fail('单次可以创建 1–30 个环境');
        if (count > 1 && name.length > 45) fail('批量创建时请将名称缩短至 45 个字符以内');
        for (let i = 1; i <= count; i++)
          next.profiles.push({
            ...fields,
            id: randomUUID(),
            name: count === 1 ? name : name + ' ' + String(i).padStart(2, '0'),
            archived: false,
          });
      }
      message = args.id ? '已更新环境' : '已创建 ' + (args.count || 1) + ' 个独立环境';
    } else if (['bind', 'archive', 'restore', 'start'].includes(op)) {
      const ids = Array.isArray(args.ids) ? new Set(args.ids) : new Set();
      const list = next.profiles.filter((p) => ids.has(p.id));
      if (!list.length || list.length !== ids.size) fail('请选择有效环境');
      if (list.some((p) => isRunning(p))) fail('请先在浏览器中关闭所选环境的所有窗口，再等待进程退出');
      if (list.some((p) => p.archived !== (op === 'restore'))) fail('环境已归档或已恢复，请刷新后重试');
      if (op === 'start') {
        if (list.length !== 1) fail('请依次启动');
        if (!browser) fail('未检测到浏览器，请设置 ORBIT_BROWSER');
        const p = list[0];
        const endpoint = p.route === '' ? null : routeFor(p.route).endpoint;
        if (endpoint) await test(endpoint);
        privateDir(join(root, 'profiles'));
        const dir = join(root, 'profiles', p.id);
        privateDir(dir);
        const child = spawn({ browser, dir, urls: p.urls, endpoint });
        try {
          await once(child, 'spawn');
        } catch {
          fail('无法启动浏览器，请检查浏览器路径和权限');
        }
        child.unref();
        p.pid = child.pid;
        p.last = Date.now();
        message = '已请求启动 ' + p.name;
      } else if (op === 'bind') {
        const route = args.route === '' ? '' : routeFor(args.route).id;
        list.forEach((p) => (p.route = route));
        message = '已更新 ' + list.length + ' 个环境的网络';
      } else {
        list.forEach((p) => (p.archived = op === 'archive'));
        message = op === 'archive' ? '已归档，浏览器数据保留在本机' : '已恢复环境';
      }
    } else fail('未知操作');
    commit(next);
    return { ...view(), message };
  }
  // Serial mutations keep simultaneous tabs from racing a profile launch or changing its route.
  let tail = Promise.resolve();
  return (request) => {
    if (request?.op === 'check') return execute(request);
    const result = tail.then(() => execute(request));
    tail = result.catch(() => {});
    return result;
  };
}
