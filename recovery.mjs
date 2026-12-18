import { fail, normalizeTags, settings } from './config.mjs';
import { normalizeProxy } from './runtime.mjs';

// Only store changed, editable fields. A later launch must never be undone.
const editable = ['name', 'group', 'urls', 'tags', 'route', 'archived'];
export function rememberChanges(data, next, ids, direction) {
  const selected = new Set(ids);
  const before = new Map(data.profiles.map((p) => [p.id, p]));
  const routes = new Map(data.routes.map((r) => [r.id, r.endpoint]));
  const items = [];
  for (const p of next.profiles) {
    if (!selected.has(p.id)) continue;
    const old = before.get(p.id);
    const values = {};
    for (const key of editable)
      if (JSON.stringify(old[key]) !== JSON.stringify(p[key])) values[key] = old[key];
    if (Object.keys(values).length)
      items.push({ id: p.id, values, ...(values.route ? { endpoint: routes.get(values.route) } : {}) });
  }
  if (!items.length) return;
  const history = next.history;
  if (direction) history[direction].pop();
  else history.redo = [];
  const redo = direction === 'undo';
  const stack = redo ? history.redo : history.undo;
  stack.push({ at: Date.now(), redo, items });
  while (stack.length > 20 || (stack.length > 1 && Buffer.byteLength(JSON.stringify(stack)) > 2 * 1024 * 1024))
    stack.shift();
  history.preferred = redo ? 'redo' : 'undo';
}

// Treat optional local history as untrusted. A damaged entry must not prevent startup.
export function readRecovery(raw, profiles, root) {
  if (!raw || !Number.isSafeInteger(raw.at) || typeof raw.redo !== 'boolean' ||
      !Array.isArray(raw.items) || !raw.items.length || raw.items.length > profiles.length) return;
  const remaining = new Map(profiles.map((p) => [p.id, p]));
  const items = [];
  try {
    for (const { id, values, endpoint } of raw.items) {
      const p = remaining.get(id);
      if (!p || !values || typeof values !== 'object' || Array.isArray(values)) return;
      remaining.delete(id);
      const keys = Object.keys(values);
      if (!keys.length || keys.some((key) => !editable.includes(key))) return;
      const target = { ...p, ...values };
      const normalized = { ...settings(target, root), tags: normalizeTags(target.tags),
        route: target.route, archived: target.archived };
      if (typeof target.archived !== 'boolean' || typeof target.route !== 'string' ||
          keys.some((key) => JSON.stringify(values[key]) !== JSON.stringify(normalized[key]))) return;
      if (values.route ? normalizeProxy(endpoint) !== endpoint : endpoint !== undefined) return;
      items.push({ id, values, ...(endpoint ? { endpoint } : {}) });
    }
    return { at: raw.at, redo: raw.redo, items };
  } catch {
    return;
  }
}

export function loadHistory(raw, profiles, root) {
  const empty = () => ({ undo: [], redo: [], preferred: 'undo' });
  const history = empty();
  if (!raw.history) {
    const legacy = readRecovery(raw.recovery, profiles, root);
    if (legacy) {
      history.preferred = legacy.redo ? 'redo' : 'undo';
      history[history.preferred].push(legacy);
    }
    return history;
  }
  for (const key of ['undo', 'redo']) {
    const entries = raw.history[key];
    if (!Array.isArray(entries) || entries.length > 20) return empty();
    for (const item of entries) {
      const entry = readRecovery(item, profiles, root);
      if (!entry || entry.redo !== (key === 'redo')) return empty();
      history[key].push(entry);
    }
  }
  history.preferred = raw.history.preferred === 'redo' && history.redo.length ? 'redo' : 'undo';
  return history;
}
export function historyView(history) {
  const entry = history[history.preferred].at(-1);
  if (!entry) return;
  return { at: entry.at, redo: entry.redo, count: entry.items.length,
    undoCount: history.undo.length, redoCount: history.redo.length };
}
export function planRecovery(next, isRunning, direction) {
  if (!['undo', 'redo'].includes(direction)) fail('请选择撤销或重做');
  const entry = next.history[direction].at(-1);
  if (!entry) fail('没有可恢复的修改');
  const profiles = new Map(next.profiles.map((p) => [p.id, p]));
  const routes = new Map(next.routes.map((r) => [r.id, r.endpoint]));
  const changes = [];
  let system = 0;
  for (const { id, values, endpoint } of entry.items) {
    const p = profiles.get(id);
    if (!p || isRunning(p)) fail('请先关闭涉及的工作环境，等待进程退出后重试');
    if (values.route && routes.get(values.route) !== endpoint)
      fail('原代理已移除或地址已变更，整批未恢复。请检查代理库并手动换绑');
    if (values.route === '') system++;
    changes.push({ id, values });
    Object.assign(p, values);
  }
  return { changes, system };
}
