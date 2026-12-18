// Run with node perf/soak.mjs [seconds]. Never launch browsers or use the default home.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const seconds = Number(process.argv[2] || 600);
assert.ok(Number.isInteger(seconds) && seconds > 0);
const home = mkdtempSync(join(tmpdir(), 'orbit-soak-'));
let proc, key, origin, writes = 0, reads = 0;
async function boot() {
  proc = spawn(process.execPath, ['server.mjs', '--no-open'], {
    env: { ...process.env, ORBIT_HOME: home }, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [chunk] = await once(proc.stdout, 'data', { signal: AbortSignal.timeout(15000) });
  const match = /(http:\/\/127\.0\.0\.1:\d+)\/#([a-f0-9]{64})/.exec(String(chunk));
  assert.ok(match);
  [, origin, key] = match;
}
async function api(op, fields = {}, token = key, expected = 200) {
  const response = await fetch(origin + '/api', { method: 'POST', headers: { Origin: origin,
    Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, ...fields }), signal: AbortSignal.timeout(12000) });
  assert.equal(response.status, expected);
  if (op === 'state') reads++;
  else writes++;
  return response.json();
}
async function stop() {
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const ended = once(proc, 'exit');
    proc.kill('SIGKILL');
    await ended;
  }
}
try {
  await boot();
  let state = await api('save', { rev: 0, count: 30, name: 'QA', urls: [], route: '' });
  const ids = state.profiles.map((p) => p.id);
  for (let i = 0; i < 12; i++) {
    const prevKey = key, rev = state.rev;
    const inflight = api('batchEdit', { ids, rev, group: 'crash-' + i }).catch(() => null);
    await delay(i % 6);
    await stop();
    const acknowledged = await inflight;
    await boot();
    await api('state', {}, prevKey, 403);
    state = await api('state');
    assert.ok(state.rev === rev || state.rev === rev + 1);
    if (acknowledged) assert.equal(acknowledged.rev, state.rev);
    assert.deepEqual(state.profiles.map((p) => p.id), ids);
    assert.equal(new Set(state.profiles.map((p) => p.group)).size, 1);
  }
  console.log('PASS 12 interrupted writes/restarts, old tokens rejected');
  const start = Date.now();
  let rounds = 0;
  do {
    const group = 'batch-' + (++rounds);
    const rev = state.rev;
    const [edited, ...snapshots] = await Promise.all([api('batchEdit', { ids, rev, group }),
      ...Array.from({ length: 4 }, () => api('state'))]);
    for (const s of snapshots) {
      assert.ok([rev, rev + 1].includes(s.rev));
      assert.equal(new Set(s.profiles.map((p) => p.group)).size, 1);
    }
    const undone = await api('recover', { rev: edited.rev, direction: 'undo' });
    assert.deepEqual(undone.profiles, state.profiles);
    state = await api('recover', { rev: undone.rev, direction: 'redo' });
    assert.deepEqual(state.profiles, edited.profiles);
    assert.ok(state.recovery.undoCount <= 20);
    assert.equal(JSON.parse(readFileSync(join(home, 'orbit.json'))).rev, state.rev);
    if (rounds % 100 === 0) console.log('PASS rounds', rounds);
    await delay(220);
  } while (Date.now() - start < seconds * 1000);
  await stop();
  await boot();
  assert.deepEqual((await api('state')).profiles, state.profiles);
  console.log('PASS', JSON.stringify({ seconds, rounds, writes, reads, rev: state.rev }));
} finally {
  await stop();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
