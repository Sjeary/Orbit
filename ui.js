'use strict';
const $ = (id) => document.getElementById(id);
const clean = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icons = {
  env: 'M3 4h18v16H3z M3 9h18 M7 6.5h.1 M10 6.5h.1',
  proxy: 'M4 12a8 8 0 1 1 16 0 8 8 0 1 1-16 0M4 12h16M12 4q-8 8 0 16 8-8 0-16',
  templates: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 17.5h7M17.5 14v7',
  bin: 'M3 4h18v4H3z M5 8v12h14V8 M10 12h4',
  plus: 'M5 12h14M12 5v14',
  play: 'M7 4l12 8-12 8z',
  copy: 'M9 9h11v12H9z M5 15H3V3h11v2',
  dots: 'M5 12h.1 M12 12h.1 M19 12h.1',
  book: 'M3 5q5-2 9 1 4-3 9-1v15q-5-2-9 0-4-2-9 0z M12 6v14',
  check: 'M4 12l5 5 11-11',
  x: 'M5 5l14 14M5 19L19 5',
  refresh: 'M20 11a8 8 0 1 0-2 6 M20 5v6h-6',
};
const icon = (i) =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[i]}"/></svg>`;
const btn = (op, title, kind = '', id = '', symbol = '', disabled = false) =>
  `<button type="button" data-op="${op}" data-id="${clean(id)}" class="${kind}" ${disabled ? 'disabled' : ''}>${symbol ? icon(symbol) : ''}${clean(title)}</button>`;
const option = (value, name, chosen) =>
  `<option value="${clean(value)}" ${value === chosen ? 'selected' : ''}>${clean(name)}</option>`;
const tabs = { env: '工作环境', proxy: '代理库', templates: '启动模板', bin: '归档' };
const templates = [
  {
    name: '空白环境',
    group: '未分组',
    urls: [],
    symbol: 'env',
    info: '打开空白页，按需访问任意网站。可一次创建两个环境，检查同站点的登录数据是否分开。',
  },
  {
    name: 'AI 工作台',
    group: 'AI',
    urls: ['https://chatgpt.com/', 'https://claude.ai/', 'https://gemini.google.com/'],
    symbol: 'templates',
    info: '一起打开 ChatGPT、Claude 和 Gemini，保留每个网站在这个环境中的登录状态。',
  },
  {
    name: '论文阅读',
    group: '科研',
    urls: ['https://arxiv.org/', 'https://scholar.google.com/', 'https://github.com/'],
    symbol: 'book',
    info: '同时打开 arXiv、Google Scholar 和 GitHub，把文献检索和复现实验的网页放在一起。',
  },
];
let token = location.hash.slice(1);
if (token) {
  sessionStorage.setItem('orbit', token);
  history.replaceState(null, '', '/');
} else token = sessionStorage.getItem('orbit');
let state,
  refreshing = false,
  tab = 'env',
  query = '',
  group = '',
  busy = false,
  timer,
  editAction,
  version;
const picked = new Set(),
  results = new Map();
function toast(msg, bad = false) {
  $('notice').textContent = msg;
  $('notice').className = bad ? 'alert' : '';
  $('notice').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($('notice').hidden = true), bad ? 8000 : 3800);
}
async function send(op, fields = {}) {
  const response = await fetch('/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ op, rev: state?.rev, ...fields }),
  }).catch(() => {
    throw Error('管理端已断开，请重新启动 Orbit 并打开新链接');
  });
  const r = await response.json();
  if (!response.ok) throw Error(r.error || '操作失败');
  if (op === 'check') return r;
  if (!state || r.rev >= state.rev) state = r;
  return state;
}
async function refresh(force = false) {
  if (busy || refreshing || $('modal').open) return;
  refreshing = true;
  const before = state;
  try {
    const r = await send('state');
    if (
      !busy &&
      !$('modal').open &&
      (force ||
        $('intro').dataset.disconnected ||
        r.rev !== before?.rev ||
        r.profiles.some((p, i) => p.running !== before?.profiles[i]?.running))
    ) {
      if (!before || before.rev !== r.rev) picked.clear();
      draw();
    }
    if (!busy) $('intro').removeAttribute('data-disconnected');
  } catch (e) {
    $('intro').textContent = e.message;
    $('intro').dataset.disconnected = 'yes';
    if (!state) $('content').innerHTML = '<div class="empty">请使用本次启动时显示的完整链接。</div>';
  } finally {
    refreshing = false;
  }
}
const routeName = (id) =>
  id === '' ? '跟随系统' : state.routes.find((r) => r.id === id)?.name || '缺少线路';
const routeChoices = (id) =>
  option('', '跟随系统网络', id) +
  state.routes.map((r) => option(r.id, r.name + ' · ' + r.endpoint, id)).join('');
const date = (t) =>
  !t
    ? '未启动过'
    : new Date(t).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
const listed = () =>
  state.profiles.filter(
    (p) =>
      p.archived === (tab === 'bin') &&
      (!group || p.group === group) &&
      [p.name, p.group, routeName(p.route), ...p.urls]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
function draw() {
  const active = state.profiles.filter((p) => !p.archived);
  const counts = {
    env: active.length,
    proxy: state.routes.length,
    bin: state.profiles.length - active.length,
  };
  $('nav').innerHTML = Object.entries(tabs)
    .map(
      ([k, v]) =>
        `<button type="button" class="${k === tab ? 'active' : ''}" data-op="tab" data-id="${k}">${icon(k)}${v}<span>${counts[k] ?? ''}</span></button>`,
    )
    .join('');
  $('browser').textContent = state.browser || '未发现浏览器';
  $('browser').className = state.browser ? '' : 'off';
  $('title').textContent = tabs[tab];
  $('intro').textContent = {
    env: `${counts.env} 个环境，${active.filter((p) => p.running).length} 个进程运行中。资料保存在本机。`,
    proxy: '管理你有权使用的代理，同一条线路可以绑定多个环境。',
    templates: '选择一组启动页，创建后可以分别修改。',
    bin: '归档会保留资料和线路绑定，恢复后可继续使用。',
  }[tab];
  $('primary').innerHTML =
    tab === 'env'
      ? btn('tab', '从模板创建', '', 'templates', 'templates') +
        btn('new', '新建环境', 'primary', '', 'plus')
      : tab === 'proxy'
        ? btn('checkAll', '检查全部', '', '', 'check', !counts.proxy) +
          btn('import', '添加代理', 'primary', '', 'plus')
        : '';
  $('hint').textContent = {
    env: '运行状态按浏览器主进程估算。换线前请关闭该环境所有窗口。复制配置只复制启动页、分组和线路，登录数据保持独立。',
    proxy:
      '仅检查 HTTP 端口、HTTPS 的 TLS 连接或 SOCKS5 免认证握手。结果只在本页保留，不代表网站可达或公网出口已验证。',
    templates: '启动页仅在启动环境时访问。创建模板副本不会读取现有浏览器的 Cookie、密码或历史。',
    bin: '归档不释放磁盘空间。原型不提供永久删除操作。',
  }[tab];
  $('toolbar').innerHTML = '';
  $('content').className = tab === 'templates' ? 'grid' : '';
  if (tab === 'templates') {
    $('content').innerHTML = templates
      .map(
        (t, i) =>
          `<article class="card">${icon(t.symbol)}<h3>${t.name}</h3><p>${t.info}</p>${btn('template', '使用模板', '', i, 'plus')}</article>`,
      )
      .join('');
    return;
  }
  if (counts[tab]) {
    const groups = [
      ...new Set(state.profiles.filter((p) => p.archived === (tab === 'bin')).map((p) => p.group)),
    ];
    if (!groups.includes(group)) group = '';
    $('toolbar').innerHTML =
      `<div class="filters"><input id="query" type="search" aria-label="搜索" placeholder="${tab === 'proxy' ? '搜索名称或地址' : '搜索环境、网站或线路'}" value="${clean(query)}">${tab !== 'proxy' ? '<select aria-label="按分组筛选" id="group">' + option('', '全部分组', group) + groups.map((g) => option(g, g, group)).join('') + '</select>' : ''}</div><div class="actions" id="batch"></div>`;
    $('query').oninput = (e) => {
      query = e.target.value;
      picked.clear();
      drawRows();
    };
    if ($('group'))
      $('group').onchange = (e) => {
        group = e.target.value;
        picked.clear();
        drawRows();
      };
    drawRows();
  } else {
    const [h, p, action] = {
      env: [
        '创建第一个工作环境',
        '每个环境都有独立的浏览器资料目录。用相同的启动页创建两个环境，也可以分别登录。',
        btn('template', '设置两个空白环境', 'primary', 'pair', 'plus'),
      ],
      proxy: [
        '添加已有代理',
        '可粘贴多行 HTTP、HTTPS 或 SOCKS5 地址。无需代理时，环境可以跟随系统网络。',
        btn('import', '批量导入', 'primary', '', 'plus'),
      ],
      bin: ['暂无归档环境', '归档后的环境可以在这里恢复。', ''],
    }[tab];
    $('content').innerHTML = `<div class="empty">${icon(tab)}<h2>${h}</h2><p>${p}</p>${action}</div>`;
  }
}
function drawRows() {
  let headers, rows;
  if (tab === 'proxy') {
    headers = '<th>代理名称与地址</th><th>关联环境</th><th>本次检测</th><th>操作</th>';
    rows = state.routes
      .filter((r) => (r.name + ' ' + r.endpoint).toLowerCase().includes(query.toLowerCase()))
      .map((r) => {
        const used = state.profiles.filter((p) => p.route === r.id);
        const result = results.get(r.id);
        return `<tr><td><strong>${clean(r.name)}</strong><small title="${clean(r.endpoint)}">${clean(r.endpoint)}</small></td>
        <td>${btn('used', used.length + ' 个', 'link', r.id)}</td>
        <td>${result ? `<span class="${result.pending ? 'dim' : result.ok ? 'ok' : 'bad'}">${clean(result.text)}</span>` : '<span class="dim">未检测</span>'}</td>
        <td><div class="actions">${btn('check', '检测', '', r.id)}${btn('drop', '移除', 'link danger', r.id, '', !!used.length)}</div></td></tr>`;
      });
  } else {
    const list = listed();
    headers = `<th><input type="checkbox" id="all" aria-label="选择当前结果" ${list.length && picked.size === list.length ? 'checked' : ''}></th><th>环境 / 启动页</th><th>分组</th><th>网络</th><th>状态</th><th>操作</th>`;
    rows = list.map((p) => {
      const label = p.urls.length
        ? new URL(p.urls[0]).hostname + (p.urls.length > 1 ? ' 等 ' + p.urls.length + ' 页' : '')
        : '空白页';
      const actions =
        tab === 'bin'
          ? btn('restore', '恢复', '', p.id)
          : (p.running ? '' : btn('start', '启动', '', p.id, 'play', !state.browser)) +
            btn('edit', '编辑', 'link', p.id, '', p.running) +
            btn('copy', '复制', 'link', p.id) +
            btn('archive', '归档', 'link', p.id, '', p.running);
      return `<tr><td><input class="rowbox" aria-label="选择 ${clean(p.name)}" type="checkbox" value="${p.id}" ${picked.has(p.id) ? 'checked' : ''}></td>
        <td><strong title="${clean(p.name)}">${clean(p.name)}</strong><small>${clean(label)}</small></td>
        <td><span class="pill blue">${clean(p.group)}</span></td><td title="${clean(state.routes.find((r) => r.id === p.route)?.endpoint || '使用系统网络设置')}">${clean(routeName(p.route))}</td>
        <td>${p.running ? '<span class="dot">运行中</span>' : '<span class="dim">' + (p.archived ? '已归档' : '已停止') + '</span>'}<small>${date(p.last)}</small></td><td><div class="actions">${actions}</div></td></tr>`;
    });
    $('batch').innerHTML = picked.size
      ? `<small>已选 ${picked.size} 项</small>` +
        (tab === 'bin'
          ? btn('restore', '恢复')
          : btn('bind', '更换网络') +
            btn('archive', '归档') +
            btn('start', '批量启动', 'primary', '', 'play', !state.browser))
      : btn('refresh', '刷新', 'link', '', 'refresh');
  }
  $('content').innerHTML = rows.length
    ? `<table><thead><tr>${headers}</tr></thead><tbody>${rows.join('')}</tbody></table>`
    : '<div class="empty">没有符合条件的记录</div>';
  if ($('all')) $('all').indeterminate = picked.size > 0 && picked.size < rows.length;
}
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'all') {
    picked.clear();
    if (el.checked) listed().forEach((p) => picked.add(p.id));
    drawRows();
  }
  if (el.matches('.rowbox')) {
    if (el.checked) picked.add(el.value);
    else picked.delete(el.value);
    drawRows();
  }
});

function switchTo(next) {
  tab = next;
  group = '';
  query = '';
  picked.clear();
  draw();
}
function dialog(title, body, submit, handler) {
  version = state.rev;
  editAction = handler;
  $('edit').innerHTML =
    `<div class="top"><h2>${clean(title)}</h2>${btn('cancel', '关闭', 'link')}</div>${body}
    <p id="warning" class="bad" role="alert"></p><div class="foot">${btn('cancel', submit ? '取消' : '知道了')}${submit ? '<button class="primary" type="submit">' + submit + '</button>' : ''}</div>`;
  $('modal').showModal();
}
function profileForm(t, mode = 'new') {
  const existing = mode === 'edit',
    copy = mode === 'copy',
    pair = mode === 'pair';
  const label = copy ? '复制配置' : existing ? '编辑环境' : '新建环境';
  const name = copy ? t.name.slice(0, 43) + ' 副本' : pair ? '测试环境' : t.name;
  const missing = t.route && !state.routes.some((r) => r.id === t.route);
  dialog(
    label,
    `<p>${copy ? '副本会分配新的资料目录，不复制登录状态。' : '每个环境使用单独的浏览器资料目录。'}</p>
    <label>环境名称<input name="name" maxlength="48" required placeholder="例如，个人研究" value="${clean(name)}"></label>
    <div class="pair"><label>分组<input name="group" maxlength="32" value="${clean(t.group)}" list="groups"></label>
    <datalist id="groups">${[...new Set(state.profiles.map((p) => p.group))].map((g) => option(g, g)).join('')}</datalist>
    ${existing ? '' : `<label>创建数量<input type="number" name="count" min="1" max="30" required value="${pair ? 2 : 1}"></label>`}</div>
    <label>网络线路<select name="route">${missing ? '<option value="missing" selected>原线路缺失，请手动选择</option>' : ''}${routeChoices(t.route ?? '')}</select></label>
    <p>跟随系统时，系统设置可能允许直连。要指定代理，请先在代理库添加。</p>
    <label>启动页 <small>每行一个完整网址，留空打开空白页</small><textarea rows="4" name="urls" placeholder="https://example.com/">${clean(t.urls.join('\n'))}</textarea></label>
    <p>启动页按明文保存在本机，请勿粘贴含令牌的私密地址。</p>`,
    existing ? '保存修改' : '创建环境',
    async (fields) => {
      if (fields.route === 'missing') throw Error('请选择线路');
      const response = await send('save', {
        rev: version,
        id: existing ? t.id : undefined,
        ...fields,
        count: Number(fields.count || 1),
        urls: fields.urls
          .split(/\r?\n/)
          .map((x) => x.trim())
          .filter(Boolean),
      });
      switchTo('env');
      toast(response.message);
    },
  );
}
async function change(op, args) {
  const r = await send(op, args);
  picked.clear();
  draw();
  if (r.message) toast(r.message);
}
async function start(ids) {
  const failed = [];
  let count = 0;
  for (const id of ids) {
    const name = state.profiles.find((p) => p.id === id)?.name || '未知环境';
    try {
      await send('start', { ids: [id] });
      count++;
    } catch (e) {
      failed.push(name + ' · ' + e.message);
    }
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
async function probe(id) {
  const r = await send('check', { id }).catch((e) => {
    results.set(id, { ok: false, text: e.message });
    return null;
  });
  if (r?.probe)
    results.set(id, { ok: true, text: r.probe.level.toUpperCase() + ' · ' + r.probe.ms + ' ms' });
}
async function action(op, id) {
  const p = state.profiles.find((p) => p.id === id);
  const ids = id ? [id] : [...picked];
  const route = state.routes.find((r) => r.id === id);
  const target = state.profiles.filter((x) => ids.includes(x.id));
  switch (op) {
    case 'tab':
      return switchTo(id);
    case 'refresh':
      return change('state', {});
    case 'new':
      return profileForm({ ...templates[0], name: '', group: group || '未分组' });
    case 'template':
      return id === 'pair' ? profileForm(templates[0], 'pair') : profileForm(templates[Number(id)]);
    case 'edit':
    case 'copy':
      return profileForm(p, op);
    case 'start': {
      if (ids.length === 1) return start(ids);
      if (ids.length > 10) throw Error('原型单次最多启动 10 个环境，请分批选择');
      return dialog(
        '批量启动',
        `<p>即将依次打开 ${ids.length} 个浏览器环境。单个环境检查失败时，其余环境会继续启动。</p>`,
        '确认启动',
        async () => {
          $('modal').close();
          await start(ids);
        },
      );
    }
    case 'archive':
      return dialog(
        '归档环境',
        `<p>将 ${ids.length} 个环境移至归档。资料会保留在本机，可随时恢复。</p>`,
        '归档',
        () => change(op, { ids, rev: version }),
      );
    case 'restore':
      return change(op, { ids });
    case 'bind':
      return dialog(
        '更换网络',
        `<p>${target.map((x) => clean(x.name)).join('、')}</p>
      <label>改用线路<select name="route"><option value="unset" selected>请选择</option>${routeChoices('unset')}</select></label><p>浏览器资料保持原位。跟随系统可能允许直连，变更将在下次启动时生效。</p>`,
        '应用更改',
        (fields) => {
          if (fields.route === 'unset') throw Error('请选择线路');
          return change('bind', { ids, rev: version, ...fields });
        },
      );
    case 'import':
      return dialog(
        '添加代理',
        `<p>只添加你有权使用的端点。每行填写一项，可在地址前用空格分隔名称。相同地址自动跳过。</p>
      <label>HTTP、HTTPS 或 SOCKS5<textarea rows="6" name="rows" required spellcheck="false" placeholder="本机 A http://127.0.0.1:7890&#10;本机 B socks5://127.0.0.1:1080"></textarea></label>
      <p>示例端口需由你自己的代理软件提供。原型仅支持免认证地址，请勿输入密码或订阅链接。</p>`,
        '导入',
        async (fields) => {
          const rows = fields.rows
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
            .map((line) => {
              const parts = line.split(/\s+/);
              const endpoint = parts.pop();
              return { name: parts.join(' '), endpoint };
            });
          const r = await send('import', { rev: version, rows });
          switchTo('proxy');
          toast(r.message);
        },
      );
    case 'drop':
      return dialog('移除代理', `<p>从本机代理库移除「${clean(route.name)}」。</p>`, '确认移除', () =>
        change('dropRoute', { id, rev: version }),
      );
    case 'used': {
      const refs = state.profiles.filter((x) => x.route === id);
      return dialog(
        '关联环境',
        `<p>${clean(route.endpoint)}</p>` +
          (refs
            .map((x) => `<p>${clean(x.name)} · ${clean(x.group)}${x.archived ? '（已归档）' : ''}</p>`)
            .join('') || '<p>这条线路暂未绑定环境。</p>') +
          '<p>要移除已绑定的代理，请先为所有关联环境更换线路。</p>',
      );
    }
    case 'check':
    case 'checkAll': {
      const routes = id ? [route] : [...state.routes];
      const checks = routes.map((r) => r.id);
      for (const r of routes) results.set(r.id, { pending: true, text: '检查中…' });
      drawRows();
      async function worker() {
        while (checks.length) {
          await probe(checks.shift());
          drawRows();
        }
      }
      await Promise.all(Array.from({ length: Math.min(checks.length, 4) }, worker));
      const ok = routes.filter((r) => results.get(r.id)?.ok).length;
      toast(`${ok} / ${routes.length} 条线路通过基础检查`);
      return;
    }
  }
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-op]');
  if (!b || busy) return;
  const { op, id } = b.dataset;
  if (op === 'cancel') return $('modal').close();
  busy = true;
  try {
    await action(op, id);
  } catch (error) {
    toast(error.message, true);
  } finally {
    busy = false;
  }
});
$('edit').onsubmit = async (e) => {
  e.preventDefault();
  if (busy || !editAction) return;
  busy = true;
  const fn = editAction;
  const submit = $('edit').querySelector('[type=submit]');
  submit.disabled = true;
  try {
    await fn(Object.fromEntries(new FormData($('edit'))));
    if (fn === editAction && $('modal').open) $('modal').close();
  } catch (error) {
    if ($('modal').open) $('warning').textContent = error.message;
    else toast(error.message, true);
  } finally {
    busy = false;
    submit.disabled = false;
  }
};
$('modal').addEventListener('cancel', (e) => {
  if (busy) e.preventDefault();
});
refresh(true);
setInterval(() => {
  if (!document.hidden) refresh();
}, 3500);
