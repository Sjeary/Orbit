import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { buildArgs, normalizeProxy } from './runtime.mjs';

export const MAX_CONFIG = 16 * 1024 * 1024;
export const browsers = ['auto', 'chrome', 'edge', 'chromium'];
export const fail = (message) => {
  throw new Error(message);
};
export function field(value, name, max = 48) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value))
    fail(name + '需要 1–' + max + ' 个字符');
  return value.trim();
}
export function routeFields({ group = '未分组', expires = '', disabled = false }) {
  if (typeof disabled !== 'boolean') fail('代理启用状态无效');
  if (typeof expires !== 'string' || (expires && (!/^[1-9]\d{3}-\d\d-\d\d$/.test(expires) ||
      !Number.isFinite(Date.parse(expires)) || new Date(expires).toISOString().slice(0, 10) !== expires)))
    fail('请填写有效的代理到期日期');
  return { group: field(group, '代理分组', 32), expires, disabled };
}
export function localDay(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}
export function requireRoute(route, today) {
  if (route.disabled) fail('代理已停用，请先检查线路');
  if (route.expires && route.expires < today) fail('代理已过期，请先续期或更换线路');
}
export function normalizeTags(tags = []) {
  if (!Array.isArray(tags) || tags.length > 24) fail('每个环境最多 12 个标签');
  const values = new Set();
  for (const raw of tags) {
    const tag = field(raw, '标签', 24);
    if (/[,，]/.test(tag)) fail('单个标签不能包含逗号');
    values.add(tag);
  }
  if (values.size > 12) fail('每个环境最多 12 个标签');
  return [...values];
}
export function settings(input, root) {
  const name = field(input.name, '名称');
  const group = field(input.group ?? '未分组', '分组', 32);
  if (!Array.isArray(input.urls) || input.urls.length > 12) fail('每个工作环境最多 12 个启动页');
  const urls = input.urls.map((url) => field(url, '启动页', 1800));
  if (urls.join(' ').length > 12000) fail('启动页总长度过长');
  buildArgs({ dir: join(root, 'profiles', '00000000-0000-0000-0000-000000000000'), urls, endpoint: null });
  return { name, group, urls };
}
function identifier(id, seen) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) || seen.has(id))
    fail('配置记录编号无效或重复');
  seen.add(id);
}
export function readSettings(raw, root) {
  if (
    raw?.v !== 1 ||
    !Number.isSafeInteger(raw.rev) ||
    raw.rev < 0 ||
    !Array.isArray(raw.profiles) ||
    !Array.isArray(raw.routes)
  )
    fail('配置文件损坏或版本不兼容，原件保持不变');
  const { templates = [], events = [], browserChoice = 'auto', requireExit = false } = raw;
  if (typeof requireExit !== 'boolean') fail('启动网络保护设置无效，已停止加载');
  if (!Array.isArray(templates) || !Array.isArray(events) || !browsers.includes(browserChoice))
    fail('配置中的偏好、模板或日志格式无效');
  const seen = new Set();
  for (const item of [...raw.profiles, ...raw.routes, ...templates]) identifier(item?.id, seen);
  const routes = raw.routes.map(({ id, name, endpoint, ...meta }) => ({
    ...routeFields(meta),
    id,
    name: field(name, '线路名称', 64),
    endpoint: normalizeProxy(endpoint),
  }));
  const routeIds = new Set(routes.map((r) => r.id));
  const profiles = raw.profiles.map((p) => {
    if (p.route !== '' && !routeIds.has(p.route)) fail('绑定线路缺失，已停止加载，请从有效副本恢复');
    if (
      (p.browserFamily !== undefined && !['Chrome', 'Edge', 'Chromium'].includes(p.browserFamily)) ||
      typeof p.archived !== 'boolean' ||
      (p.pid != null && (!Number.isSafeInteger(p.pid) || p.pid <= 0)) ||
      (p.last != null && !Number.isSafeInteger(p.last))
    )
      fail('环境运行数据无效');
    return {
      id: p.id,
      ...settings(p, root),
      tags: normalizeTags(p.tags),
      route: p.route,
      archived: p.archived,
      ...(p.browserFamily ? { browserFamily: p.browserFamily } : {}),
      ...(p.pid ? { pid: p.pid } : {}),
      ...(p.last ? { last: p.last } : {}),
    };
  });
  return {
    v: 1,
    rev: raw.rev,
    profiles,
    routes,
    templates: templates.map((t) => ({ id: t.id, ...settings(t, root) })),
    browserChoice,
    requireExit,
    events: events.slice(0, 50).map((e) => {
      if (!Number.isSafeInteger(e.at)) fail('操作日志时间格式不正确');
      return { at: e.at, text: field(e.text, '操作', 100) };
    }),
  };
}
// Preview and commit share normalization. Never include rejected raw inputs in replies.
export function planRoutes(routes, { rows, text, scheme }) {
  if (text !== undefined) {
    if (typeof text !== 'string' || rows !== undefined || !['http', 'https', 'socks5'].includes(scheme))
      fail('请检查导入内容和默认协议');
    rows = text.split(/\r\n?|\n/).flatMap((raw, i) => {
      if (!raw.trim()) return [];
      const parts = raw.trim().split(/\s+/);
      const address = parts.pop();
      const endpoint = address.includes('://') ? address : scheme + '://' + address;
      return [{ line: i + 1, name: parts.join(' '), endpoint }];
    });
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 100) fail('每次可导入 1–100 条代理');
  const existing = new Set(routes.map((r) => r.endpoint));
  const seen = new Map();
  const items = rows.map((row, i) => {
    const line = text === undefined ? i + 1 : row.line;
    try {
      const endpoint = normalizeProxy(row?.endpoint);
      const name = field(row.name || endpoint.split('://')[1].slice(0, 64), '线路名称', 64);
      if (existing.has(endpoint)) return { line, endpoint, status: 'existing' };
      if (seen.has(endpoint)) return { line, endpoint, status: 'repeated', first: seen.get(endpoint) };
      seen.set(endpoint, line);
      return { line, name, endpoint, status: 'new' };
    } catch (error) {
      return { line, status: 'invalid', reason: error.message };
    }
  });
  const invalid = items.filter((item) => item.status === 'invalid').length;
  return { items, added: seen.size, invalid, duplicates: items.length - seen.size - invalid };
}

export function exportConfig(data) {
  const extended = data.routes.some((r) => r.disabled || r.expires || (r.group && r.group !== '未分组'));
  const tagged = extended || data.profiles.some((p) => p.tags?.length);
  const backup = {
    format: 'orbit-config',
    version: extended ? 3 : tagged ? 2 : 1,
    profiles: data.profiles.map(({ name, group, route, urls, archived, tags }) => ({
      ...(tagged ? { tags: [...(tags || [])] } : {}),
      name,
      group,
      route,
      urls: [...urls],
      archived,
    })),
    routes: data.routes.map(({ id, name, endpoint, ...meta }) => ({ id, name, endpoint, ...(extended ? routeFields(meta) : {}) })),
    templates: data.templates.map(({ name, group, urls }) => ({ name, group, urls: [...urls] })),
  };
  if (Buffer.byteLength(JSON.stringify(backup)) > MAX_CONFIG)
    fail('配置文件超过 16 MiB，请先精简启动页或代理库');
  return backup;
}
function only(item, keys) {
  if (
    !item ||
    typeof item !== 'object' ||
    Array.isArray(item) ||
    Object.keys(item).some((k) => !keys.includes(k)) ||
    keys.some((k) => !Object.hasOwn(item, k))
  )
    fail('配置缺少字段或含未识别的字段，请使用 Orbit 导出的文件');
}
function nameAllocator(existing) {
  const names = new Set(existing.map((item) => item.name));
  const counter = new Map();
  return (name) => {
    let n = counter.get(name) || 1;
    let result = name;
    while (names.has(result)) {
      const suffix = ' (' + ++n + ')';
      result = name.slice(0, 48 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
    }
    names.add(result);
    counter.set(name, n);
    return result;
  };
}
// Import constructs new IDs only. No process data, user paths or filesystem operations.
export function planImport(data, input, root) {
  only(input, ['format', 'version', 'profiles', 'routes', 'templates']);
  if (
    input.format !== 'orbit-config' ||
    ![1, 2, 3].includes(input.version) ||
    ![input.routes, input.profiles, input.templates].every(Array.isArray)
  )
    fail('该配置备份格式或版本不受支持');
  if (Buffer.byteLength(JSON.stringify(input)) > MAX_CONFIG) fail('备份文件超过 16 MiB');
  const added = { routes: [], profiles: [], templates: [] };
  const ids = new Set(),
    mapping = new Map([['', '']]);
  const byEndpoint = new Map(data.routes.map((r) => [r.endpoint, r]));
  const endpoints = new Map(data.routes.map((r) => [r.endpoint, r.id]));
  for (const r of input.routes) {
    only(r, ['id', 'name', 'endpoint', ...(input.version === 3 ? ['group', 'expires', 'disabled'] : [])]);
    const meta = routeFields(r);
    identifier(r.id, ids);
    const name = field(r.name, '代理名称', 64),
      endpoint = normalizeProxy(r.endpoint);
    if (!endpoints.has(endpoint)) {
      const id = randomUUID();
      added.routes.push({ id, name, endpoint, ...meta });
      endpoints.set(endpoint, id);
    } else if (input.version === 3) {
      const current = byEndpoint.get(endpoint);
      if (current.disabled !== meta.disabled || current.expires !== meta.expires)
        fail('同地址线路的停用状态或到期日不同，请先核对代理库，整批未导入');
    }
    byEndpoint.set(endpoint, byEndpoint.get(endpoint) || meta);
    mapping.set(r.id, endpoints.get(endpoint));
  }
  const profileName = nameAllocator(data.profiles),
    templateName = nameAllocator(data.templates);
  for (const p of input.profiles) {
    only(p, ['name', 'group', 'urls', 'route', 'archived', ...(input.version >= 2 ? ['tags'] : [])]);
    if (!mapping.has(p.route) || typeof p.archived !== 'boolean')
      fail('备份含无效的线路引用或归档状态，尚未导入');
    const fields = settings(p, root);
    added.profiles.push({
      id: randomUUID(),
      ...fields,
      name: profileName(fields.name),
      tags: normalizeTags(p.tags),
      archived: p.archived,
      route: mapping.get(p.route),
    });
  }
  for (const t of input.templates) {
    only(t, ['name', 'group', 'urls']);
    const fields = settings(t, root);
    added.templates.push({ id: randomUUID(), ...fields, name: templateName(fields.name) });
  }
  const summary = {
    profiles: added.profiles.length,
    routes: added.routes.length,
    templates: added.templates.length,
    duplicates: input.routes.length - added.routes.length,
  };
  return { added, summary };
}
