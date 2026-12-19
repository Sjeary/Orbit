'use strict';
const $ = (id) => document.getElementById(id);
const clean = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const paths = {
  env: 'M3 6q0-2 2-2h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2z M3 9h18M7 6.5h.1M10 6.5h.1',
  proxy: 'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0 M3 12h18M12 3q-8 9 0 18 8-9 0-18',
  templates: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 17.5h7M17.5 14v7',
  bin: 'M3 4h18v4H3z M5 8v12h14V8 M10 12h4',
  plus: 'M5 12h14M12 5v14',
  play: 'M7 4l12 8-12 8z',
  book: 'M3 5q5-2 9 1 4-3 9-1v15q-5-2-9 0-4-2-9 0z M12 6v14',
  check: 'M4 12l5 5 11-11',
  refresh: 'M20 11a8 8 0 1 0-2 6 M20 5v6h-6',
  settings: 'M3 6h4M12 6h9M3 18h9M17 18h4M9.5 3.5a2.5 2.5 0 1 0 .01 0M14.5 15.5a2.5 2.5 0 1 0 .01 0',
  backup: 'M4 5q0-2 2-2h9l5 5v11q0 2-2 2H6q-2 0-2-2zM14 3v6h6M12 18v-6m-3 3 3-3 3 3',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  saveTemplate: 'M5 4q0-1 1-1h12q1 0 1 1v17l-7-4-7 4z M9 10h6M12 7v6',
  export: 'M4 16v4h16v-4 M12 3v12m-4-4 4 4 4-4',
  import: 'M4 16v4h16v-4 M12 15V3M8 7l4-4 4 4',
  focus: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  local: 'M3 4h18v13H3zM8 21h8M12 17v4',
  right: 'M5 12h14m-6-6 6 6-6 6',
  network: 'M3 9a14 14 0 0 1 18 0 M6 13a10 10 0 0 1 12 0 M9 17a5 5 0 0 1 6 0 M12 20h.1',
  time: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.5',
  close: 'M6 6l12 12M6 18 18 6',
};
const icon = (k) =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const btn = (op, text, kind = '', id = '', symbol = '', disabled = false) =>
  `<button type="button" data-op="${op}" data-id="${clean(id)}" class="${kind}" ${disabled ? 'disabled' : ''} ${kind.includes('icon-btn') ? `aria-label="${clean(text)}" title="${clean(text)}"` : ''}>${symbol ? icon(symbol) : ''}${kind.includes('icon-btn') ? '' : clean(text)}</button>`;
const option = (v, n, selected) =>
  `<option value="${clean(v)}" ${v === selected ? 'selected' : ''}>${clean(n)}</option>`;
const clipped = (v, cls = '') => `<span class="clip ${cls}" title="${clean(v)}">${clean(v)}</span>`;
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const date = (t) =>
  t && Number.isFinite(new Date(t).getTime()) ? dateFormat.format(new Date(t)) : '未启动过';
const tabs = {
  env: '工作环境',
  proxy: '代理库',
  templates: '启动模板',
  bin: '归档',
  backup: '备份与恢复',
  settings: '设置与诊断',
};
const defaults = [
  {
    name: '空白环境',
    group: '未分组',
    urls: [],
    symbol: 'env',
    info: '先打开空白页，随时添加需要的网站。',
  },
  {
    name: 'AI 工作台',
    group: 'AI',
    urls: ['https://chatgpt.com/', 'https://claude.ai/', 'https://gemini.google.com/'],
    symbol: 'templates',
    info: '启动时一起打开 ChatGPT、Claude 和 Gemini。',
  },
  {
    name: '论文阅读',
    group: '科研',
    urls: ['https://arxiv.org/', 'https://scholar.google.com/', 'https://github.com/'],
    symbol: 'book',
    info: '用 arXiv、Google Scholar 和 GitHub 检索文献与代码。',
  },
];
const browsers = {
  auto: '自动选择',
  chrome: 'Google Chrome',
  edge: 'Microsoft Edge',
  chromium: 'Chromium',
};
let token = location.hash.slice(1);
if (/^[a-f0-9]{64}$/.test(token)) {
  history.replaceState(null, '', '/');
  try {
    sessionStorage.setItem('orbit', token);
  } catch {
    /* In-memory login for this page. */
  }
} else {
  token = '';
  try {
    token = sessionStorage.getItem('orbit');
  } catch {
    /* Require the full startup link. */
  }
}
let state, routeMap, refs, profiles, searchIndex;
let tab = 'env',
  query = '',
  group = '',
  tag = '',
  status = '',
  page = 0,
  pageSize = 25,
  currentPage = [];
let busy = false,
  polling = false,
  uiEpoch = 0,
  noticeTimer,
  editAction,
  formRev;
const picked = new Set(),
  results = new Map();
const detached = new Set(['browserTrust', 'discoverLocal', 'check', 'verify', 'previewConfig', 'exportConfig', 'previewRoutes', 'previewRecovery']);
const errorMessage = (e) => e?.message || '操作失败，请重试';
function toast(msg, bad = false) {
  const n = $('notice');
  n.textContent = msg;
  n.className = bad ? 'alert' : '';
  n.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (n.hidden = true), bad ? 8500 : 4200);
}
function progress(msg = '') {
  $('progress').textContent = msg;
  $('progress').hidden = !msg;
}
function applyState(s) {
  if (state && s.rev < state.rev) return;

  if (state && (s.rev !== state.rev || s.today !== state.today)) {
    stopMonitor();
    results.clear();
  }
  state = s;
  state.templates ??= [];
  state.events ??= [];
  routeMap = new Map(s.routes.map((r) => [r.id, r]));
  for (const [id, value] of results) if (routeMap.get(id)?.endpoint !== value.endpoint) results.delete(id);
  profiles = new Map(s.profiles.map((p) => [p.id, p]));
  refs = new Map();
  searchIndex = new Map();
  for (const p of s.profiles) {
    if (p.route) {
      if (!refs.has(p.route)) refs.set(p.route, []);
      refs.get(p.route).push(p);
    }
    searchIndex.set(p.id, [p.name, p.group, ...p.tags, routeName(p.route), ...p.urls].join(' ').toLowerCase());
  }
}
async function request(op, fields = {}) {
  let response;
  try {
    response = await fetch('/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ op, rev: state?.rev, ...fields }),
    });
  } catch {
    throw Error('无法连接本机管理端。请启动 Orbit 并重新打开本次启动链接。');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Error(data?.error || '管理端没有返回有效数据，请刷新后重试');
  return data;
}
async function send(op, fields = {}) {
  const r = await request(op, fields);
  if (!detached.has(op)) applyState(r);
  return r;
}
// An in-flight background read must not replace a modal's revision or an action's result.
async function refresh() {
  if (busy || polling || $('modal').open || document.hidden) return;
  polling = true;
  const epoch = uiEpoch;
  try {
    const s = await request('state');
    if (epoch !== uiEpoch || $('modal').open || busy) return;
    const changed = s.rev !== state?.rev;
    const updated =
      changed ||
      !$('offline').hidden ||
      s.today !== state.today ||
      s.browser !== state.browser ||
      s.profiles.some((p, i) => p.running !== state.profiles[i]?.running);
    if (updated) {
      const active = document.activeElement;
      const cursor = active?.id === 'query' ? [active.selectionStart, active.selectionEnd] : null;
      const pendingChoice = state?.browserChoice === s.browserChoice ? $('choice')?.value : undefined;
      if (changed) picked.clear();
      applyState(s);
      draw();
      if (pendingChoice && $('choice')) $('choice').value = pendingChoice;
      if (cursor && $('query')) {
        $('query').focus({ preventScroll: true });
        $('query').setSelectionRange(...cursor);
      }
    }
    $('offline').hidden = true;
  } catch (e) {
    if (epoch !== uiEpoch) return;
    $('offline').textContent = errorMessage(e);
    $('offline').hidden = false;
    if (!state) $('content').innerHTML = '<div class="empty">请使用本次启动时显示的完整链接。</div>';
  } finally {
    polling = false;
  }
}
const routeName = (id) => (id === '' ? '跟随系统' : routeMap.get(id)?.name || '线路缺失');
function policy(r) {
  if (r.disabled) return '已停用';
  if (!r.expires) return '';
  const days = (Date.parse(r.expires) - Date.parse(state.today)) / 86400000;
  return days < 0 ? '已过期' : days === 0 ? '今天到期' : days <= 7 ? '即将到期' : '';
}
const available = (r) => !['已过期', '已停用'].includes(policy(r));
const routeLabel = (r) => [r.name, policy(r)].filter(Boolean).join(' · ');
const routeChoices = (id) =>
  option('', '跟随系统网络', id) +
  state.routes.map((r) => option(r.id, routeLabel(r) + ' · ' + r.endpoint, id)).join('');
function switchTo(k) {
  stopMonitor();
  tab = k;
  group = '';
  tag = '';
  query = '';
  status = '';
  page = 0;
  picked.clear();
  draw();
  window.scrollTo(0, 0);
}
function draw() {
  const active = state.profiles.filter((p) => !p.archived);
  const running = active.filter((p) => p.running).length;
  const counts = {
    env: active.length,
    proxy: state.routes.length,
    templates: state.templates.length + defaults.length,
    bin: state.profiles.length - active.length,
  };
  const navButton = ([k, name]) =>
    `<button type="button" class="${k === tab ? 'active' : ''}" data-op="tab" data-id="${k}" ${k === tab ? 'aria-current="page"' : ''}>${icon(k)}${name}${counts[k] != null ? `<span>${counts[k]}</span>` : ''}</button>`;
  const nav = `<div class="nav-label">管理</div>${Object.entries(tabs).slice(0, 4).map(navButton).join('')}<hr><div class="nav-label">系统</div>${Object.entries(tabs).slice(4).map(navButton).join('')}`;
  $('nav').innerHTML = nav;
  $('browser').textContent = state.browser || '未找到浏览器';
  $('browser').className = state.browser ? '' : 'off';
  $('version').textContent = '本机存储' + (state.version ? ' · v' + state.version : '');
  $('title').textContent = tabs[tab];
  document.title = tabs[tab] + ' · Orbit';
  $('intro').textContent = {
    env: active.length
      ? `共 ${active.length} 个环境，${running} 个运行中。浏览器资料分开保存在本机。`
      : '为不同项目分别保存登录状态、启动页和网络设置。',
    proxy: '添加有权使用的网络端点，查看哪些环境正在使用这些线路。',
    templates: '把常用的一组网站保存为模板，创建环境时可修改启动页和网络。',
    bin: '归档保留浏览器资料和网络设置，恢复后可以继续使用。',
    backup: '逐步撤销或重做环境修改，或通过配置文件创建独立副本。',
    settings: '管理本机浏览器偏好，查看近期操作和运行信息。',
  }[tab];
  $('primary').innerHTML =
    {
      env:
        btn('tab', '从模板创建', '', 'templates', 'templates') +
        btn('new', '新建环境', 'primary', '', 'plus'),
      proxy:
        btn('checkAll', '检查全部', '', '', 'check', !counts.proxy) +
        btn('verifyPage', '验证本页出口', '', '', 'network', !counts.proxy) +
        btn('import', '添加代理', 'primary', '', 'plus'),
      templates: btn('newTemplate', '新建模板', 'primary', '', 'plus'),
      settings: btn('refresh', '刷新', '', '', 'refresh'),
    }[tab] || '';
  $('hint').textContent =
    {
      env: '状态按浏览器进程估算。换线前请先关闭该环境的所有窗口。复制环境只复制配置，登录数据保持独立。',
      bin: '归档后仍占用磁盘空间，关联的代理仍然受保护。',
      proxy:
        '基础检测只测试 TCP 端口、TLS 连接或 SOCKS5 免认证握手。验证公网出口需单独确认。结果仅在本页保留。',
      templates: '使用模板会创建一份独立配置。以后修改模板不会影响已经创建的环境。',
    }[tab] || '';
  $('toolbar').replaceChildren();
  $('pager').replaceChildren();
  $('batch').replaceChildren();
  $('content').className = '';
  $('advice').innerHTML =
    !state.browser && tab === 'env'
      ? `<div class="callout warn">${icon('info')}<span>尚未找到可用的浏览器。安装官方 Chrome 或 Edge 后，在设置中查看。</span>${btn('tab', '打开设置', 'link', 'settings')}</div>`
      : '';
  if (tab === 'env' && state.requireExit)
    $('advice').innerHTML += `<div class="callout">${icon('lock')}<span>启动保护已开启 · 每次启动须通过代理验证出口，跟随系统的环境将被阻止。</span>${btn('tab', '管理保护', 'link', 'settings')}</div>`;
  if (tab === 'proxy' || tab === 'env') {
    const expired = state.routes.filter((r) => policy(r) === '已过期').length;
    const soon = state.routes.filter((r) => available(r) && policy(r)).length;
    const paused = state.routes.filter((r) => r.disabled).length;
    if (expired + soon + paused) $('advice').innerHTML += `<div class="callout warn">${icon('time')}<span>代理提醒 · ${expired} 条过期，${soon} 条将在 7 天内到期，${paused} 条停用。过期或停用会阻止下次启动。</span>${tab === 'env' ? btn('tab', '管理代理', 'link', 'proxy') : ''}</div>`;
  }
  if (tab === 'backup') return backupView();
  if (tab === 'settings') return settingsView();
  if (tab === 'templates') return templateView();
  if (!counts[tab]) return emptyView();
  const groups = tab === 'proxy' ? [...new Set(state.routes.map((r) => r.group))].sort() : [
    ...new Set(state.profiles.filter((p) => p.archived === (tab === 'bin')).map((p) => p.group)),
  ];
  if (!groups.includes(group)) group = '';
  const tags = [...new Set(state.profiles.filter((p) => p.archived === (tab === 'bin')).flatMap((p) => p.tags))].sort();
  if (!tags.includes(tag)) tag = '';
  $('toolbar').innerHTML = `<div class="filters">
    <label class="search">${icon('search')}<input id="query" type="search" aria-label="搜索" placeholder="${tab === 'proxy' ? '搜索名称或地址' : '搜索环境、网站或线路'}" value="${clean(query)}"></label>
    <select aria-label="按分组筛选" id="group">${option('', '全部分组', group)}${groups.map((g) => option(g, g, group)).join('')}</select>
    ${tab !== 'proxy' && tags.length ? `<select aria-label="按标签筛选" id="tag">${option('', '全部标签', tag)}${tags.map((t) => option(t, t, tag)).join('')}</select>` : ''}
    ${tab === 'env' ? `<select aria-label="按状态筛选" id="status">${option('', '全部状态', status)}${option('on', '运行中', status)}${option('off', '已停止', status)}</select>` : ''}
    ${tab === 'proxy' ? `<select aria-label="按检测结果筛选" id="status">${[['', '全部线路'], ['new', '未检测'], ['ok', '基础通过'], ['exit', '出口已验证'], ['shared', '相同出口'], ['bad', '检查失败'], ['free', '未绑定'], ['soon', '7 天内到期'], ['expired', '已过期'], ['disabled', '已停用']].map(([k, label]) => option(k, label, status)).join('')}</select>` : ''}
    </div>${btn('refresh', '刷新', 'link', '', 'refresh')}`;
  function filter() {
    query = $('query').value;
    group = $('group')?.value || '';
    tag = $('tag')?.value || '';
    status = $('status')?.value || '';
    page = 0;
    picked.clear();
    drawRows();
  }
  $('query').oninput = filter;
  if ($('group')) $('group').onchange = filter;
  if ($('tag')) $('tag').onchange = filter;
  if ($('status')) $('status').onchange = filter;
  drawRows();
}
function emptyView() {
  if (tab === 'env') {
    $('content').innerHTML =
      `<div class="welcome panel"><div class="orbit-art" aria-hidden="true">${icon('env')}${icon('env')}<i></i></div>
      <h2>创建第一组工作环境</h2>
      <p>先试试两个空白环境。分别打开同一个网站，两个窗口可以各自登录。</p>
      ${btn('template', '设置两个空白环境', 'primary', 'pair', 'plus')}</div>
      <section class="shortcuts">
      <button data-op="tab" data-id="templates">${icon('templates')}<span>从模板开始<small>多页一起打开，例如 AI 工作台</small></span>${icon('right')}</button>
      <button data-op="tab" data-id="proxy">${icon('proxy')}<span>添加已有代理<small>按需绑定网络，也可跟随系统</small></span>${icon('right')}</button>
      </section>`;
    return;
  }
  const proxy = tab === 'proxy';
  $('content').innerHTML =
    `<div class="empty panel">${icon(tab)}<h2>${proxy ? '添加已有代理' : '暂无归档环境'}</h2><p>${proxy ? '可以一次粘贴多个 HTTP、HTTPS 或 SOCKS5 地址。无需指定代理时，环境可跟随系统网络。' : '归档后的环境可以在这里恢复。'}</p>${proxy ? btn('import', '批量导入', 'primary', '', 'plus') : btn('tab', '查看工作环境', '', 'env', 'env')}</div>`;
}

function templateView() {
  const render = (t, id, custom) => `<article class="card panel template-row">
    <div class="template-main"><strong>${clean(t.name)}</strong><span>${custom ? clean(t.group) + ' · ' + t.urls.length + ' 个启动页' : clean(t.info)}</span></div>
    <div class="actions">${btn('template', '使用', '', id, 'plus')}${custom ? btn('editTemplate', '编辑', 'link', id) + btn('dropTemplate', '删除', 'link danger', id) : ''}</div></article>`;
  $('content').innerHTML =
    `<h2 class="section-title">内置模板</h2><div class="template-list">${defaults.map((t, i) => render(t, i, false)).join('')}</div>
  <h2 class="section-title">我的模板</h2>
  ${state.templates.length ? `<div class="template-list">${state.templates.map((t) => render(t, t.id, true)).join('')}</div>` : `<div class="callout"><span>在工作环境列表使用“另存为模板”，这里会保留常用启动页组合。</span>${btn('newTemplate', '创建模板', 'link')}</div>`}`;
}
function backupView() {
  const entry = state.recovery;
  const title = entry?.redo ? '重做' : '撤销';
  const other = entry?.redo ? 'undo' : 'redo';
  $('content').innerHTML = `<section class="grid">
  <article class="panel card">${icon('time')}<h2>环境修改历史</h2>
    <p>最近 20 步可逐步预览、撤销和重做。只修改配置，不改浏览器资料。新编辑会清空重做记录。</p>
    ${entry ? `<p>${date(entry.at)} · 涉及 ${entry.count} 个环境<br>可撤销 ${entry.undoCount} 步 · 可重做 ${entry.redoCount} 步</p>
      ${btn('previewRecovery', '预览' + title)} ${entry[other + 'Count'] ? btn('otherRecovery', entry.redo ? '继续撤销' : '继续重做', '', other) : ''} ${btn('clearRecovery', '清除历史', 'link')}`
      : '<p>暂无可撤销的修改</p>'}</article>
  <article class="panel card">${icon('export')}<h2>导出配置</h2>
    <p>保存本机的环境、代理与自定义模板，方便在另一台设备上恢复配置。</p>
    <dl>${[
      ['环境（含归档）', state.profiles],
      ['代理', state.routes],
      ['自定义模板', state.templates],
    ]
      .map(([kind, list]) => `<div><dt>${kind}</dt><dd>${list.length}</dd></div>`)
      .join('')}</dl>
    ${btn('exportConfig', '导出 JSON', 'primary', '', 'export')}</article>
  <article class="panel card">${icon('import')}<h2>从文件恢复</h2>
    <p>选择 Orbit 导出的 JSON。先预览导入数量，确认后再创建新副本，不覆盖本机环境。</p>
    <p>导入后需要重新登录网站。请检查文件来源、启动页和网络设置。</p>
    ${btn('importConfig', '选择备份文件', '', '', 'import')}</article>
  </section><div class="callout warn">${icon('lock')}<span>文件明文包含代理地址、标签、分组和启动网址。请保存在可信位置，切勿分享含有访问令牌的链接。备份不含 Cookie、历史记录和登录状态。</span></div>`;
}
function settingsView() {
  const events = state.events;
  $('content').innerHTML = `<section class="grid">
  <article class="panel card">${icon('local')}<h2>浏览器偏好</h2>
    <label>启动环境时使用<select id="choice">${Object.entries(browsers)
      .filter(([k]) => k !== 'chromium' || !state.platform.startsWith('win32') || state.chromiumPin || state.browserChoice === k)
      .map(([k, label]) => option(k, label, state.browserChoice || 'auto'))
      .join('')}</select></label>
    <p>切换前请先关闭所有工作环境。Windows 会记住验证过的浏览器类型，换浏览器请复制配置建立新环境。</p>
    ${state.platform.startsWith('win32') ? '<p>Windows 默认核验官方 Chrome 和 Edge 的签名与发布者。自定义 Chromium 需预先指定可信 SHA-256。</p>' : ''}
    <div class="actions">${btn('browser', '保存偏好', 'primary')}${state.platform.startsWith('win32') ? btn('browserTrust', '核验当前浏览器', '', '', 'lock', !state.browser) : ''}</div></article>
  <article class="panel card">${icon('lock')}<h2>启动网络保护</h2>
    <strong>${state.requireExit ? '已开启 · 必须验证出口' : '未开启 · 基础检查'}</strong>
    <p>开启后，每次启动都要通过已绑定代理访问 api.ipify.org。未绑定、出口验证失败或服务不可用时阻止启动。仅约束后续启动，不持续监控流量。</p>
    ${btn('networkGuard', state.requireExit ? '关闭启动保护' : '开启启动保护')}</article>
  <article class="panel card">${icon('info')}<h2>运行信息</h2>
    <dl>${[
      ['Orbit 版本', state.version || '—'],
      ['操作系统', state.platform || '—'],
      ['当前浏览器', state.browser || '未检测到'],
      ['配置版本', state.rev],
    ]
      .map(([key, val]) => `<div><dt>${key}</dt><dd>${clean(val)}</dd></div>`)
      .join('')}</dl>
    ${!state.browser ? '<p class="bad">安装官方 Chrome 或 Edge 后重新启动 Orbit。也可用 ORBIT_BROWSER 指定浏览器可执行文件的绝对路径。</p>' : ''}</article>
  </section><section class="panel activity"><h2>${icon('time')}近期操作</h2>
    ${
      events.length
        ? `<ul>${[...events]
            .sort((a, b) => b.at - a.at)
            .slice(0, 50)
            .map((e) => `<li><time>${date(e.at)}</time>${clean(e.text)}</li>`)
            .join('')}</ul>`
        : '<p>尚未记录本机操作。</p>'
    }
  </section>`;
}
const exitCounts = new Map();
function matchesRoute(r) {
  const result = results.get(r.id);
  switch (status) {
    case 'new': return !result;
    case 'ok': return result?.ok && !result.ip;
    case 'exit': return !!result?.ip;
    case 'shared': return exitCounts.get(result?.ip) > 1;
    case 'bad': return result?.ok === false;
    case 'free': return !refs.has(r.id);
    case 'disabled': return r.disabled;
    case 'expired': return policy(r) === '已过期';
    case 'soon': return available(r) && !!policy(r);
    default: return true;
  }
}
function routeRow(r) {
  const usage = refs.get(r.id) || [];
  const result = results.get(r.id);
  const count = exitCounts.get(result?.ip);
  return `<tr>
    <td><strong>${clipped(r.name)}</strong>${clipped(r.endpoint, 'sub')}<small class="${policy(r) ? 'bad' : ''}">${clean([r.group, r.expires && r.expires + ' 到期', policy(r)].filter(Boolean).join(' · '))}</small></td>
    <td data-col="关联环境">${btn('used', usage.length + ' 个', 'link', r.id)}</td>
    <td data-col="最近检查">${result ? `<span class="${result.pending ? 'dim' : result.ok ? 'ok' : 'bad'}">${clean(result.text)}</span>${count > 1 ? `<small>共 ${count} 条线路使用此出口</small>` : ''}${result.at ? `<small>${date(result.at)}</small>` : ''}` : '<span class="dim">未检测</span>'}</td>
    <td><div class="actions">${btn('check', '检测', '', r.id, '', !available(r))}${btn('verify', '验证出口', 'link', r.id, '', !available(r))}${btn('editRoute', '编辑', 'link', r.id)}${btn('drop', '移除', 'link danger', r.id, '', !!usage.length)}</div></td>
  </tr>`;
}
function profileRow(p) {
  const count = p.urls.length;
  const label = count ? new URL(p.urls[0]).hostname + (count > 1 ? ' 等 ' + count + ' 页' : '') : '空白页';
  const main = p.running
    ? btn('focus', '定位', 'launch', p.id, 'focus') + btn('close', '关闭', 'link', p.id)
    : btn('start', '启动', 'launch', p.id, 'play', !state.browser) + btn('edit', '编辑', 'link', p.id);
  const actions =
    tab === 'bin'
      ? btn('restore', '恢复', '', p.id)
      : main +
        btn('copy', '复制', 'link', p.id) +
        btn('archive', '归档', 'link', p.id, '', p.running) +
        btn('saveTemplate', '另存为模板', 'link icon-btn', p.id, 'saveTemplate');
  return `<tr class="${picked.has(p.id) ? 'picked' : ''}">
    <td class="select"><input class="rowbox" aria-label="选择 ${clean(p.name)}" type="checkbox" value="${clean(p.id)}" ${picked.has(p.id) ? 'checked' : ''}></td>
    <td><strong>${clipped(p.name)}</strong>${clipped(label, 'sub')}${p.tags.length ? `<div class="tags">${p.tags.map((t) => `<span>${clean(t)}</span>`).join('')}</div>` : ''}</td>
    <td data-col="分组">${clipped(p.group, 'pill')}</td>
    <td data-col="网络"><span class="route" title="${clean(routeMap.get(p.route)?.endpoint || '')}">${icon(p.route ? 'proxy' : 'network')}${clipped(p.route ? routeLabel(routeMap.get(p.route)) : routeName(p.route))}</span></td>
    <td data-col="状态">${p.running ? '<span class="dot">运行中</span>' : '<span class="muted-dot">' + (p.archived ? '已归档' : '已停止') + '</span>'}<small>${p.browserFamily ? clean(p.browserFamily) + ' · ' : ''}${date(p.last)}</small></td>
    <td><div class="actions">${actions}</div></td></tr>`;
}
function drawRows() {
  const proxy = tab === 'proxy';
  const q = query.trim().toLowerCase();
  if (proxy) {
    exitCounts.clear();
    for (const { ip } of results.values()) if (ip) exitCounts.set(ip, (exitCounts.get(ip) || 0) + 1);
  }
  const list = proxy
    ? state.routes.filter((r) => matchesRoute(r) && (!group || group === r.group) && (!q || (r.group + ' ' + r.name + ' ' + r.endpoint + ' ' + (results.get(r.id)?.ip || '')).toLowerCase().includes(q)))
    : state.profiles.filter(
        (p) =>
          p.archived === (tab === 'bin') &&
          (!group || p.group === group) &&
          (!tag || p.tags.includes(tag)) &&
          (!status || p.running === (status === 'on')) &&
          (!q || searchIndex.get(p.id).includes(q)),
      );
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  page = Math.min(Math.max(0, page), pages - 1);
  currentPage = list.slice(page * pageSize, (page + 1) * pageSize);
  const head = proxy
    ? '<th>代理名称与地址</th><th>关联环境</th><th>最近检查</th><th>操作</th>'
    : '<th class="select"><input id="all" type="checkbox" aria-label="选择当前页"></th><th>环境与启动页</th><th>分组</th><th>网络</th><th>状态与上次启动</th><th>操作</th>';
  $('content').className = 'panel table-panel';
  $('content').innerHTML = list.length
    ? `<table class="${proxy ? 'routes' : 'profiles'}"><thead><tr>${head}</tr></thead><tbody>${currentPage.map(proxy ? routeRow : profileRow).join('')}</tbody></table>`
    : `<div class="empty">${icon('search')}<h2>没有符合条件的记录</h2>${btn('reset', '清除筛选', 'link')}</div>`;
  $('pager').innerHTML = list.length
    ? `<small>共 ${list.length} 项</small><div class="actions">
    <select aria-label="每页条数" id="size">${[25, 50, 100].map((v) => option(v, v + ' 项 / 页', pageSize)).join('')}</select>
    ${btn('prev', '上一页', '', '', '', !page)}<span>${page + 1} / ${pages}</span>${btn('next', '下一页', '', '', '', page + 1 >= pages)}</div>`
    : '';
  if (!proxy) selection();
  else {
    document.querySelector('[data-op=verifyPage]').disabled = !currentPage.some(available);
    $('batch').innerHTML = `<div>当前页 ${currentPage.length} 条</div><div class="actions">${btn('monitor', monitor ? '停止定时检查' : '定时检查', '', '', 'time', !monitor && !currentPage.some(available))}${btn('routePolicy', '批量设置本页', '', '', '', !currentPage.length)}</div>`;
  }
}
function selection() {
  const count = currentPage.filter((p) => picked.has(p.id)).length;
  if ($('all')) {
    $('all').checked = count === currentPage.length;
    $('all').indeterminate = count > 0 && count < currentPage.length;
  }
  const running = [...picked].filter((id) => profiles.get(id)?.running).length;
  const stopped = picked.size - running;
  $('batch').innerHTML = picked.size
    ? `<div class="actions"><b>已选 ${picked.size} 项</b>${btn('clear', '取消选择', 'link')}</div>
  <div class="actions">${
    tab === 'bin'
      ? btn('restore', '恢复')
      : (running && state.platform.startsWith('win32') ? btn('arrange', '排列窗口', '', '', '', running > 10) : '') +
        (running ? btn('close', '批量关闭' + (stopped ? '（' + running + '）' : '')) : '') +
        (stopped
          ? btn('batchEdit', '批量编辑', '', '', '', !!running) +
            btn('bind', '更换网络', '', '', '', !!running) +
            btn('archive', '归档', '', '', '', !!running) +
            btn(
              'start',
              '批量启动' + (running ? '（' + stopped + '）' : ''),
              'primary',
              '',
              'play',
              !state.browser,
            )
          : '')
  }
  </div>`
    : tab === 'env' && group && !query && !tag && !status ? btn('selectWorkspace', '选择整个工作区 · ' + group) : '';
}
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'configFile') return;
  if (el.id === 'size') {
    pageSize = Number(el.value);
    page = 0;
    drawRows();
    return;
  }
  if (el.id !== 'all' && !el.matches('.rowbox')) return;
  for (const box of document.querySelectorAll('.rowbox')) {
    if (el.id === 'all') box.checked = el.checked;
    if (box.checked) picked.add(box.value);
    else picked.delete(box.value);
    box.closest('tr').classList.toggle('picked', box.checked);
  }
  selection();
});
function dialog(title, body, submit, handler) {
  formRev = state.rev;
  editAction = handler;
  $('edit').innerHTML =
    `<div class="top"><h2 id="dialogTitle">${clean(title)}</h2>${btn('cancel', '关闭', 'icon-btn link', '', 'close')}</div>${body}
    <p id="warning" class="bad" role="alert"></p><div class="foot">${btn('cancel', submit ? '取消' : '知道了')}${submit ? `<button class="primary" type="submit">${clean(submit)}</button>` : ''}</div>`;
  if (!$('modal').open) $('modal').showModal();
  $('modal').scrollTop = 0;
  $('edit').querySelector('input,textarea,select')?.focus({ preventScroll: true });
}
const parseTags = (text) => text.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
function profileForm(t, mode = 'new') {
  const edit = mode === 'edit',
    copy = mode === 'copy',
    pair = mode === 'pair';
  const template = ['saveTemplate', 'editTemplate', 'newTemplate'].includes(mode);
  const title =
    {
      edit: '编辑环境',
      copy: '复制配置',
      saveTemplate: '另存为模板',
      editTemplate: '编辑模板',
      newTemplate: '新建模板',
    }[mode] || '新建环境';
  const name = copy
    ? t.name.slice(0, 43).replace(/[\uD800-\uDBFF]$/, '') + ' 副本'
    : pair
      ? '测试环境'
      : t.name;
  const missing = t.route && !routeMap.has(t.route);
  const note = template
    ? '模板只保存名称、分组和启动页，不包含网络绑定或登录状态。'
    : copy
      ? '副本会分配新的资料目录，不复制登录状态。'
      : '每个环境使用单独的浏览器资料目录。';
  dialog(
    title,
    `<p>${note}</p>
    <label>${template ? '模板' : '环境'}名称<input name="name" maxlength="48" required placeholder="例如，个人研究" value="${clean(name)}"></label>
    <div class="${edit || template ? '' : 'pair'}"><label>分组<input name="group" maxlength="32" value="${clean(t.group)}" list="groups"></label>
    <datalist id="groups">${[...new Set(state.profiles.map((p) => p.group))].map((g) => option(g, g)).join('')}</datalist>
    ${edit || template ? '' : `<label>创建数量<input type="number" name="count" min="1" max="30" required value="${pair ? 2 : 1}"></label>`}</div>
    ${
      template
        ? ''
        : `<label>标签 <small>中英文逗号分隔，最多 12 个</small><input name="tags" value="${clean((t.tags || []).join('，'))}" placeholder="例如，科研，常用"></label>
    <label>网络线路<select name="route">${missing ? '<option value="missing" selected>原线路缺失，请手动选择</option>' : ''}${routeChoices(t.route ?? '')}</select></label>
    <p>跟随系统时可能直连。若需指定线路，请先在代理库添加。</p>`
    }
    <label>启动页 <small>每行一个完整网址，留空打开空白页</small><textarea rows="4" name="urls" placeholder="https://example.com/">${clean(t.urls.join('\n'))}</textarea></label>
    <p>网址将明文保存在本机，请勿粘贴含访问令牌的私密地址。</p>`,
    template ? '保存模板' : edit ? '保存修改' : '创建环境',
    async (fields) => {
      if (fields.route === 'missing') throw Error('请选择线路');
      const urls = fields.urls
        .split(/\r?\n/)
        .map((v) => v.trim())
        .filter(Boolean);
      const record = { rev: formRev, name: fields.name, group: fields.group.trim() || '未分组', urls };
      if (template)
        return change('saveTemplate', { ...record, id: mode === 'editTemplate' ? t.id : undefined });
      const r = await send('save', {
        ...record,
        route: fields.route,
        tags: parseTags(fields.tags),
        id: edit ? t.id : undefined,
        count: Number(fields.count || 1),
      });
      switchTo('env');
      if (!edit && state.profiles.filter((p) => !p.archived).length > pageSize) {
        page = Infinity;
        drawRows();
      }
      toast(r.message || '环境已保存');
    },
  );
}
function batchForm(target) {
  if (target.length > 100) throw Error('单次最多修改 100 个环境');
  const ids = target.map((p) => p.id);
  const groups = [...new Set(state.profiles.map((p) => p.group))];
  dialog(
    `批量编辑 · ${target.length} 个环境`,
    `<p>未修改的字段保持原样。保存前请核对下方分配预览。</p>
    <label>移入分组<input name="group" list="knownGroups" maxlength="32" placeholder="保留原分组"></label>
    <datalist id="knownGroups">${groups.map((g) => option(g, g)).join('')}</datalist>
    <label>标签<select id="tagMode"><option value="">保持不变</option><option value="add">追加标签</option><option value="remove">移除指定标签</option><option value="replace">全部替换</option><option value="clear">清空标签</option></select></label>
    <label id="batchTags" hidden>标签内容<input name="tags" placeholder="用逗号分隔，例如 科研，常用"></label>
    <label>启动页<select id="pagesMode"><option value="keep">保持不变</option><option value="replace">替换为指定网址</option><option value="clear">清空，改为空白页</option></select></label>
    <label id="newPages" hidden>每行一个网址<textarea name="urls" rows="3" spellcheck="false" placeholder="https://example.org/"></textarea></label>
    <label>网络分配<select id="allocation"><option value="keep">保留各自的网络</option><option value="one">统一更换线路</option><option value="spread">按顺序分配多条线路</option></select></label>
    <label id="singleRoute" hidden>指定网络<select name="route"><option value="unset">请选择</option>${routeChoices('unset')}</select></label>
    <section id="pool" hidden><p>按代理库顺序循环分配，线路少于环境时会重复使用。相同出口可能出现在不同线路上。</p>
      <div class="actions">${btn('selectPool', '全选线路')}${btn('verifiedPool', '仅选已验证出口')}${btn('clearPool', '清空选择')}</div>
      <div class="pool-list">${state.routes.filter(available).map((r) => `<label><input type="checkbox" value="${r.id}"><span>${clean(r.name)} · ${clean(r.endpoint)}<small>${clean(results.get(r.id)?.text || '未检测')}</small></span></label>`).join('') || '<p>请先在代理库添加线路。</p>'}</div>
    </section>
    <h3>分配预览</h3><div class="assignment-list" id="assignments"></div>`,
    '保存更改',
    (fields) => {
      const changes = {};
      if (fields.group.trim()) changes.group = fields.group.trim();
      const mode = $('tagMode').value;
      if (mode) {
        changes.tagMode = mode === 'clear' ? 'replace' : mode;
        changes.tags = mode === 'clear' ? [] : parseTags(fields.tags);
        if (mode !== 'clear' && !changes.tags.length) throw Error('请填写标签');
      }
      if ($('pagesMode').value === 'clear') changes.urls = [];
      if ($('pagesMode').value === 'replace') {
        changes.urls = fields.urls.split(/\r?\n/).map((url) => url.trim()).filter(Boolean);
        if (!changes.urls.length) throw Error('请填写启动页，或选择清空');
      }
      if ($('allocation').value !== 'keep') {
        changes.assignments = assignments();
        if (changes.assignments.some(({ route }) => !routeMap.has(route) && route !== ''))
          throw Error('请先选择线路');
      }
      return change('batchEdit', { ids, rev: formRev, ...changes });
    },
  );
  const boxes = [...$('pool').querySelectorAll('input')];
  function assignments() {
    const mode = $('allocation').value;
    const pool = boxes.filter((box) => box.checked).map((box) => box.value);
    return target.map(({ id, route }, i) => ({
      id,
      route: mode === 'keep' ? route : mode === 'one' ? $('edit').elements.route.value : pool[i % pool.length],
    }));
  }
  function preview() {
    $('warning').textContent = '';
    $('batchTags').hidden = ['', 'clear'].includes($('tagMode').value);
    $('newPages').hidden = $('pagesMode').value !== 'replace';
    $('singleRoute').hidden = $('allocation').value !== 'one';
    $('pool').hidden = $('allocation').value !== 'spread';
    $('assignments').innerHTML = assignments().map(({ id, route }) => {
      const p = profiles.get(id);
      const label = route === '' ? '跟随系统（可能直连）' : routeMap.has(route) ? routeName(route) + ' · ' + routeMap.get(route).endpoint : '请选择线路';
      return `<div><b>${clean(p.name)}</b><span>${clean(label)}</span></div>`;
    }).join('');
  }
  $('edit').querySelectorAll('select,input[type=checkbox]').forEach((el) => (el.onchange = preview));
  $('pool').querySelectorAll('button').forEach((button) => {
    button.onclick = (event) => {
      event.stopPropagation();
      for (const box of boxes)
        box.checked = button.dataset.op === 'selectPool' || (button.dataset.op === 'verifiedPool' && !!results.get(box.value)?.ip);
      preview();
    };
  });
  preview();
}

async function change(op, args = {}) {
  const r = await send(op, args);
  picked.clear();
  draw();
  const errors = r.results?.filter((item) => !item.ok);
  if (errors?.length) {
    const reasons = errors
      .map(
        (item) =>
          '<p class="bad">' +
          clean(profiles.get(item.id)?.name || '未知环境') +
          ' · ' +
          clean(item.message) +
          '</p>' + (item.canDismiss ? btn('dismiss', '请求关闭此弹窗', '', item.id) : ''),
      )
      .join('');
    return dialog(
      op === 'close' ? '关闭结果' : op === 'dismiss' ? '弹窗处理结果' : op === 'arrange' ? '窗口排列结果' : '窗口定位结果',
      '<p>有 ' + errors.length + ' 个窗口请求未能执行。请在对应浏览器中手动操作。</p>' + reasons,
    );
  }
  if (r.message) toast(r.message);
}
async function start(ids) {
  const failed = [];
  let count = 0;
  if (!ids.length) throw Error('请选择已停止的环境');
  progress(ids.length === 1 ? '正在启动所选环境' : '正在启动 ' + ids.length + ' 个环境，每批最多 3 个');
  const r = await send(ids.length > 1 ? 'startMany' : 'start', { ids });
  for (const item of r.results) {
    if (item.ok) count++;
    else failed.push((profiles.get(item.id)?.name || '未知环境') + ' · ' + item.message);
  }
  picked.clear();
  draw();
  if (failed.length)
    dialog(
      '启动结果',
      `<p>已发出 ${count} 个启动请求，${failed.length} 个未启动。</p>` +
        failed.map((x) => '<p class="bad">' + clean(x) + '</p>').join(''),
    );
  else toast('已发送 ' + count + ' 个启动请求，请在浏览器中查看');
}
function probeDisplay(r, exit) {
  const { level, ms, ip } = r.probe;
  return (exit ? '出口 ' + (ip || '响应成功') + ' · ' : '') + level.toUpperCase() + ' · ' + ms + ' ms';
}
async function probe(route, exit = false) {
  const { id, endpoint } = route;
  try {
    const r = await send(exit ? 'verify' : 'check', { id });
    results.set(id, { ok: true, endpoint, ip: r.probe.ip, text: probeDisplay(r, exit), at: Date.now() });
    return true;
  } catch (e) {
    results.set(id, { ok: false, endpoint, text: errorMessage(e), at: Date.now() });
    return false;
  }
}
async function checkRoutes(routes, exit = false) {
  const previous = new Map(results);
  const queue = [...routes];
  for (const r of routes) results.set(r.id, { pending: true, endpoint: r.endpoint, text: '检查中…' });
  drawRows();
  let done = 0,
    ok = 0;
  $('stopChecks').hidden = routes.length < 2;
  $('stopChecks').onclick = () => {
    for (const r of queue) {
      if (previous.has(r.id)) results.set(r.id, previous.get(r.id));
      else results.delete(r.id);
    }
    queue.length = 0;
    $('stopChecks').hidden = true;
    progress('正在等待已发出的请求完成…');
    drawRows();
  };
  async function worker() {
    while (queue.length) {
      if (await probe(queue.shift(), exit)) ok++;
      progress('正在检查线路 ' + ++done + ' / ' + routes.length);
      if (done % 8 === 0) drawRows();
    }
  }
  await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, worker));
  drawRows();
  toast(`${ok} / ${done} 条线路通过${exit ? '出口验证' : '基础检查'}` + (done < routes.length ? '，已取消其余请求' : ''));
}
async function saveFile() {
  const { backup } = await send('exportConfig', { rev: formRev });
  const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'Orbit-' + new Date().toISOString().slice(0, 10) + '.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  toast('已请求下载配置，请查看浏览器下载记录');
}
async function openFile(file) {
  if (file.size > 16 * 1024 * 1024) throw Error('备份文件超过 16 MiB');
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    throw Error('无法读取备份，请选择有效的 Orbit JSON 文件');
  }
  const { summary: s } = await send('previewConfig', { backup });
  dialog(
    '预览配置',
    `<p>${clean(file.name)}</p>
    <dl>${[
      ['新增环境（含归档副本）', s.profiles],
      ['新增代理线路', s.routes],
      ['复用本机的重复代理', s.duplicates],
      ['新增模板', s.templates],
    ]
      .map(([key, num]) => `<div><dt>${key}</dt><dd>${clean(num)}</dd></div>`)
      .join('')}</dl>
    <p>导入为独立副本，不继承登录状态。相同端点使用本机线路及别名。请只恢复可信文件，启动前核对网址和代理。</p>`,
    '确认导入',
    async () => {
      const r = await send('importConfig', { rev: formRev, backup });
      switchTo('env');
      toast(r.message || '已导入配置');
    },
  );
}

async function previewRecovery(direction = state.recovery.redo ? 'redo' : 'undo') {
  const { changes, system } = await send('previewRecovery', { direction });
  const title = direction === 'redo' ? '重做' : '撤销';
  const names = { name: '名称', group: '分组', urls: '启动页', route: '网络', tags: '标签', archived: '归档' };
  const display = (key, value) => {
    if (key === 'route') return value ? routeLabel(routeMap.get(value)) + ' · ' + routeMap.get(value).endpoint : '跟随系统';
    if (key === 'archived') return value ? '已归档' : '未归档';
    return Array.isArray(value) ? value.join('、') || '无' : value;
  };
  const lines = changes.map(({ id, values }) => {
    const p = profiles.get(id);
    const details = Object.entries(values).map(([key, value]) =>
      `<div>${names[key]} · ${clean(display(key, p[key]))} → <strong>${clean(display(key, value))}</strong></div>`);
    return `<li><b>${clean(p.name)}</b>${details.join('')}</li>`;
  });
  dialog('预览' + title, `<p>涉及 ${changes.length} 个环境。箭头右侧是${title}后的设置。</p>
    <ul class="review-list">${lines.join('')}</ul>
    ${system ? `<div class="pool-list"><label><input type="checkbox" name="system" required>我确认将 ${system} 个环境切换为跟随系统，可能直接联网</label></div>` : ''}`,
    '确认' + title, (fields) => change('recover', { rev: formRev, direction, confirmSystem: fields.system === 'on' }));
}
function routeFields(route = {}) {
  return `<div class="route-fields"><label>代理分组<input name="group" maxlength="32" required value="${clean(route.group || '未分组')}"></label>
    <label>到期日（含当天）<input type="date" name="expires" value="${clean(route.expires)}"></label></div>
    <p>留空表示不限期，日期按本机时间计算。过期后阻止新启动，已开窗口不受影响。</p>`;
}
let monitor;
function stopMonitor() {
  clearInterval(monitor);
  monitor = undefined;
}
function periodicChecks() {
  if (monitor) { stopMonitor(); drawRows(); return; }
  const pinned = currentPage.filter(available);
  dialog('定时检查', `<p>每 5 分钟对这 ${pinned.length} 条线路做一次基础检查，不查询公网 IP。仅当代理库在前台时执行，离开代理库或配置变更时停止。</p>`,
    '开始检查', async () => {
      $('modal').close();
      monitor = setInterval(() => {
        if (busy || polling || document.hidden || $('modal').open) return;
        run(() => checkRoutes(pinned.filter(available)));
      }, 300000);
      await checkRoutes(pinned);
    });
}
function bulkRoutes() {
  const list = [...currentPage];
  dialog('批量设置本页', `<p>以下 ${list.length} 条线路将一起修改。请先关闭使用这些线路的环境。</p>
    <ul class="review-list">${list.map((r) => `<li>${clean(r.name)} · ${clean(r.endpoint)}</li>`).join('')}</ul>
    <label>新分组（留空不改）<input name="group" maxlength="32"></label>
    <label>到期日<input type="date" name="expires"></label>
    <div class="pool-list"><label><input type="checkbox" name="clear">清除到期日</label></div>
    <label>状态<select name="toggle"><option value="">保持不变</option><option value="off">停用</option><option value="on">启用</option></select></label>`, '确认修改', (fields) => {
      if (fields.clear && fields.expires) throw Error('请指定日期或清除日期，不能同时选择');
      return change('routePolicy', { rev: formRev, ids: list.map((r) => r.id),
        ...(fields.group.trim() ? { group: fields.group } : {}),
        ...(fields.clear || fields.expires ? { expires: fields.expires } : {}),
        ...(fields.toggle ? { disabled: fields.toggle === 'off' } : {}) });
    });
}
function importRoutes() {
  let reviewed;
  dialog('添加代理',
    `${btn('discoverLocal', '从本机导入', '', '', 'local')}<p>每行一个已授权的代理地址，名称可省略，用空格分隔。一次最多 100 条。</p>
    ${routeFields({ group })}<label>未写协议时使用<select name="scheme"><option value="http">HTTP</option><option value="https">HTTPS</option><option value="socks5">SOCKS5</option></select></label>
    <label>每行一个 主机:端口 或完整地址<textarea rows="5" name="rows" required spellcheck="false" placeholder="本机 A http://127.0.0.1:7890&#10;本机 B socks5://127.0.0.1:1080"></textarea></label>
    <p>仅支持免认证地址，请勿输入密码或订阅链接。预览只核对格式和重复项，不会连接代理。</p>
    <div id="routePlan" aria-live="polite"></div>`, '预览导入', async (fields) => {
      const args = { text: fields.rows, scheme: fields.scheme, group: fields.group, expires: fields.expires, rev: formRev };
      if (reviewed === JSON.stringify(args)) {
        const r = await send('import', args);
        switchTo('proxy');
        toast(r.message);
        return;
      }
      const plan = await send('previewRoutes', args);
      if (form.rows.value !== args.text || form.scheme.value !== args.scheme || form.group.value !== args.group || form.expires.value !== args.expires) return false;
      const lines = plan.items.map(({ line, status, name, endpoint, first, reason }) => {
        const label = { new: '新增', existing: '库中已有', repeated: `与第 ${first} 行重复`, invalid: '需修改' }[status];
        const detail = reason || [name, endpoint].filter(Boolean).join(' · ');
        return `<li class="${reason ? 'bad' : ''}"><b>第 ${line} 行 · ${label}</b><div>${clean(detail)}</div></li>`;
      });
      $('routePlan').innerHTML = `<p>新增 ${plan.added} 条 · 重复 ${plan.duplicates} 条 · 错误 ${plan.invalid} 条</p>
        <ul class="review-list">${lines.join('')}</ul>`;
      if (plan.invalid) $('warning').textContent = '请修改第 ' + plan.items.filter((i) => i.reason).map((i) => i.line).join('、') + ' 行，整批尚未保存';
      else if (!plan.added) $('warning').textContent = '全部地址已存在，无需导入';
      else {
        reviewed = JSON.stringify(args);
        submit.textContent = `确认导入 ${plan.added} 条`;
      }
      $('modal').scrollTop = $('modal').scrollHeight;
      return false;
    });
  const form = $('edit');
  const submit = form.querySelector('[type=submit]');
  for (const input of [form.rows, form.scheme, form.group, form.expires]) input.oninput = () => {
    reviewed = undefined;
    $('routePlan').replaceChildren();
    $('warning').textContent = '';
    submit.textContent = '预览导入';
  };
}
async function action(op, id) {
  const p = profiles.get(id),
    route = routeMap.get(id);
  const ids = id ? [id] : [...picked];
  const target = ids.map((k) => profiles.get(k)).filter(Boolean);
  const t = state.templates.find((t) => t.id === id);
  switch (op) {
    case 'tab':
      return switchTo(id);
    case 'reset':
      return switchTo(tab);
    case 'arrange': {
      const opened = target.filter((p) => p.running);
      return dialog('排列窗口', `<p>主屏工作区 · ${opened.length} 个运行中的窗口。仅排列本次启动且可以确认归属的窗口。遇到弹窗会跳过。</p>
        <label>布局<select name="layout"><option value="grid">网格</option><option value="columns">左右并排</option><option value="rows">上下排列</option></select></label>`,
        '排列窗口', ({ layout }) => change(op, { rev: formRev, ids: opened.map((p) => p.id), layout }));
    }
    case 'selectWorkspace':
      picked.clear();
      for (const p of state.profiles) if (!p.archived && p.group === group) picked.add(p.id);
      return drawRows();
    case 'clear':
      picked.clear();
      return drawRows();
    case 'next':
    case 'prev':
      page += op === 'next' ? 1 : -1;
      drawRows();
      return $('toolbar').scrollIntoView({ block: 'start' });
    case 'refresh':
      return change('state');
    case 'new':
      return profileForm({ ...defaults[0], name: '', group: group || '未分组' });
    case 'template':
      return id === 'pair' ? profileForm(defaults[0], 'pair') : profileForm(t || defaults[Number(id)]);
    case 'newTemplate':
      return profileForm({ ...defaults[0], name: '' }, op);
    case 'editTemplate':
      return profileForm(t, op);
    case 'saveTemplate':
    case 'edit':
    case 'copy':
      return profileForm(p, op);
    case 'dropTemplate':
      return dialog(
        '删除模板',
        `<p>删除「${clean(t.name)}」后，已创建的环境仍然保留。</p>`,
        '确认删除',
        () => change(op, { id, rev: formRev }),
      );
    case 'start': {
      const list = target.filter((p) => !p.running).map((p) => p.id);
      if (list.length === 1) return start(list);
      if (list.length > 10) throw Error('单次最多启动 10 个环境，请分批选择');
      return dialog(
        '批量启动',
        `<p>即将分批启动 ${list.length} 个浏览器环境，每批最多 3 个。单个环境检查失败时，其余环境仍会继续启动。</p>`,
        '确认启动',
        async () => {
          $('modal').close();
          await start(list);
        },
      );
    }
    case 'dismiss':
      return dialog(
        '请求关闭弹窗',
        `<p>只对「${clean(p.name)}」刚才阻塞操作的弹窗发送关闭请求。请确认弹窗中没有需要保留的输入。若弹窗已变更或超过一分钟，请重新定位窗口。</p><p>处理后可自行重试原操作。</p>`,
        '确认关闭弹窗', () => change(op, { ids, rev: formRev }),
      );
    case 'focus':
      return change('focus', { ids });
    case 'close': {
      const opened = target.filter((p) => p.running);
      return dialog(
        '关闭工作窗口',
        `<p>向 ${opened.length} 个环境发送正常关闭请求，请先保存未提交的内容。</p>
        <p>${opened.map((x) => clean(x.name)).join('、')}</p><p>若系统无法定位窗口，或浏览器要求确认，请在浏览器中手动关闭。</p>`,
        '请求关闭',
        () => change(op, { ids: opened.map((x) => x.id), rev: formRev }),
      );
    }
    case 'archive':
      return dialog(
        '归档环境',
        `<p>将 ${ids.length} 个环境移至归档。资料会保留在本机，可随时恢复。</p>`,
        '归档',
        () => change(op, { ids, rev: formRev }),
      );
    case 'restore':
      return change(op, { ids });
    case 'batchEdit':
      return batchForm(target);
    case 'bind':
      return dialog(
        '更换网络',
        `<p>${target.map((x) => clean(x.name)).join('、')}</p>
      <label>改用线路<select name="route"><option value="unset" selected>请选择</option>${routeChoices('unset')}</select></label><p>浏览器资料保持原位。跟随系统可能允许直连，变更将在下次启动时生效。</p>`,
        '应用更改',
        (fields) => {
          if (fields.route === 'unset') throw Error('请选择线路');
          return change('bind', { ids, rev: formRev, ...fields });
        },
      );
    case 'discoverLocal': {
      const { endpoints } = await send('discoverLocal');
      const known = new Set(state.routes.map((r) => r.endpoint));
      const fresh = endpoints.filter((endpoint) => !known.has(endpoint));
      if (!fresh.length)
        return dialog('从本机导入', endpoints.length
          ? '<p>已配置的本机代理都在代理库中。</p>'
          : '<p>未找到可导入的回环代理。请在代理客户端查看本地端口，然后手动添加。不会扫描端口或读取订阅。</p>');
      return dialog(
        '从本机导入',
        `<p>从系统和环境变量读取到以下本机地址。请核对协议和端口，确认后才会保存。此操作不会修改系统设置或联网。</p>
        <div class="pool-list">${fresh.map((endpoint, i) => `<label><input type="checkbox" name="local${i}" checked><span>${clean(endpoint)}</span></label>`).join('')}</div>
        <p>系统中的 SOCKS 按 SOCKS5 导入。添加后可在代理库检查线路。</p>`,
        '导入所选',
        async (fields) => {
          const rows = fresh.filter((_, i) => fields['local' + i]).map((endpoint) => ({ endpoint, name: '本机 · ' + endpoint }));
          if (!rows.length) throw Error('请选择要导入的地址');
          const result = await send('import', { rev: formRev, rows });
          switchTo('proxy');
          toast(result.message);
        },
      );
    }
    case 'otherRecovery': return previewRecovery(id);
    case 'previewRecovery':
      return previewRecovery();
    case 'clearRecovery':
      return dialog('清除撤销记录', '<p>清除后无法再撤销或重做任何历史修改。当前环境保持不变，磁盘上的上一版配置可能仍包含历史值。</p>',
        '确认清除', () => change('clearRecovery', { rev: formRev }));
    case 'import':
      return importRoutes();
    case 'editRoute':
      return dialog(
        '编辑代理',
        `<p>${(refs.get(id) || []).length} 个关联环境将使用更新后的线路。修改前请关闭关联窗口。</p>
      <label>名称<input name="name" maxlength="64" required value="${clean(route.name)}"></label>
      ${routeFields(route)}<div class="pool-list"><label><input type="checkbox" name="disabled" ${route.disabled ? 'checked' : ''}>停用此代理</label></div>
      <label>代理地址<input name="endpoint" required value="${clean(route.endpoint)}" spellcheck="false"></label><p>仅支持免认证端点，请勿填入账号和密码。</p>`,
        '保存修改',
        (fields) => change(op, { id, rev: formRev, ...fields, disabled: fields.disabled === 'on' }),
      );
    case 'drop':
      return dialog('移除代理', `<p>从本机代理库移除「${clean(route.name)}」。</p>`, '确认移除', () =>
        change('dropRoute', { id, rev: formRev }),
      );
    case 'used': {
      const using = refs.get(id) || [];
      return dialog(
        '关联环境',
        `<p>${clean(route.endpoint)}</p>` +
          (using
            .map((x) => `<p>${clean(x.name)} · ${clean(x.group)}${x.archived ? '（已归档）' : ''}</p>`)
            .join('') || '<p>这条线路暂未绑定环境。</p>') +
          '<p>要移除已绑定的代理，请先为所有关联环境更换线路。</p>',
      );
    }
    case 'check':
    case 'checkAll':
      return checkRoutes((id ? [route] : state.routes).filter(available));
    case 'routePolicy': return bulkRoutes();
    case 'monitor': return periodicChecks();
    case 'verify':
      return dialog(
        '验证公网出口',
        `<p>通过「${clean(route.name)}」向 api.ipify.org 发送一次 HTTPS 请求。第三方服务会收到该线路的公网 IP。</p><p>此结果仅代表本次代理请求，不代表浏览器所有流量都使用此出口。</p>`,
        '确认验证',
        async () => {
          const ok = await probe(route, true);
          drawRows();
          toast(results.get(id).text, !ok);
        },
      );
    case 'verifyPage': {
      const routes = currentPage.filter(available);
      return dialog(
        '验证本页出口',
        `<p>即将通过当前页的 ${routes.length} 条线路分别访问 api.ipify.org。该服务会看到各线路的公网 IP。结果仅在本页面保留。</p><p>这次验证会覆盖所选线路上次的检查结果。相同出口不代表同一台设备。</p>`,
        '确认验证',
        async () => {
          $('modal').close();
          await checkRoutes(routes, true);
        },
      );
    }
    case 'networkGuard': {
      const enabled = !state.requireExit;
      return dialog(
        enabled ? '开启启动网络保护' : '关闭启动网络保护',
        enabled
          ? '<p>每次启动环境前会通过指定代理访问 api.ipify.org，向该服务披露出口 IP。未绑定或验证失败的环境将无法启动。设置在本机重启后继续生效。</p>'
          : '<p>关闭后允许跟随系统网络。已绑定的代理仍会执行基础检查，端口连通不代表代理能访问网站。</p>',
        enabled ? '同意并开启' : '确认关闭',
        () => change(op, { enabled, rev: formRev }),
      );
    }
    case 'browserTrust': {
      const info = await send('browserTrust');
      if (info.pinned) return dialog('文件校验值一致', '<p>Chromium 文件与本机指定的 SHA-256 一致。此模式没有核验发布者签名。</p>');
      return dialog('浏览器签名有效', `<p>${clean(info.name)} ${clean(info.version)}</p><p>发布者 · ${clean(info.publisher)}</p><p>已核验当前浏览器可执行文件。网站仍可能根据登录行为和网络要求额外验证。</p>`);
    }
    case 'browser':
      return change(op, { choice: $('choice').value });
    case 'exportConfig':
      return dialog(
        '导出配置',
        `<p>导出的 JSON 明文包含环境名称、标签、代理地址和启动页网址，请勿随意转发。浏览器资料与登录状态将保留在本机。</p>`,
        '确认导出',
        saveFile,
      );
    case 'importConfig':
      $('configFile').value = '';
      return $('configFile').click();
  }
}
async function run(fn) {
  if (busy) return;
  busy = true;
  uiEpoch++;
  document.querySelector('main').setAttribute('aria-busy', 'true');
  const delayed = setTimeout(() => {
    if ($('progress').hidden) progress('操作处理中…');
  }, 350);
  try {
    await fn();
  } catch (e) {
    if ($('modal').open) $('warning').textContent = errorMessage(e);
    else toast(errorMessage(e), true);
  } finally {
    busy = false;
    clearTimeout(delayed);
    progress();
    $('stopChecks').hidden = true;
    $('stopChecks').onclick = null;
    document.querySelector('main').removeAttribute('aria-busy');
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-op]');
  if (!b || busy) return;
  const { op, id } = b.dataset;
  if (op === 'cancel') return $('modal').close();
  if (state) run(() => action(op, id));
});
$('configFile').onchange = (e) => {
  const file = e.target.files?.[0];
  if (file) run(() => openFile(file));
};
$('edit').onsubmit = (e) => {
  e.preventDefault();
  if (!editAction) return;
  run(async () => {
    const fn = editAction;
    const submit = $('edit').querySelector('[type=submit]');
    submit.disabled = true;
    $('warning').textContent = '';
    try {
      if (await fn(Object.fromEntries(new FormData($('edit')))) === false) return;
      if (fn === editAction && $('modal').open) $('modal').close();
    } finally {
      submit.disabled = false;
    }
  });
};
$('modal').addEventListener('cancel', (e) => {
  if (busy) e.preventDefault();
});
$('modal').addEventListener('close', () => {
  if (!$('modal').open) {
    editAction = null;
    $('edit').replaceChildren();
  }
});
document.addEventListener('visibilitychange', refresh);
refresh();
setInterval(refresh, 5000);
