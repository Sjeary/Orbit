import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const pkg = JSON.parse(read('package.json'));
assert.equal(JSON.parse(read('package-lock.json')).version, pkg.version, 'Refresh package-lock.json');
assert.ok(read('CHANGELOG.md').includes(pkg.version), 'Missing release notes');
assert.ok(read('docs/requirements.md').includes(pkg.version), 'Mismatch with acceptance baseline');
const scripts = [];
for (const dir of ['', 'scripts', 'e2e', 'perf']) {
  for (const name of readdirSync(join(root, dir))) {
    if (/\.(mjs|js)$/.test(name)) scripts.push(join(dir, name));
  }
}
for (const script of scripts)
  execFileSync(process.execPath, ['--check', resolve(root, script)], { stdio: 'inherit' });
const html = read('index.html');
assert.ok(
  !/<script(?![^>]*\bsrc="\/ui\.js")[^>]*>|<style\b|\son[a-z]+=/i.test(html),
  'Inline executable content not allowed',
);
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
assert.equal(new Set(ids).size, ids.length, 'HTML IDs must be unique');
for (const doc of [
  'README.md',
  ...readdirSync(join(root, 'docs'))
    .filter((x) => x.endsWith('.md'))
    .map((x) => 'docs/' + x),
]) {
  for (const [, link] of read(doc).matchAll(/\]\(([^)]+)\)/g)) {
    if (link.startsWith('https://') || link.startsWith('#')) continue;
    const file = link.split('#')[0];
    assert.ok(existsSync(resolve(root, doc, '..', file)), doc + ' references missing path ' + file);
  }
}
const flow = read('.github/workflows/quality.yml');
for (const [, action] of flow.matchAll(/uses:\s+([^\s]+)/g)) {
  assert.match(action, /^actions\/[a-z-]+@[a-f0-9]{40}$/, 'Pin public action revisions');
}
console.log(
  'PASS',
  pkg.version,
  scripts.length,
  'JavaScript files, documentation links, CSP markup and CI pins',
);
