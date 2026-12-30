import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { lighthouseTarget, lighthouseArgs, validateLighthouseReport } from './audit-lighthouse-contract.mjs';
import { expectedHostedChrome, requireHostedChromeFiles, readHostedSandboxProof, validateHostedLighthouseBrowser } from './audit-hosted-chrome-contract.mjs';

// This entry is the dedicated hosted workflow candidate. It uses normal
// Chromium sandbox settings; a successful score alone does not establish
// sandbox/egress admission, and it must never be run in the shared local lane.

const url = lighthouseTarget(process.argv[2] ?? 'http://127.0.0.1:8080/');
const expectedChrome = expectedHostedChrome(process.env);
requireHostedChromeFiles(expectedChrome);
assert.ok(process.env.AUDIT_ARTIFACT_DIR, 'hosted browser artifact directory required for sandbox evidence');
const sandboxPath = join(process.env.AUDIT_ARTIFACT_DIR, 'chrome-sandbox.json');
readHostedSandboxProof(sandboxPath, expectedChrome);
const dir = process.env.LH_ARTIFACT_DIR ?? 'audit-results/lighthouse';
const runs = Number(process.env.LH_RUNS ?? 3);
assert.ok(Number.isInteger(runs) && runs >= 1 && runs <= 5, 'LH_RUNS must be 1–5');
mkdirSync(dir, { recursive: true });
const metrics = ['first-contentful-paint', 'largest-contentful-paint', 'speed-index', 'total-blocking-time', 'cumulative-layout-shift'];
const categories = ['performance', 'accessibility', 'best-practices', 'seo'];
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const output = {};
let passed = true;
for (const mode of ['mobile', 'desktop']) {
  const samples = [];
  for (let i = 1; i <= runs; i++) {
    const file = join(dir, `${mode}-${i}`);
    const result = spawnSync(process.execPath, lighthouseArgs(url, mode, file),
      { stdio: 'inherit', env: process.env });
    assert.equal(result.status, 0, `${mode} Lighthouse run ${i}`);
    const report = validateLighthouseReport(
      JSON.parse(readFileSync(file + '.report.json', 'utf8')), url);
    validateHostedLighthouseBrowser(report, expectedChrome);
    const scores = Object.fromEntries(categories.map(id => {
      const score = report.categories[id]?.score;
      assert.equal(typeof score, 'number', `${id} score unavailable`);
      return [id, Math.round(score * 100)];
    }));
    const values = Object.fromEntries(metrics.map(id => {
      const value = report.audits[id]?.numericValue;
      assert.equal(typeof value, 'number', `${id} metric unavailable`);
      return [id, value];
    }));
    samples.push({ scores, metrics: values, warnings: report.runWarnings ?? [], lighthouseVersion: report.lighthouseVersion, chromeVersion: expectedChrome.version, hostUserAgent: report.environment.hostUserAgent });
    console.log(mode, i, JSON.stringify(samples.at(-1)));
  }
  const scores = Object.fromEntries(categories.map(id => [id, median(samples.map(row => row.scores[id]))]));
  const values = Object.fromEntries(metrics.map(id => [id, median(samples.map(row => row.metrics[id]))]));
  // Guard medians against timing variation; categorical regressions fail any run.
  const checks = {
    performance: scores.performance >= 95 && samples.every(s => s.scores.performance >= 90),
    accessibility: samples.every(s => s.scores.accessibility === 100),
    bestPractices: samples.every(s => s.scores['best-practices'] === 100),
    seo: samples.every(s => s.scores.seo === 100),
    lcp: values['largest-contentful-paint'] <= 2500,
    tbt: values['total-blocking-time'] <= 200,
    cls: values['cumulative-layout-shift'] <= 0.1,
  };
  output[mode] = { scores, metrics: values, checks, samples };
  if (!Object.values(checks).every(Boolean)) passed = false;
}
writeFileSync(join(dir, 'summary.json'), JSON.stringify({ url, passed, ...output }, null, 2) + '\n');
console.log(JSON.stringify({ passed, ...output }, null, 2));
if (!passed) process.exitCode = 1;
