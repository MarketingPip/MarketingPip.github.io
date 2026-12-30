import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { auditTarget, guardAuditRequest } from './audit-browser-contract.mjs';
import { expectedHostedChrome, requireHostedChromeFiles, observeHostedSandbox, requireNewHostedProofPath, writeHostedSandboxProof } from './audit-hosted-chrome-contract.mjs';

const url = auditTarget(process.argv[2] || process.env.AUDIT_URL || 'http://127.0.0.1:8080/');
const artifactDir = process.env.AUDIT_ARTIFACT_DIR;
const onlyCase = process.env.AUDIT_CASE;
const expectedChrome = expectedHostedChrome(process.env);
requireHostedChromeFiles(expectedChrome);
assert.ok(artifactDir, 'hosted browser artifact directory required for sandbox evidence');
const sandboxPath = path.join(artifactDir, 'chrome-sandbox.json');
requireNewHostedProofPath(sandboxPath);
const browser = await chromium.launch({
  channel: 'chrome',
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

async function load(page, target = url.href) {
  const response = await page.goto(target, { waitUntil: 'load' });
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
  assert.notEqual(dimensions.bg, 'rgba(0, 0, 0, 0)', 'body must have first-paint background');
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
  const sandboxProof = await observeHostedSandbox(browser, expectedChrome);
  const { nonce: _nonce, ...loggedProof } = sandboxProof;
  console.log('Hosted Chrome sandbox: ' + JSON.stringify(loggedProof));
  await mkdir(artifactDir, { recursive: true });
  await writeHostedSandboxProof(sandboxPath, sandboxProof, expectedChrome);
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
    const cdp = await page.context().newCDPSession(page);
    const events = [];
    if (process.env.AUDIT_CPU_RATE) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.AUDIT_CPU_RATE) });
    cdp.on('Tracing.dataCollected', event => events.push(...event.value));
    const tracingFinished = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.start', {
      categories: 'devtools.timeline,loading,blink.user_timing,disabled-by-default-devtools.screenshot',
      options: 'record-as-much-as-possible',
    });

    const response = await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    assert.ok(response?.ok());
    const normalize = family => family.replace(/["']/g, '');
    const faces = await page.evaluate(() => {
      const collect = rules => [...rules].flatMap(rule => rule.type === CSSRule.FONT_FACE_RULE
        ? [{ family: rule.style.getPropertyValue('font-family'), style: rule.style.getPropertyValue('font-style') || 'normal', display: rule.style.getPropertyValue('font-display'),
             src: rule.style.getPropertyValue('src') }]
        : rule.cssRules ? collect(rule.cssRules) : []);
      return [...document.styleSheets].flatMap(sheet => collect(sheet.cssRules));
    });
    assert.equal(faces.length, 3, 'exactly three embedded WOFF2 faces');
    assert.deepEqual(faces.map(face => normalize(face.family) + ' ' + face.style).sort(),
      ['JVV Editorial Serif italic', 'JVV Editorial Serif normal', 'JVV Site Sans normal']);
    for (const face of faces) {
      // d09GMg is the base64 prefix of the WOFF2 signature, "wOF2".
      assert.match(face.src, /data:(?:font\/woff2|application\/font-woff2|application\/octet-stream);base64,d09GMg/i);
      assert.doesNotMatch(face.src, /https?:\/\//i, 'no network font source');
      assert.equal(face.display, 'block', 'embedded font rendering strategy');
    }
    assert.equal(await page.locator('link[rel="preload"][as="font"]').count(), 0, 'no redundant font preloads');
    await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0);
    await checkLayout(page);
    const measure = () => page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('h1'));
      const rects = [...range.getClientRects()].map(rect => [rect.x, rect.y, rect.width, rect.height]);
      const hero = document.querySelector('h1').getBoundingClientRect();
      return { rects, hero: [hero.x, hero.y, hero.width, hero.height] };
    });
    const before = await measure();
    await page.waitForLoadState('load');
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const after = await measure();
    const loadedFaces = await page.evaluate(() => [...document.fonts].map(face => ({
      family: face.family, style: face.style, status: face.status,
    })));
    assert.deepEqual(loadedFaces.map(face => normalize(face.family) + ' ' + face.style + ' ' + face.status).sort(),
      ['JVV Editorial Serif italic loaded', 'JVV Editorial Serif normal loaded', 'JVV Site Sans normal loaded'],
      'all embedded faces actually loaded, including italic');

    // Inspect the fonts Chromium actually rendered, rather than trusting only
    // the CSS family names or a FontFaceSet.check() fallback result.
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    for (const [selector, family] of [['main h1', 'JVV Editorial Serif'], ['main h1 span', 'JVV Editorial Serif'], ['main p', 'JVV Site Sans']]) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      assert.ok(nodeId, 'rendered text node: ' + selector);
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      assert.ok(fonts.some(font => font.isCustomFont && font.glyphCount > 0 && font.familyName.includes(family)),
        selector + ' must use actual embedded ' + family + ': ' + JSON.stringify(fonts));
    }
    assert.equal(await page.locator('main h1 span').evaluate(el => getComputedStyle(el).fontStyle), 'italic');
    // The historical root HTML explicitly assigned Playfair Display to h1/h2/h3 and .serif.
    for (const [selector, family] of [['.hero-title', 'JVV Editorial Serif'], ['.hero-title .serif', 'JVV Editorial Serif'], ['#projects h2', 'JVV Editorial Serif'], ['.project-title', 'JVV Editorial Serif'], ['.glass-nav .serif', 'JVV Editorial Serif']]) {
      assert.ok((await page.locator(selector).first().evaluate(el => getComputedStyle(el).fontFamily)).includes(family), selector + ' typography role');
    }
    const fcpMs = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0].startTime);

    // Capture the settled compositor frame while tracing is still active.
    // The first frame is taken from Chromium's real FCP filmstrip, not a
    // Playwright screenshot several event-loop turns after the paint.
    await page.evaluate(() => performance.mark('audit-settled'));
    const settled = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await cdp.send('Tracing.end');
    await tracingFinished;
    const fcp = events.find(event => event.name === 'firstContentfulPaint');
    assert.ok(fcp, 'trace must contain a firstContentfulPaint event');
    const frames = events.filter(event => event.name === 'Screenshot' && event.ts >= fcp.ts && event.args?.snapshot);
    const settledMark = events.find(event => event.name === 'audit-settled');
    assert.ok(settledMark, 'trace must contain settled marker');
    assert.ok(frames.length >= 2 && frames.at(-1).ts >= settledMark.ts,
      'trace must capture both contentful and settled frames');
    assert.ok(frames[0].ts - fcp.ts <= 20_000, 'first captured frame must be within 20ms of FCP; otherwise coverage is incomplete');

    const firstFrame = frames[0].args.snapshot;
    const finalFrame = frames.at(-1).args.snapshot;
    if (artifactDir) {
      await mkdir(artifactDir, { recursive: true });
      await writeFile(path.join(artifactDir, 'first-contentful-paint.jpg'), Buffer.from(firstFrame, 'base64'));
      await writeFile(path.join(artifactDir, 'first-paint-settled.jpg'), Buffer.from(finalFrame, 'base64'));
      await writeFile(path.join(artifactDir, 'first-paint-settled.png'), Buffer.from(settled.data, 'base64'));
      // Preserve the timestamped filmstrip without huge base64 trace events.
      for (const [i, frame] of frames.entries()) {
        await writeFile(path.join(artifactDir, 'filmstrip-' + String(i).padStart(2, '0') + '.jpg'),
          Buffer.from(frame.args.snapshot, 'base64'));
      }
      await writeFile(path.join(artifactDir, 'filmstrip.json'), JSON.stringify({
        fcpMs, fcpTraceTimestamp: fcp.ts, settledTimestamp: settledMark.ts,
        frames: frames.map((frame, i) => ({
          file: 'filmstrip-' + String(i).padStart(2, '0') + '.jpg',
          timestamp: frame.ts,
          sameAsSettled: frame.args.snapshot === finalFrame,
        })),
      }, null, 2) + '\n');
    }
    await cdp.detach();

    // Trace screenshot encodings are identical for unchanged compositor pixels.
    // If an encoder differs, compare decoded pixels at the same filmstrip size
    // before reporting a visible change.
    const differentFrames = [...new Set(frames.map(frame => frame.args.snapshot).filter(data => data !== finalFrame))];
    if (differentFrames.length) {
      const compare = await page.evaluate(async ({ differentFrames, finalFrame }) => {
        const decode = async data => {
          const bitmap = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + data)).blob());
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width; canvas.height = bitmap.height;
          const context = canvas.getContext('2d');
          context.drawImage(bitmap, 0, 0);
          return { width: canvas.width, height: canvas.height, pixels: context.getImageData(0, 0, canvas.width, canvas.height).data };
        };
        const final = await decode(finalFrame);
        const changes = [];
        for (const frame of differentFrames) {
          const initial = await decode(frame);
          if (initial.width !== final.width || initial.height !== final.height) { changes.push(-1); continue; }
          let diff = 0;
          for (let i = 0; i < final.pixels.length; i += 4) {
            if (initial.pixels[i] !== final.pixels[i] || initial.pixels[i+1] !== final.pixels[i+1] || initial.pixels[i+2] !== final.pixels[i+2]) diff++;
          }
          changes.push(diff);
        }
        return changes;
      }, { differentFrames, finalFrame });
      assert.ok(compare.every(diff => diff === 0), 'contentful-to-settled filmstrip changed pixels: ' + compare.join(', '));
    }
    assert.deepEqual(after, before, 'hero text geometry stays identical from first contentful paint through settled rendering');
    console.log('FCP filmstrip: ' + frames.length + ' frames, pixel-identical; FCP ' + Math.round(fcpMs) + ' ms');
  });

  const projectPages = [
    { slug: 'code-runner-web-component', title: 'Code Runner Web Component', repo: 'Code-Runner-Web-Component' },
    { slug: 'termino-js', title: 'Termino.js', repo: 'Termino.js' },
    { slug: 'emoji-fallback-js', title: 'Emoji-Fallback.js', repo: 'Emoji-Fallback.js' },
  ];
  const expectedProjectPaths = projectPages.map(project => '/projects/' + project.slug + '/');
  const projectModes = [
    { name: 'mobile', options: { viewport: { width: 390, height: 844 } } },
    { name: 'desktop', options: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile-no-js', options: { viewport: { width: 320, height: 844 }, javaScriptEnabled: false } },
  ];

  for (const project of projectPages) {
    const route = '/projects/' + project.slug + '/';
    for (const mode of projectModes) {
      await test('project-' + project.slug + '-' + mode.name, mode.options, async page => {
        await load(page, new URL(route, url).href);
        assert.equal(new URL(page.url()).pathname, route, 'direct static project URL');
        assert.equal(await page.locator('h1').count(), 1);
        assert.ok((await page.locator('main h1').evaluate(el => getComputedStyle(el).fontFamily)).includes('JVV Editorial Serif'), 'project heading preserves editorial typeface');
        const normalizedTitle = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
        assert.ok(normalizedTitle(await page.locator('main h1').textContent()).includes(normalizedTitle(project.title)),
          'project-specific visible heading: ' + project.title);
        assert.ok(normalizedTitle(await page.title()).includes(normalizedTitle(project.title)), 'project-specific document title');
        assert.equal(await page.locator('link[rel="canonical"]').count(), 1);
        assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://marketingpip.github.io' + route);
        const description = await page.locator('meta[name="description"]').getAttribute('content');
        assert.ok(description?.trim().length >= 50, 'meaningful project description metadata');
        const paragraphs = await page.locator('main p').allTextContents();
        assert.ok(paragraphs.some(text => text.trim().length >= 40), 'real static project body copy');
        await checkLayout(page);
        await checkMotion(page);
        await checkMenu(page, false);

        const repositoryUrl = 'https://github.com/MarketingPipeline/' + project.repo;
        const repo = page.locator('main a[href="' + repositoryUrl + '"]').first();
        assert.ok(await repo.isVisible(), 'verified external repository link: ' + repositoryUrl);
        const target = await repo.getAttribute('target');
        if (target === '_blank') {
          const rel = (await repo.getAttribute('rel') || '').split(/\s+/);
          assert.ok(rel.includes('noopener'), 'safe external new-tab link');
        }
        await screenshot(page, 'project-' + project.slug + '-' + mode.name);
        const back = page.locator('main a[href="/#projects"]').first();
        assert.ok(await back.isVisible(), 'visible return-to-projects link');
        await back.click();
        await page.waitForURL(candidate => candidate.origin === url.origin && candidate.pathname === '/' && candidate.hash === '#projects');
        await page.waitForLoadState('load');
        await page.evaluate(() => document.fonts.ready.then(() => true));
        await checkAnchor(page, 'projects');
        if (project.slug === 'code-runner-web-component') {
          const position = await page.locator('#projects h2').evaluate(el => ({
            top: el.getBoundingClientRect().top,
            navBottom: document.querySelector('.glass-nav').getBoundingClientRect().bottom,
          }));
          assert.ok(position.top >= position.navBottom && position.top <= position.navBottom + 48, 'project heading positioned near fixed header');
          await screenshot(page, 'featured-projects-' + mode.name);
        }
        const homeProjectPaths = await page.locator('#projects a[href^="/projects/"]').evaluateAll(links =>
          [...new Set(links.map(link => new URL(link.href).pathname))]);
        assert.deepEqual(homeProjectPaths.slice(0, 3).sort(), [...expectedProjectPaths].sort(), 'three featured project links on homepage');
        const card = page.locator('#projects a[href="' + route + '"]').first();
        assert.ok(await card.isVisible(), 'home-to-project link remains available');
        assert.ok([null, '_self'].includes(await card.getAttribute('target')), 'internal navigation remains in current tab');
        await card.click();
        await page.waitForURL(candidate => candidate.origin === url.origin && candidate.pathname === route);
        await page.waitForLoadState('load');
        await page.evaluate(() => document.fonts.ready.then(() => true));
        assert.ok(await page.locator('main h1').isVisible());
        await checkLayout(page);
      });
    }
  }

  assert.ok(passes > 0, 'AUDIT_CASE did not match any test');
  console.log('Browser regression checks passed: ' + passes + ' cases.');
} finally {
  await browser.close();
}
