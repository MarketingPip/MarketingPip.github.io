import assert from 'node:assert/strict';
import { accessSync, constants, realpathSync, lstatSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

export const hostedChromePath = '/opt/google/chrome/chrome';
export const hostedChromeProfile = '/etc/apparmor.d/chrome';

// These environment values identify the workflow's measured system Chrome;
// they are not authority to bypass the local Lighthouse admission hold.
export function expectedHostedChrome(env) {
  assert.equal(env.CHROME_PATH, hostedChromePath, 'expected standard runner Google Chrome executable');
  assert.match(env.AUDIT_CHROME_VERSION ?? '', /^\d+\.\d+\.\d+\.\d+$/, 'exact Chrome version required');
  assert.match(env.AUDIT_SANDBOX_NONCE ?? '', /^[0-9a-f]{64}$/, 'fresh hosted sandbox nonce required');
  assert.match(env.GITHUB_RUN_ID ?? '', /^[1-9]\d*$/, 'hosted run ID required');
  assert.match(env.GITHUB_RUN_ATTEMPT ?? '', /^[1-9]\d*$/, 'hosted run attempt required');
  assert.match(env.GITHUB_SHA ?? '', /^[0-9a-f]{40}$/, 'hosted checkout SHA required');
  return {
    executable: hostedChromePath, version: env.AUDIT_CHROME_VERSION,
    nonce: env.AUDIT_SANDBOX_NONCE, runId: env.GITHUB_RUN_ID,
    runAttempt: env.GITHUB_RUN_ATTEMPT, sha: env.GITHUB_SHA,
  };
}
export function requireHostedChromeFiles(expected) {
  assert.equal(realpathSync(expected.executable), hostedChromePath, 'unexpected Chrome executable target');
  accessSync(expected.executable, constants.X_OK);
  accessSync(hostedChromeProfile, constants.R_OK);
}

export function validateHostedSandbox(proof, expected) {
  // Bind evidence to the current workflow shell, not merely a browser
  // executable/version that can be unchanged between workflow attempts.
  const jobFields = {nonce:/^[0-9a-f]{64}$/, runId:/^[1-9]\d*$/, runAttempt:/^[1-9]\d*$/, sha:/^[0-9a-f]{40}$/};
  for (const [field, pattern] of Object.entries(jobFields)) {
    assert.match(expected[field] ?? '', pattern, 'expected sandbox current-job identity: '+field);
    assert.equal(proof[field], expected[field], 'sandbox evidence current-job identity: '+field);
  }
  assert.equal(proof.executable, expected.executable, 'Chrome executable identity');
  assert.equal(proof.version, expected.version, 'Chrome browser.version identity');
  assert.ok(['Chrome/', 'HeadlessChrome/'].some(prefix => proof.product === prefix+expected.version), 'CDP version identity');
  assert.equal(proof.evaluation, 'You are adequately sandboxed.', 'Chrome sandbox evaluation');
  assert.ok(Array.isArray(proof.rows) && proof.rows.every(row => Array.isArray(row) && row.length === 2), 'sandbox table evidence');
  const rows = new Map(proof.rows);
  assert.equal(rows.size, proof.rows.length, 'duplicate sandbox status rows');
  assert.ok(['Namespace','SUID'].includes(rows.get('Layer 1 Sandbox')), 'Chrome layer 1 sandbox');
  for (const name of ['PID namespaces','Network namespaces','Seccomp-BPF sandbox']) {
    assert.equal(rows.get(name), 'Yes', name);
  }
  return proof;
}

// The new workflow produces exactly one exclusive proof. Never reuse or
// overwrite a path (including a stale or dangling symbolic link).
export function requireNewHostedProofPath(file) {
  try { lstatSync(file); }
  catch (error) { if (error?.code === 'ENOENT') return; throw error; }
  throw new Error('hosted sandbox evidence path already exists');
}
export async function writeHostedSandboxProof(file, proof, expected) {
  validateHostedSandbox(proof, expected);
  await writeFile(file, JSON.stringify(proof, null, 2)+'\n', { flag: 'wx' });
}
export function readHostedSandboxProof(file, expected) {
  assert.ok(lstatSync(file).isFile(), 'hosted sandbox evidence must be a regular file');
  return validateHostedSandbox(JSON.parse(readFileSync(file,'utf8')), expected);
}

// Read the internal pages in the exact Playwright browser that will exercise
// the site. No page controlled by the site supplies this evidence.
export async function observeHostedSandbox(browser, expected) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const denied = [];
  try {
    await context.route(/^https?:\/\//, route => { denied.push(route.request().url()); return route.abort(); });
    await context.routeWebSocket('**/*', socket => { denied.push(socket.url()); socket.close(); });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const { product } = await cdp.send('Browser.getVersion');
    await cdp.detach();
    await page.goto('chrome://sandbox/');
    assert.equal(page.url(), 'chrome://sandbox/');
    await page.waitForFunction(() => Boolean(document.querySelector('#evaluation')?.textContent?.trim()));
    const evaluation = (await page.locator('#evaluation').textContent()).trim();
    const rows = await page.locator('#sandbox-status tr').evaluateAll(elements =>
      elements.map(row => Array.from(row.querySelectorAll('td'), cell => cell.textContent.trim())));
    await page.goto('chrome://version/');
    assert.equal(page.url(), 'chrome://version/');
    await page.waitForFunction(() => Boolean(document.querySelector('#executable_path')?.textContent?.trim()));
    const executable = (await page.locator('#executable_path').textContent()).trim();
    assert.deepEqual(denied, [], 'unexpected network during internal sandbox evidence');
    return validateHostedSandbox({ nonce: expected.nonce, runId: expected.runId, runAttempt: expected.runAttempt, sha: expected.sha, executable, version: browser.version(), product, evaluation, rows }, expected);
  } finally {
    await context.close();
  }
}

export function validateHostedLighthouseBrowser(report, expected) {
  // Chromium reduces its UA to major.0.0.0 in current Lighthouse JSON.
  // Full versions, when exposed, must match exactly. Neither UA nor a prior
  // browser's sandbox table proves this Lighthouse process's sandbox state.
  const major = expected.version.split('.')[0];
  for (const ua of [report.userAgent, report.environment?.hostUserAgent]) {
    assert.equal(typeof ua, 'string', 'Lighthouse host browser identity missing');
    // Capture the entire product token, not a four-part numeric prefix of
    // a five-part or prerelease version. Count malformed/empty tokens too.
    const hits = [...ua.matchAll(/(?:^|[ \t;(])(?:HeadlessChrome|Chrome)\/([^ \t;)]*)/g)];
    assert.equal(hits.length, 1, 'Lighthouse host browser identity ambiguous');
    assert.match(hits[0][1], /^\d+\.\d+\.\d+\.\d+$/, 'Lighthouse host Chrome product version malformed');
    assert.ok([expected.version, major+'.0.0.0'].includes(hits[0][1]), 'Lighthouse host Chrome version mismatch');
  }
  return report;
}
