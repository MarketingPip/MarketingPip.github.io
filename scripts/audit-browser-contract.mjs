import assert from 'node:assert/strict';

// This harness exercises an isolated local copy of the site, never a live site.
export function auditTarget(input) {
  assert.equal(typeof input, 'string', 'audit URL must be a string');
  const url = new URL(input);
  assert.ok(url.protocol === 'http:' && url.hostname === '127.0.0.1'
    && !url.username && !url.password && url.pathname === '/'
    && url.port && Number(url.port) >= 1024
    && input === `http://127.0.0.1:${url.port}/`, 'audit URL must be the canonical isolated loopback root');
  return url;
}

// Route-level request policy. Never follow redirects, including a same-origin
// request that tries to redirect to another origin. Deny unexpected traffic
// before sending it and record the refusal as an audit failure.
export async function guardAuditRequest(route, origin, { deny, denyFonts = false }) {
  const request = route.request();
  const raw = request.url();
  const refuse = async reason => {
    deny(reason);
    await route.abort();
  };
  let response;
  try {
    const target = new URL(raw);
    if (target.protocol !== 'http:' || target.origin !== origin || target.username || target.password) {
      await refuse('outside audit origin: ' + raw);
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method())) {
      await refuse('unexpected audit method: ' + request.method() + ' ' + target.pathname);
      return;
    }
    if (denyFonts && request.resourceType() === 'font') {
      await refuse('downloadable font request: ' + target.pathname);
      return;
    }
    response = await route.fetch({ maxRedirects: 0, timeout: 10_000 });
    if (response.status() >= 300 && response.status() < 400) {
      await refuse('unexpected audit redirect: ' + target.pathname);
      return;
    }
    await route.fulfill({ response });
  } catch (error) {
    deny('audit route failure: ' + String(error?.message ?? error));
    try { await route.abort(); } catch { /* route already closed */ }
  } finally {
    if (response) {
      try { await response.dispose(); } catch (error) {
        deny('audit response disposal failed: ' + String(error?.message ?? error));
      }
    }
  }
}

// Browser-serialized pre-navigation probe: no dependencies on outer bindings.
// requestAnimationFrame samples are pre-render observations, not captured
// compositor frames. Neither the FCP timestamp nor these samples prove which
// exact pixels were presented at FCP.
export function installPaintProbe() {
  if (window.top !== window) return;
  const startedAt = performance.now();
  const maxFrames = 240;
  const maxMs = 5_000;
  const frames = [];
  let stopReason = null;
  let callback = null;
  function measure() {
    const h1 = document.querySelector('main h1');
    const main = document.querySelector('main');
    const body = document.body;
    if (!h1 || !main || !body) return null;
    const box = rect => [rect.x, rect.y, rect.width, rect.height];
    const range = document.createRange();
    range.selectNodeContents(h1);
    const heroStyle = getComputedStyle(h1);
    const mainStyle = getComputedStyle(main);
    return {
      rects: [...range.getClientRects()].map(box),
      hero: box(h1.getBoundingClientRect()),
      fontFamily: heroStyle.fontFamily,
      fontSize: parseFloat(heroStyle.fontSize),
      color: heroStyle.color,
      visibility: heroStyle.visibility,
      display: heroStyle.display,
      opacity: heroStyle.opacity,
      mainOpacity: mainStyle.opacity,
      mainVisibility: mainStyle.visibility,
      mainDisplay: mainStyle.display,
      bodyBackground: getComputedStyle(body).backgroundColor,
    };
  }
  function stop(reason) {
    if (stopReason === null) {
      stopReason = reason;
      if (callback !== null) cancelAnimationFrame(callback);
    }
  }
  function sample(frameTime) {
    callback = null;
    const sampledAt = performance.now();
    if (stopReason !== null) return;
    if (sampledAt - startedAt > maxMs) { stop('time-limit'); return; }
    frames.push({ frameTime, sampledAt, geometry: measure() });
    if (frames.length >= maxFrames) stop('frame-limit');
    else callback = requestAnimationFrame(sample);
  }
  Object.defineProperty(window, '__portfolioAuditPaint', {
    configurable: false,
    value: Object.freeze({
      finish() {
        stop('finished');
        const entry = performance.getEntriesByName('first-contentful-paint', 'paint')[0];
        return {
          startedAt,
          fcp: entry?.startTime ?? null,
          stoppedAt: performance.now(),
          stopReason,
          frames: structuredClone(frames),
          settled: measure(),
        };
      },
    }),
  });
  callback = requestAnimationFrame(sample);
}

function fullyObserved(geometry) {
  const validRect = r => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite);
  return geometry && validRect(geometry.hero) && geometry.hero[2] > 0 && geometry.hero[3] > 0
    && geometry.rects?.length > 0 && geometry.rects.every(validRect)
    && geometry.visibility === 'visible' && geometry.mainVisibility === 'visible'
    && geometry.display !== 'none' && geometry.mainDisplay !== 'none'
    && geometry.opacity === '1' && geometry.mainOpacity === '1'
    && Number.isFinite(geometry.fontSize) && geometry.fontSize >= 30
    && typeof geometry.fontFamily === 'string' && geometry.fontFamily.length > 0
    && typeof geometry.color === 'string' && geometry.color.length > 0
    && typeof geometry.bodyBackground === 'string' && geometry.bodyBackground.length > 0
    && !['transparent', 'rgba(0, 0, 0, 0)'].includes(geometry.bodyBackground);
}

// Admission is deliberately strict. If no observed hero geometry precedes or
// coincides with FCP, or the bounded probe expires early, report incomplete
// coverage instead of asserting an unobserved first paint.
export function validatePaintObservation(report) {
  assert.equal(report.stopReason, 'finished', 'paint observation expired before settled capture');
  const { startedAt, fcp, stoppedAt, frames, settled } = report;
  assert.ok([startedAt, fcp, stoppedAt].every(Number.isFinite)
    && startedAt >= 0 && startedAt <= fcp && fcp <= stoppedAt
    && stoppedAt - startedAt <= 5_000, 'valid bounded probe/FCP timing required');
  assert.ok(Array.isArray(frames) && frames.length > 0 && frames.length < 240, 'bounded frame observations required');
  let prior = startedAt;
  for (const frame of frames) {
    assert.ok(Number.isFinite(frame.frameTime) && Number.isFinite(frame.sampledAt)
      && frame.frameTime >= 0 && frame.frameTime <= frame.sampledAt
      && frame.sampledAt >= prior && frame.sampledAt <= stoppedAt,
      'ordered frame observation timing required');
    prior = frame.sampledAt;
  }
  assert.ok(fullyObserved(settled), 'settled hero geometry/style incomplete');
  const first = frames.findIndex(frame => frame.geometry !== null);
  assert.ok(first >= 0 && frames[first].sampledAt <= fcp,
    'no hero observation at or before FCP; exact first-paint coverage is incomplete');
  assert.ok(frames.at(-1).sampledAt >= fcp, 'no sampled frame at or after FCP');
  for (const frame of frames.slice(first)) {
    assert.ok(fullyObserved(frame.geometry), 'hero visibility/style regressed in observed frame');
    assert.deepEqual(frame.geometry, settled, 'observed hero geometry/style changed from early frame to settled rendering');
  }
  return {
    scope: 'bounded rAF geometry/style samples around recorded FCP; not compositor-pixel proof',
    firstHeroSampleAt: frames[first].sampledAt,
    fcpAt: fcp,
    lastSampleAt: frames.at(-1).sampledAt,
    stoppedAt,
    sampledFrames: frames.length,
  };
}
