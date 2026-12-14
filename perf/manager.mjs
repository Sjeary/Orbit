import { mkdirSync, mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { cpus, tmpdir, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { strict as assert } from 'node:assert';
import { serve } from '../server.mjs';
import { version } from '../store.mjs';

const {
  values: { output, samples },
} = parseArgs({
  options: {
    output: { type: 'string', default: 'artifacts/manager.json' },
    samples: { type: 'string', default: '40' },
  },
});
const n = Number(samples);
assert.ok(Number.isInteger(n) && n >= 10 && n <= 200, '--samples must be 10..200');
const budgets = { snapshot: 120, find: 30, edit: 250, preview: 400 };
const report = {
  version,
  node: process.version,
  system: process.platform,
  arch: process.arch,
  kernel: release(),
  cpus: cpus().length,
  p95BudgetMs: budgets,
  measuredIterations: n,
  warmups: 5,
  groups: {},
};
const toMs = (x) => Number(x.toFixed(3));
function stats(unsorted) {
  const a = [...unsorted].sort((x, y) => x - y);
  return {
    n: a.length,
    p50: toMs((a[Math.floor((n - 1) / 2)] + a[Math.floor(n / 2)]) / 2),
    p95: a[Math.ceil(n * 0.95) - 1],
    max: a.at(-1),
    ms: unsorted,
  };
}
const missed = [];
for (const size of [100, 1000]) {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-perf-'));
  let app;
  try {
    const first = await serve(dir, { browser: { name: 'Benchmark' } });
    app = first.app;
    let rev = 0;
    async function api(op, fields = {}) {
      const response = await fetch(first.origin + '/api', {
        method: 'POST',
        headers: {
          Origin: first.origin,
          Authorization: 'Bearer ' + new URL(first.url).hash.slice(1),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ op, rev, ...fields }),
      });
      const value = await response.json();
      if (!response.ok) throw Error(value.error);
      rev = value.rev ?? rev;
      return value;
    }
    const profiles = Array.from({ length: size }, (_, i) => ({
      name: '工作环境 ' + String(i + 1).padStart(5, '0'),
      urls: ['https://project.example.org/' + i, 'https://docs.example.org'],
      route: '',
      group: '项目 ' + (i % 12),
      archived: false,
    }));
    const backup = { format: 'orbit-config', version: 1, profiles, templates: [], routes: [] };
    const s = await api('importConfig', { backup });
    assert.equal(s.profiles.length, size);
    const elapsed = { snapshot: [], find: [], edit: [], preview: [] };
    for (let i = -5; i < n; i++) {
      let start = performance.now();
      const list = await api('state');
      const t = performance.now();
      const needle = profiles[size - 1].name.toLowerCase();
      const found = list.profiles.filter((p) =>
        [p.name, p.group, ...p.urls].join(' ').toLowerCase().includes(needle),
      );
      const f = performance.now();
      assert.equal(found.length, 1);
      const a = performance.now();
      const changed = await api('save', { id: s.profiles[0].id, ...profiles[0], group: '测量 ' + i });
      const b = performance.now();
      assert.equal(changed.profiles[0].group, '测量 ' + i);
      const c = performance.now();
      const preview = await api('previewConfig', { backup });
      const d = performance.now();
      assert.equal(preview.summary.profiles, size);
      if (i >= 0) {
        for (const [key, v] of Object.entries({
          snapshot: t - start,
          find: f - t,
          edit: b - a,
          preview: d - c,
        }))
          elapsed[key].push(toMs(v));
      }
    }
    const group = { jsonBytes: statSync(join(dir, 'orbit.json')).size, metrics: {} };
    for (const [key, samples] of Object.entries(elapsed)) {
      const metric = stats(samples);
      group.metrics[key] = metric;
      if (metric.p95 > budgets[key]) missed.push([size, key, metric.p95]);
      console.log(size, key, 'p50', metric.p50, 'p95', metric.p95, 'ms');
    }
    report.groups[size] = group;
  } finally {
    if (app) {
      app.closeAllConnections();
      await new Promise((done) => app.close(done));
    }
    rmSync(dir, { recursive: true, force: true });
  }
}
report.missed = missed;
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
if (missed.length) {
  console.error('Exceeded p95 thresholds', missed);
  process.exitCode = 1;
}
