import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { identifyPublisher, verifyBrowser } from './trust.mjs';

const chrome = { publisher: 'Google LLC', original: 'chrome.exe', product: 'Google Chrome', version: '150.0.0.1' };
const edge = { publisher: 'Microsoft Corporation', original: 'msedge.exe', product: 'Microsoft Edge', version: '151.0.0.1' };

test('Publisher, signed product, original filename and expected browser must all match', () => {
  assert.equal(identifyPublisher(chrome, 'Chrome').name, 'Chrome');
  assert.equal(identifyPublisher(edge, '指定浏览器').name, 'Edge');
  for (const bogus of [edge, { ...chrome, publisher: 'Fake Google LLC' }, { ...chrome, product: 'Other' },
    { ...chrome, original: 'other.exe' }, { ...chrome, version: '' }, null]) {
    assert.throws(() => identifyPublisher(bogus, 'Chrome'));
  }
});

test('Windows rejects an unsigned executable and a validly signed non-browser', { skip: process.platform !== 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'Orbit QA [验签] '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'chrome.exe');
  writeFileSync(file, 'not an executable');
  await assert.rejects(verifyBrowser({ path: file, name: 'Chrome' }), /签名/);
  await assert.rejects(verifyBrowser({ path: process.execPath, name: '指定浏览器' }), /签名|发布者/);
});

test('Explicit Chromium pin accepts only the approved bytes and detects replacement', { skip: process.platform !== 'win32' }, async (t) => {
  const { createHash } = await import('node:crypto');
  const previous = process.env.ORBIT_CHROMIUM_SHA256;
  const dir = mkdtempSync(join(tmpdir(), 'Orbit pin '));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    if (previous === undefined) delete process.env.ORBIT_CHROMIUM_SHA256;
    else process.env.ORBIT_CHROMIUM_SHA256 = previous;
  });
  const browser = { path: join(dir, 'chrome.exe'), name: 'Chromium' };
  writeFileSync(browser.path, 'fixture only');
  process.env.ORBIT_CHROMIUM_SHA256 = createHash('sha256').update('fixture only').digest('hex');
  const trust = await verifyBrowser(browser);
  assert.equal(trust.pinned, true);
  trust.recheck();
  writeFileSync(browser.path, 'different bytes');
  assert.throws(trust.recheck, /变化/);
  await assert.rejects(verifyBrowser(browser), /校验值/);
});
