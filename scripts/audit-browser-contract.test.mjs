import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { auditTarget, guardAuditRequest, installPaintProbe, validatePaintObservation } from './audit-browser-contract.mjs';

const origin = 'http://127.0.0.1:8080';
test('audit target admits only the local root, no live pages, credentials or other protocol', () => {
  assert.equal(auditTarget(origin + '/').origin, origin);
  for (const url of ['https://example.com/', 'http://localhost:8080/', 'https://127.0.0.1:8080/',
    'http://127.0.0.1:8080/other', origin + '/?query=1', origin + '/#section',
    'http://user:password@127.0.0.1:8080/', origin+'/?', origin+'/#', 'http://127.1:8080/', 'http://127.0.0.1:08080/', 'http://127.0.0.1:123/', 'http://127.0.0.1:8080']) assert.throws(() => auditTarget(url));
});

async function routeFixture({url = origin + '/asset.css', method = 'GET', resourceType = 'stylesheet',
  status = 200, denyFonts = false, failFetch = false, failDispose = false} = {}) {
  const trace = [], denied = [];
  const response = { status: () => status, async dispose() {
    trace.push('dispose');
    if (failDispose) throw Error('dispose failed');
  }};
  const route = {
    request: () => ({ url: () => url, method: () => method, resourceType: () => resourceType }),
    async fetch(options) { trace.push(['fetch', options]); if (failFetch) throw Error('fetch failed'); return response; },
    async fulfill(options) { assert.equal(options.response, response); trace.push('fulfill'); },
    async abort() { trace.push('abort'); },
  };
  await guardAuditRequest(route, origin, { deny: reason => denied.push(reason), denyFonts });
  return { trace, denied };
}

test('same-origin GET/HEAD permits only nonredirect route fetch, fulfills and disposes response', async () => {
  for (const method of ['GET', 'HEAD']) {
    assert.deepEqual(await routeFixture({ method }), {
      trace: [['fetch', { maxRedirects: 0, timeout: 10_000 }], 'fulfill', 'dispose'], denied: [],
    });
  }
});
test('outside origin, port, method, embedded credentials and font are denied before fetch', async () => {
  for (const value of [
    { url: 'https://example.com/style.css' }, { url: 'http://127.0.0.1:9999/style.css' },
    { url: 'http://user@127.0.0.1:8080/style.css' }, { method: 'POST' },
    { resourceType: 'font', denyFonts: true }, { url: 'invalid URL' },
  ]) {
    const {trace,denied} = await routeFixture(value);
    assert.deepEqual(trace, ['abort']);
    assert.ok(denied.length >= 1);
  }
});
test('all redirect responses stop without fulfillment or a redirected fetch', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const {trace,denied} = await routeFixture({ status });
    assert.deepEqual(trace, [['fetch', { maxRedirects: 0, timeout: 10_000 }], 'abort', 'dispose']);
    assert.match(denied[0], /redirect/);
  }
});
test('transport and disposal failures fail closed', async () => {
  const failed = await routeFixture({failFetch: true});
  assert.deepEqual(failed.trace, [['fetch', {maxRedirects: 0, timeout: 10_000}], 'abort']);
  assert.match(failed.denied[0], /fetch failed/);
  const disposed = await routeFixture({failDispose: true});
  assert.match(disposed.denied[0], /disposal failed/);
});

const geometry = {
  rects: [[20, 80, 320, 60]], hero: [20, 80, 350, 100],
  fontFamily: 'system-ui', fontSize: 44, color: 'rgb(28, 25, 23)',
  visibility: 'visible', display: 'block', opacity: '1', mainOpacity: '1',
  mainVisibility: 'visible', mainDisplay: 'block', bodyBackground: 'rgb(248, 247, 242)',
};
const frame = (time, value = geometry) => ({ frameTime: time - 0.5, sampledAt: time, geometry: structuredClone(value) });
const report = () => ({ startedAt: 0, fcp: 20, stoppedAt: 38, stopReason: 'finished',
  frames: [frame(5, null), frame(12), frame(24), frame(36)], settled: structuredClone(geometry) });
test('sample admission requires real early and late timestamped geometry and declares diagnostic scope', () => {
  assert.deepEqual(validatePaintObservation(report()), {
    scope: 'bounded rAF geometry/style samples around recorded FCP; not compositor-pixel proof',
    firstHeroSampleAt: 12, fcpAt: 20, lastSampleAt: 36, stoppedAt: 38, sampledFrames: 4,
  });
});
test('missing early frame, no FCP, probe expiration, missing late frame, and unordered timestamps reject', () => {
  const fail = mutate => { const candidate = report(); mutate(candidate); assert.throws(() => validatePaintObservation(candidate)); };
  fail(r => r.frames = [frame(24), frame(36)]);
  fail(r => r.fcp = null);
  fail(r => r.stopReason = 'time-limit');
  fail(r => r.frames = [frame(12)]);
  fail(r => r.frames[2].sampledAt = 4);
  fail(r => r.frames[1].frameTime = 50);
  fail(r => r.stoppedAt = 9000);
});
test('early style/rect shift and hidden or missing later hero reject even if settled is correct', () => {
  const fail = mutate => { const candidate = report(); mutate(candidate); assert.throws(() => validatePaintObservation(candidate)); };
  fail(r => r.frames[1].geometry.fontSize = 40);
  fail(r => r.frames[1].geometry.hero[0] = 22);
  fail(r => r.frames[1].geometry.bodyBackground = 'transparent');
  fail(r => r.frames[1].geometry.mainOpacity = '0');
  fail(r => r.frames[2].geometry = null);
  fail(r => r.frames[2].geometry.visibility = 'hidden');
});

function probeHarness() {
  let now = 0, pending = null, nextId = 0, heroPresent = false, fcp = null;
  const window = {};
  window.top = window;
  const hero = { getBoundingClientRect: () => ({ x:20, y:80, width:350, height:100 }) };
  const main = {}, body = {};
  const styles = new Map([
    [hero, {fontFamily:'system-ui', fontSize:'44px', color:'rgb(28, 25, 23)', visibility:'visible', display:'block', opacity:'1'}],
    [main, {visibility:'visible', display:'block', opacity:'1'}],
    [body, {backgroundColor:'rgb(248, 247, 242)'}],
  ]);
  const scope = {
    window, structuredClone, Object, parseFloat, getComputedStyle: el => styles.get(el),
    performance: {
      now: () => now,
      getEntriesByName: (name, type) => { assert.equal(name,'first-contentful-paint'); assert.equal(type,'paint'); return fcp === null ? [] : [{startTime:fcp}]; },
    },
    document: {
      body,
      querySelector: selector => selector === 'main h1' ? (heroPresent ? hero : null) : selector === 'main' ? main : null,
      createRange: () => ({ selectNodeContents: el => assert.equal(el, hero),
        getClientRects: () => [{x:20,y:80,width:320,height:60}] }),
    },
    requestAnimationFrame(fn) { pending = fn; return ++nextId; },
    cancelAnimationFrame() { pending = null; },
  };
  vm.runInNewContext('(' + installPaintProbe.toString() + ')()', scope);
  return {
    advance(time, {hero = true, paint = null} = {}) {
      now = time; heroPresent = hero; if (paint !== null) fcp = paint;
      assert.equal(typeof pending, 'function');
      const fn = pending; pending = null; fn(now - .5);
    },
    finish(time) { now = time; const result = window.__portfolioAuditPaint.finish(); assert.equal(pending, null); return structuredClone(result); },
  };
}
test('actual serialized probe samples before DOM availability, records timing, stops on finish', () => {
  const probe = probeHarness();
  probe.advance(5, {hero:false});
  probe.advance(12);
  probe.advance(25, {paint:20});
  const observation = probe.finish(38);
  assert.deepEqual(observation.frames[0].geometry, null);
  assert.deepEqual(observation.frames[1].geometry, geometry);
  assert.equal(observation.fcp, 20);
  assert.equal(validatePaintObservation(observation).firstHeroSampleAt, 12);
});
test('actual serialized probe fails closed on time and frame bounds', () => {
  const late = probeHarness(); late.advance(5_001);
  assert.equal(late.finish(5_002).stopReason, 'time-limit');
  const many = probeHarness();
  for (let i=1; i<=240; i++) many.advance(i);
  const observation = many.finish(241);
  assert.equal(observation.frames.length, 240);
  assert.equal(observation.stopReason, 'frame-limit');
  assert.throws(() => validatePaintObservation(observation));
});
test('actual audit source has pre-navigation guards and honest screenshot naming', async () => {
  const s = await readFile(process.env.DOT_PORTFOLIO_AUDIT_SOURCE || new URL('./audit-browser.mjs', import.meta.url), 'utf8');
  assert.match(s, /chromiumSandbox: true/);
  assert.doesNotMatch(s, /--no-sandbox|--disable-setuid-sandbox/);
  assert.match(s, /serviceWorkers: 'block'/);
  const start = s.indexOf('async function test('), page = s.indexOf('page = await context.newPage()', start);
  for (const guard of ['context.route(', 'context.routeWebSocket(']) {
    assert.ok(s.indexOf(guard, start) < page && s.indexOf(guard, start) > start, 'guard precedes page: ' + guard);
  }
  // PR3's current CDP filmstrip is real captured compositor evidence; the
  // historical rAF probe above is retained as pure complementary coverage.
  assert.ok(s.indexOf("Tracing.start") < s.indexOf("page.goto(url.href, { waitUntil: 'domcontentloaded' })"));
  assert.match(s,/frames\[0\]\.ts - fcp\.ts <= 20_000/);
  assert.match(s,/frames\.at\(-1\)\.ts >= settledMark\.ts/);
  assert.match(s,/first-contentful-paint\.jpg/);
  assert.doesNotMatch(s,/first-contentful-paint\.png/);
  assert.match(s,/first-paint-settled\.png/);
});
