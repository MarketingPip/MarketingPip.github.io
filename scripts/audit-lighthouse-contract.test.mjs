import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  lighthouseTarget, lighthouseArgs, requireLighthouseLiveAdmission, validateLighthouseReport,
  lighthouseVersion,
} from './audit-lighthouse-contract.mjs';

const local = 'http://127.0.0.1:8080/';
test('Lighthouse target is exact canonical loopback root with an explicit unprivileged port', () => {
  assert.equal(lighthouseTarget(local), local);
  assert.equal(lighthouseTarget('http://127.0.0.1:6006/'), 'http://127.0.0.1:6006/');
  for (const target of [
    'https://example.com/', 'http://127.0.0.1.evil.invalid:8080/',
    'http://localhost:8080/', 'http://127.1:8080/', 'http://2130706433:8080/',
    'http://[::1]:8080/', 'https://127.0.0.1:8080/', 'http://127.0.0.1/',
    'http://127.0.0.1:123/', 'http://127.0.0.1:8080/path',
    'http://127.0.0.1:8080/?x=1', 'http://127.0.0.1:8080/#about',
    'http://user@127.0.0.1:8080/', 'http://127.0.0.1:8080',
    'http://127.0.0.1:08080/', ' http://127.0.0.1:8080/',
  ]) assert.throws(() => lighthouseTarget(target), target);
});
test('all three existing project routes are canonical and exact; other paths refuse', () => {
  for (const slug of ['code-runner-web-component', 'termino-js', 'emoji-fallback-js']) {
    const route = local + 'projects/' + slug + '/';
    assert.equal(lighthouseTarget(route), route);
    assert.equal(lighthouseArgs(route, 'desktop', 'output')[1], route);
    for (const suffix of ['?', '#', '?a=1', '#section']) assert.throws(() => lighthouseTarget(route + suffix));
    assert.throws(() => lighthouseTarget(route.slice(0,-1)));
    const report = { lighthouseVersion, requestedUrl: route, mainDocumentUrl: route, finalDisplayedUrl: route };
    assert.equal(validateLighthouseReport(report, route), report);
    assert.throws(() => validateLighthouseReport(report, local), /identity mismatch/);
  }
  assert.throws(() => lighthouseTarget(local + 'projects/unknown/'));
  assert.throws(() => lighthouseTarget(local + 'projects/../'));
});
// URL.search/hash normalize lone delimiters to empty strings; reject the
// exact raw spelling even when the parsed href retains the delimiter.
for (const delimiter of ['?', '#', '?#']) {
  test('Lighthouse target rejects empty URL delimiter ' + delimiter, () => {
    assert.throws(() => lighthouseTarget(local + delimiter), /canonical/);
    assert.throws(() => lighthouseArgs(local + delimiter, 'mobile', 'r'), /canonical/);
  });
}
test('both fixed argument plans retain metrics categories and omit unsafe sandbox-disable flags', () => {
  for (const mode of ['mobile', 'desktop']) {
    const args = lighthouseArgs(local, mode, 'report path/mobile-1');
    assert.equal(args[1], local);
    assert.ok(args.includes('--chrome-ignore-default-flags'));
    const chromeFlags = args.find(x => x.startsWith('--chrome-flags=')).slice('--chrome-flags='.length).split(' ');
    assert.ok(chromeFlags.includes('--headless'));
    assert.ok(chromeFlags.includes('--disable-background-networking'));
    assert.ok(chromeFlags.includes('--no-first-run'));
    assert.equal(chromeFlags.length, 9);
    assert.ok(args.includes('--only-categories=performance,accessibility,best-practices,seo'));
    assert.ok(args.includes('--output-path=report path/mobile-1'));
    assert.equal(args.includes('--preset=desktop'), mode === 'desktop');
    assert.doesNotMatch(args.join(' '), /--no-sandbox|--disable-setuid-sandbox|--disable-dev-shm-usage/);
  }
  assert.throws(() => lighthouseArgs(local, 'other', 'r'));
  assert.throws(() => lighthouseArgs('http://example.com/', 'mobile', 'r'));
});
test('live admission has no caller-supplied Boolean, object or environment bypass', () => {
  for (const input of [undefined, true, {sandbox:true,isolated:true}]) {
    assert.throws(() => requireLighthouseLiveAdmission(input), /Lighthouse HOLD/);
  }
});
const report = () => ({
  lighthouseVersion, requestedUrl: local, mainDocumentUrl: local, finalDisplayedUrl: local,
});
test('synthetic exact report URL identity and pinned tool version are accepted only as report integrity', () => {
  const input = report();
  assert.equal(validateLighthouseReport(input, local), input);
  assert.equal(validateLighthouseReport({...input, finalUrl: local}, local).finalUrl, local);
});
test('report rejects absent, changed or redirected document identities and tool/runtime mismatches', () => {
  for (const field of ['requestedUrl', 'mainDocumentUrl', 'finalDisplayedUrl']) {
    for (const value of [undefined, 'https://example.com/', 'http://127.0.0.1:8081/', local + 'different']) {
      assert.throws(() => validateLighthouseReport({...report(), [field]: value}, local), /identity mismatch/);
    }
  }
  assert.throws(() => validateLighthouseReport({...report(), finalUrl: 'https://example.com/'}, local), /identity mismatch/);
  assert.throws(() => validateLighthouseReport({...report(), lighthouseVersion:'0.0.0'}, local), /unexpected Lighthouse version/);
  assert.throws(() => validateLighthouseReport({...report(), runtimeError:{}}, local), /runtime error/);
});
test('actual CLI entry fails closed before creating artifacts or launching any child', () => {
  // The parent process invokes only this Node source (known unconditional guard).
  // No browser, Lighthouse, HTTP server or dependency is present or launched.
  const cwd = mkdtempSync(join(tmpdir(), 'portfolio-lighthouse-hold-'));
  try {
    const artifact = join(cwd, 'must-not-exist');
    const entry = fileURLToPath(new URL('./audit-lighthouse.mjs', import.meta.url));
    for (const [target, message] of [
      [local, /Lighthouse HOLD/], ['https://example.com/', /isolated loopback root/],
    ]) {
      const result = spawnSync(process.execPath, [entry, target], {
        cwd, encoding:'utf8', env:{...process.env, LH_ARTIFACT_DIR:artifact, LH_EGRESS_VERIFIED:'1', LH_SANDBOX_VERIFIED:'1'},
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, message);
      assert.equal(existsSync(artifact), false);
    }
  } finally { rmSync(cwd, {recursive:true,force:true}); }
});
