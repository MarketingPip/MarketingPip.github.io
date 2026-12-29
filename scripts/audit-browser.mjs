import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { auditTarget, guardAuditRequest, installPaintProbe, validatePaintObservation } from './audit-browser-contract.mjs';

const url = auditTarget(process.argv[2] || process.env.AUDIT_URL || 'http://127.0.0.1:8080/');
const artifactDir = process.env.AUDIT_ARTIFACT_DIR;
const onlyCase = process.env.AUDIT_CASE;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
  chromiumSandbox: true,
});
let passes = 0;

async function screenshot(page, name) {
  if (!artifactDir) return;
  await mkdir(artifactDir, { recursive: true });
  await page.screenshot({ path: path.join(artifactDir, name + '.png'), animations: 'disabled', timeout: 15_000 });
}

async function test(name, options, run) {
  if (onlyCase && name !== onlyCase) return;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', ...options, serviceWorkers: 'block' });
  let page;
  let closed = false;
  const denied = new Set();
  const observingPaint = name === 'first-paint-no-font-network-or-swap';
  const errors = new Set();
  const externalRequests = new Set();
  try {
    // Install guards and the observation before any audited document exists.
    await context.route('**/*', route => guardAuditRequest(route, url.origin, {
      deny: reason => denied.add(reason),
      denyFonts: observingPaint,
    }));
    await context.routeWebSocket('**/*', socket => {
      denied.add('unexpected audit WebSocket: ' + socket.url());
      socket.close();
    });
    if (observingPaint) await context.addInitScript(installPaintProbe);
    page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => errors.add('Page error: ' + error.message));
    page.on('console', entry => {
      if (entry.type() === 'error') errors.add('Console: ' + entry.text());
    });
    page.on('response', response => {
      if (response.status() >= 400) errors.add(response.status() + ' ' + response.url());
    });
    page.on('requestfailed', request => errors.add('Request failed: ' + request.url() + ' (' + request.failure()?.errorText + ')'));
    page.on('request', request => {
      const requested = new URL(request.url());
      if (['http:', 'https:'].includes(requested.protocol) && requested.origin !== url.origin) {
        externalRequests.add(request.url());
      }
    });
    await run(page);
    await context.close();
    closed = true;
    assert.deepEqual([...denied], [], 'blocked audit network traffic or route failure');
    assert.deepEqual([...errors], [], 'unexpected browser/network errors');
    assert.deepEqual([...externalRequests], [], 'first-party-only page resources');
    passes++;
    console.log('PASS ' + name);
  } catch (error) {
    try { if (page && !closed) await screenshot(page, 'FAIL-' + name.replace(/[^a-z\d]+/gi, '-')); } catch { /* original error is more useful */ }
    throw new Error(name + ': ' + error.message, { cause: error });
  } finally {
    if (!closed) await context.close();
  }
}

async function load(page) {
  const response = await page.goto(url.href, { waitUntil: 'load' });
  assert.ok(response?.ok(), 'document returned a successful status');
  await page.evaluate(() => document.fonts.ready.then(() => true));
}

async function checkLayout(page) {
  const dimensions = await page.evaluate(() => {
    const h1 = document.querySelector('h1');
    const range = document.createRange();
    range.selectNodeContents(h1);
    const rects = Array.from(range.getClientRects(), r => ({ left: r.left, right: r.right }));
    return {
      viewport: document.documentElement.clientWidth,
      rootWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      h1Text: rects,
      bg: getComputedStyle(document.body).backgroundColor,
      fontSize: parseFloat(getComputedStyle(h1).fontSize),
      mainOpacity: getComputedStyle(document.querySelector('main')).opacity,
      links: document.querySelectorAll('link[rel="stylesheet"]').length,
    };
  });
  assert.ok(dimensions.rootWidth <= dimensions.viewport + 1, 'root horizontal overflow: ' + JSON.stringify(dimensions));
  assert.ok(dimensions.bodyWidth <= dimensions.viewport + 1, 'body horizontal overflow: ' + JSON.stringify(dimensions));
  for (const rect of dimensions.h1Text) {
    assert.ok(rect.left >= -1 && rect.right <= dimensions.viewport + 1, 'hero text is outside viewport: ' + JSON.stringify(rect));
  }
  assert.ok(dimensions.fontSize >= 30, 'hero typography did not apply');
  assert.notEqual(dimensions.bg, 'rgba(0, 0, 0, 0)', 'body must have an observed background');
  assert.equal(dimensions.mainOpacity, '1', 'do not conceal content');
  assert.equal(dimensions.links, 0, 'no external render-blocking stylesheet; production CSS should be inline');
  assert.ok(await page.locator('main h1').isVisible(), 'hero is visible');
}

async function checkMotion(page) {
  const styles = await page.evaluate(() => {
    const el = document.querySelector('#mobile-menu');
    const style = getComputedStyle(el);
    const durationMs = val => Math.max(...val.split(',').map(s => parseFloat(s) * (s.includes('ms') ? 1 : 1000)));
    return {
      scroll: getComputedStyle(document.documentElement).scrollBehavior,
      transition: durationMs(style.transitionDuration),
      animation: durationMs(style.animationDuration),
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  });
  assert.ok(styles.reduced, 'reduced motion media query active');
  assert.equal(styles.scroll, 'auto', 'reduced motion disables smooth scrolling');
  assert.ok(styles.transition <= 1 && styles.animation <= 1, 'reduced motion disables substantial menu animations');
}

async function checkMenu(page, open) {
  await page.waitForFunction(expected => {
    const panel = document.querySelector('#mobile-menu');
    const toggle = document.querySelector('#menu-toggle');
    return panel.open === expected && toggle.getAttribute('aria-expanded') === String(expected);
  }, open);
  const dialog = page.locator('dialog#mobile-menu');
  assert.equal(await dialog.isVisible(), open, 'native dialog visibility');
}

async function checkScrollLock(page, locked) {
  const overflow = await page.evaluate(() => [getComputedStyle(document.body).overflowY, getComputedStyle(document.documentElement).overflowY]);
  assert.equal(overflow.some(value => ['hidden', 'clip'].includes(value)), locked, 'scroll lock state');
}

async function checkAnchor(page, anchor) {
  await page.waitForFunction(id => location.hash === '#' + id, anchor);
  const visibility = await page.locator('#' + anchor).evaluate(el => {
    const rect = el.getBoundingClientRect();
    const nav = document.querySelector('.glass-nav');
    const navBottom = nav?.getBoundingClientRect().bottom || 0;
    return { top: rect.top, bottom: rect.bottom, navBottom, viewport: innerHeight };
  });
  assert.ok(visibility.top >= visibility.navBottom - 1 && visibility.top < visibility.viewport && visibility.bottom > visibility.navBottom,
    'anchor should start below fixed navigation and remain in view: ' + JSON.stringify(visibility));
}

try {
  for (const width of [320, 390, 768, 1440]) {
    await test('layout-' + width, { viewport: { width, height: 844 } }, async page => {
      await load(page);
      await checkLayout(page);
      await checkMotion(page);
      await checkMenu(page, false);
      const toggle = page.locator('#menu-toggle');
      assert.equal(await toggle.isVisible(), width < 768, 'mobile menu breakpoint');
      if (width < 768) assert.equal(await toggle.getAttribute('aria-controls'), 'mobile-menu');
      const projectLinks = page.getByRole('link', { name: 'Projects', exact: true });
      assert.equal(await projectLinks.count(), width >= 768 ? 1 : 0, 'visible desktop navigation');
      await screenshot(page, 'viewport-' + width);
    });
  }

  await test('mobile-dialog-keyboard-close-anchor-and-resize', {}, async page => {
    await load(page);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '#main-view', 'skip link is first keyboard stop');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#main-view');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'main-view', 'skip link moves focus to main');

    const toggle = page.locator('#menu-toggle');
    const dialog = page.locator('dialog#mobile-menu');
    const close = dialog.locator('[data-close-btn]');
    await toggle.click();
    await checkMenu(page, true);
    await checkScrollLock(page, true);
    assert.ok(await close.evaluate(el => el === document.activeElement), 'close button receives initial focus');
    await screenshot(page, 'mobile-menu-open');

    // Native dialogs may briefly focus the browser chrome, represented by BODY
    // in the document. No background link or control may ever receive focus.
    const stops = new Set();
    for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      const focus = await dialog.evaluate(el => {
        const active = document.activeElement;
        return { trapped: el.contains(active) || active === document.body || active === document.documentElement, target: el.contains(active) ? active.textContent.trim() : '' };
      });
      assert.ok(focus.trapped, 'Tab escaped modal dialog');
      if (focus.target) stops.add(focus.target);
    }
    assert.ok(stops.size >= 3, 'menu links were reachable by keyboard');
    await page.keyboard.press('Escape');
    await checkMenu(page, false);
    await checkScrollLock(page, false);
    assert.ok(await toggle.evaluate(el => el === document.activeElement), 'Escape restores menu-trigger focus');

    await toggle.click();
    await checkMenu(page, true);
    await close.click();
    await checkMenu(page, false);
    assert.ok(await toggle.evaluate(el => el === document.activeElement), 'close button restores menu-trigger focus');

    await toggle.click();
    await checkMenu(page, true);
    const projects = dialog.getByRole('link', { name: 'Projects', exact: true });
    assert.equal(await projects.getAttribute('target'), null, 'same-page link must remain in current tab');
    await projects.click();
    await checkMenu(page, false);
    await checkScrollLock(page, false);
    await checkAnchor(page, 'projects');

    await toggle.click();
    await checkMenu(page, true);
    await dialog.getByRole('link', { name: 'About', exact: true }).click();
    await checkMenu(page, false);
    await checkAnchor(page, 'about');

    await toggle.click();
    await checkMenu(page, true);
    await page.setViewportSize({ width: 768, height: 844 });
    await checkMenu(page, false);
    await checkScrollLock(page, false);
    assert.equal(await toggle.isVisible(), false);
    assert.ok(await page.getByRole('link', { name: 'Projects', exact: true }).isVisible(), 'desktop navigation after resize');
    await page.setViewportSize({ width: 700, height: 844 });
    await checkMenu(page, false);
    await toggle.click();
    await checkMenu(page, true);
    await page.mouse.click(20, 100); // Outside the narrower drawer, on its native backdrop.
    await checkMenu(page, false);
    await checkScrollLock(page, false);
    await page.setViewportSize({ width: 390, height: 844 });
    await checkMenu(page, false);
    await toggle.click();
    await checkMenu(page, true);
    await page.keyboard.press('Escape');
    await checkMenu(page, false);
  });

  await test('javascript-disabled-mobile-navigation', { javaScriptEnabled: false }, async page => {
    await load(page);
    await checkLayout(page);
    await checkMenu(page, false);
    assert.equal(await page.locator('#menu-toggle').isVisible(), false, 'hide nonfunctional menu button when scripting is disabled');
    for (const name of ['Projects', 'About', 'GitHub', 'LinkedIn']) {
      assert.ok(await page.getByRole('navigation').getByRole('link', { name, exact: true }).first().isVisible(),
        name + ' remains available in navigation without JavaScript');
    }
    const projects = page.getByRole('navigation').getByRole('link', { name: 'Projects', exact: true }).first();
    await projects.click();
    await checkAnchor(page, 'projects');
    await screenshot(page, 'javascript-disabled-mobile');
  });

  await test('first-paint-no-font-network-or-swap', { viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' }, async page => {
    // The pre-navigation context guard denies fonts before sending them.
    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    assert.ok(response?.ok());
    const faces = await page.evaluate(() => {
      const count = rules => [...rules].reduce((total, rule) => total + (
        rule.type === CSSRule.FONT_FACE_RULE ? 1 : rule.cssRules ? count(rule.cssRules) : 0
      ), 0);
      return [...document.styleSheets].reduce((total, sheet) => total + count(sheet.cssRules), 0);
    });
    assert.equal(faces, 0, 'production typography has no downloadable font-face definitions');
    assert.equal(await page.locator('link[rel="preload"][as="font"]').count(), 0, 'no font preload requests');
    // Original production HTML declared Inter for body and Playfair Display
    // for h1/h2/h3/.serif. Computed family lists confirm the declared cascade,
    // not which physically installed font rendered each glyph.
    const typography = await page.evaluate(() => {
      const family = selector => getComputedStyle(document.querySelector(selector)).fontFamily;
      return { body: family('body'), hero: family('h1'), heroSerif: family('h1 .serif'),
        project: family('#code-runner-title'), section: family('#projects > h2.serif'),
        ordinaryProject: family('#projects .grid h3') };
    });
    const families = stack => stack.split(',').map(name => name.trim().replace(/^["']|["']$/g, ''));
    assert.deepEqual(families(typography.body), ['Inter', 'sans-serif'], 'original body family list');
    for (const name of ['hero', 'heroSerif', 'project', 'section', 'ordinaryProject']) {
      assert.deepEqual(families(typography[name]), ['Playfair Display', 'serif'], 'original heading/serif family list: ' + name);
    }
    const featured = page.getByRole('article', { name: 'Code Runner Web Component', exact: true });
    assert.equal(await featured.count(), 1, 'one semantic featured contribution');
    assert.equal(await featured.getByRole('heading', { name: 'Code Runner Web Component', level: 3 }).count(), 1);
    assert.equal(await featured.getByRole('link', { name: 'Code Runner Web Component' }).getAttribute('href'), 'https://github.com/MarketingPipeline/Code-Runner-Web-Component');
    assert.equal(await featured.getByRole('link', { name: 'Snefru: Learning Programming with C' }).getAttribute('href'), 'https://learningc.org/cover');
    assert.ok(await featured.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'featured contribution fits mobile width');
    await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint', 'paint').length > 0);
    await checkLayout(page);
    let postFcpScreenshot = null;
    if (artifactDir) {
      const cdp = await page.context().newCDPSession(page);
      const captureStartedAt = await page.evaluate(() => performance.now());
      try {
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        const captureCompletedAt = await page.evaluate(() => performance.now());
        await mkdir(artifactDir, { recursive: true });
        await writeFile(path.join(artifactDir, 'post-fcp-diagnostic.png'), Buffer.from(shot.data, 'base64'));
        postFcpScreenshot = { captureStartedAt, captureCompletedAt,
          scope: 'CDP screenshot after FCP polling and layout checks; not the FCP frame' };
      } finally { await cdp.detach(); }
    }
    await page.waitForLoadState('load');
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const report = await page.evaluate(() => window.__portfolioAuditPaint.finish());
    await screenshot(page, 'settled-rendering');
    if (artifactDir) {
      await writeFile(path.join(artifactDir, 'paint-observations.json'), JSON.stringify({ ...report, postFcpScreenshot }, null, 2) + '\n');
    }
    const summary = validatePaintObservation(report);
    if (postFcpScreenshot) {
      assert.ok(postFcpScreenshot.captureStartedAt >= report.fcp
        && postFcpScreenshot.captureCompletedAt >= postFcpScreenshot.captureStartedAt,
        'post-FCP diagnostic screenshot timing');
    }
    console.log('Observed paint timing: ' + JSON.stringify(summary));
  });

  assert.ok(passes > 0, 'AUDIT_CASE did not match any test');
  console.log('Browser regression checks passed: ' + passes + ' cases.');
} finally {
  await browser.close();
}
