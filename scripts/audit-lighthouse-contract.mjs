import assert from 'node:assert/strict';

export const lighthouseVersion = '13.9.1';

// Reuse the browser audit's isolated loopback convention and require the
// literal canonical target with an explicit unprivileged port and current route allowlist. This is target
// validation, NOT browser/network containment.
export function lighthouseTarget(input) {
  assert.equal(typeof input, 'string', 'Lighthouse audit target must be a string');
  const target = new URL(input);
  assert.ok(target.protocol === 'http:' && target.hostname === '127.0.0.1'
    && !target.username && !target.password && target.port && Number(target.port) >= 1024,
    'Lighthouse target must be isolated loopback root or project route');
  const routes = ['/', '/projects/code-runner-web-component/', '/projects/termino-js/', '/projects/emoji-fallback-js/'];
  assert.ok(routes.includes(target.pathname)
    && input === `http://127.0.0.1:${target.port}${target.pathname}`,
    'Lighthouse target must be canonical loopback root or exact project route');
  return target.href;
}

// Fixed argument plan, never interpolate into a shell or accept caller flags.
// A launcher can still have defaults; actual Chrome sandbox state is a
// separately verified runtime requirement.
export function lighthouseArgs(url, mode, file) {
  const target = lighthouseTarget(url);
  assert.ok(['mobile', 'desktop'].includes(mode), 'unknown Lighthouse profile');
  assert.ok(typeof file === 'string' && file.length > 0 && !file.includes('\0'), 'invalid audit output path');
  return [
    'node_modules/lighthouse/cli/index.js', target, '--quiet', '--no-enable-error-reporting',
    '--only-categories=performance,accessibility,best-practices,seo',
    // Lighthouse 13.9.1 forwards this to chrome-launcher 1.2.3, whose
    // Linux defaults otherwise append --disable-setuid-sandbox. Use an
    // explicit small non-sandbox-disabling flag set, never caller flags.
    '--chrome-ignore-default-flags',
    '--chrome-flags=--headless --disable-background-networking --disable-component-update --disable-extensions --disable-sync --no-default-browser-check --no-first-run --metrics-recording-only --disable-default-apps',
    '--output=json', '--output=html', `--output-path=${file}`,
    ...(mode === 'desktop' ? ['--preset=desktop'] : []),
  ];
}

// This revision does not have an independent trusted containment adapter for
// the Lighthouse CLI. The Playwright context route guard cannot automatically
// protect a different process launched by Lighthouse. Local URL prechecks and
// post-run report checks cannot prevent redirects or arbitrary subresource
// traffic. Fail closed before creating artifacts or launching a child; no
// environment variable, CLI switch or caller Boolean is accepted as proof.
export function requireLighthouseLiveAdmission() {
  throw new Error('Lighthouse HOLD: independently verified Chrome sandbox and exact-origin network containment required; no trusted live admission adapter available.');
}

// Validate the document identities reported by the pinned CLI. This is a
// post-run integrity check, never proof that an external request was prevented.
export function validateLighthouseReport(report, expectedUrl) {
  const target = lighthouseTarget(expectedUrl);
  assert.ok(report && typeof report === 'object' && !Array.isArray(report), 'missing Lighthouse report');
  assert.ok(!report.runtimeError, 'Lighthouse runtime error');
  assert.equal(report.lighthouseVersion, lighthouseVersion, 'unexpected Lighthouse version');
  for (const field of ['requestedUrl', 'mainDocumentUrl', 'finalDisplayedUrl']) {
    assert.equal(report[field], target, 'Lighthouse document identity mismatch: ' + field);
  }
  if (Object.hasOwn(report, 'finalUrl')) {
    assert.equal(report.finalUrl, target, 'Lighthouse document identity mismatch: finalUrl');
  }
  return report;
}
