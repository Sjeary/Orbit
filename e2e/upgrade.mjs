// Run against two extracted local builds using the new runtime. No daily profiles.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const [prior, current] = process.argv.slice(2);
if (!prior || !current) throw Error('Pass previous and current extracted bundle directories');
const load = (dir) => import(pathToFileURL(resolve(dir, 'app', 'store.mjs')));
const old = await load(prior), next = await load(current);
const home = mkdtempSync(join(tmpdir(), 'Orbit-upgrade-'));
const file = join(home, 'orbit.json');
try {
  const legacy = old.openStore(home);
  const added = await legacy({ op: 'import', rev: 0, rows: [{ endpoint: 'http://localhost:7880' }] });
  const saved = await legacy({ op: 'save', rev: added.rev, name: 'QA', count: 2, route: added.routes[0].id, urls: [] });
  const ids = saved.profiles.map((p) => p.id);
  const edited = await legacy({ op: 'batchEdit', rev: saved.rev, ids, group: '项目' });
  const original = readFileSync(file);
  const upgraded = next.openStore(home);
  assert.deepEqual((await upgraded({ op: 'state' })).profiles, edited.profiles);
  const undone = await upgraded({ op: 'recover', rev: edited.rev });
  assert.deepEqual(undone.profiles, saved.profiles);
  await upgraded({ op: 'routePolicy', rev: undone.rev, ids: [added.routes[0].id], disabled: true });
  const snapshot = readFileSync(file + '.before-' + next.version);
  assert.deepEqual(snapshot, original);
  writeFileSync(file, snapshot);
  const rollback = old.openStore(home);
  assert.deepEqual((await rollback({ op: 'state' })).profiles, edited.profiles);
  assert.deepEqual((await rollback({ op: 'recover', rev: edited.rev })).profiles, saved.profiles);
  console.log('PASS upgrade, undo migration and snapshot rollback', old.version, next.version);
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
