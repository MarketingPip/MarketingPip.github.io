import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const audit = process.env.DOT_PORTFOLIO_STATIC_AUDIT_SOURCE || fileURLToPath(new URL('./audit-static.mjs', import.meta.url));
const html = readFileSync(new URL('index.html', root), 'utf8').replace(
  '<link rel="stylesheet" href="css/styles.min.css">',
  '<style id="site-styles">' + '.synthetic{color:#333}'.repeat(60) + '</style>');
// Exact source HTML plus synthetic CSS and image headers, not a production build.
function run({ mutate = s => s, width = 1200, height = 630, corrupt = false } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'portfolio-card-audit-'));
  try {
    const dir = join(cwd, 'dist', 'assets', 'imgs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(cwd, 'dist', 'index.html'), mutate(html));
    for (const name of ['robots.txt', 'sitemap.xml']) writeFileSync(join(cwd, 'dist', name), readFileSync(new URL(name, root)));
    for (const name of ['favicon-32x32.png', 'apple-touch-icon.png']) writeFileSync(join(dir, name), 'synthetic local file');
    const header = Buffer.alloc(33);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(header);
    header.writeUInt32BE(13, 8); header.write('IHDR', 12);
    header.writeUInt32BE(width, 16); header.writeUInt32BE(height, 20);
    if (corrupt) header[0] = 0;
    writeFileSync(join(dir, 'social-card.png'), header);
    return spawnSync(process.execPath, [audit], { cwd, encoding: 'utf8' });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
const replace = (from, to) => s => { assert.ok(s.includes(from)); return s.replace(from, to); };
test('exact original metadata and expected local image dimensions pass synthetic fixture', () => {
  const r = run(); assert.equal(r.status, 0, r.stderr);
});
test('incorrect OG and Twitter crawler URLs reject despite existing stale local card', () => {
  for (const tag of ['property="og:image"', 'name="twitter:image"']) {
    const r = run({ mutate: replace(tag + ' content="https://marketingpip.github.io/assets/imgs/social-card.png"', tag + ' content="https://marketingpip.github.io/assets/imgs/missing.png"') });
    assert.notEqual(r.status, 0); assert.match(r.stderr, /image must resolve to the local social card/);
  }
});
test('missing and duplicate social image metadata reject', () => {
  const tag = '<meta property="og:image" content="https://marketingpip.github.io/assets/imgs/social-card.png">';
  for (const value of ['', tag + tag]) {
    const r = run({ mutate: replace(tag, value) });
    assert.notEqual(r.status, 0); assert.match(r.stderr, /exactly one og:image metadata tag/);
  }
});
test('wrong actual PNG dimensions reject regardless of declared metadata', () => {
  for (const [width, height, diagnostic] of [[1199, 630, /width must match/], [1200, 631, /height must match/]]) {
    const r = run({ width, height }); assert.notEqual(r.status, 0); assert.match(r.stderr, diagnostic);
  }
});
test('malformed local PNG header rejects even if nonempty', () => {
  const r = run({ corrupt: true }); assert.notEqual(r.status, 0); assert.match(r.stderr, /valid local PNG IHDR/);
});

const og = '<meta property="og:image" content="https://marketingpip.github.io/assets/imgs/social-card.png">';
const cardUrl = 'https://marketingpip.github.io/assets/imgs/social-card.png';
test('duplicate image metadata with single quotes or whitespace around equals rejects', () => {
  for (const tag of [
    "<meta property='og:image' content='" + cardUrl + "'>",
    '<meta property = "og:image" content = "' + cardUrl + '">',
    '<META CONTENT="' + cardUrl + '" PROPERTY=og:image>',
  ]) {
    const r = run({ mutate: replace(og, og + tag) });
    assert.notEqual(r.status, 0); assert.match(r.stderr, /exactly one og:image metadata tag/);
  }
});
test('comments, raw-text script/style/title and prefixed attributes cannot supply a meta tag', () => {
  for (const fake of [
    '<!-- ' + og + ' -->',
    '<script>const fake = \'' + og + '\';</script>',
    '<style>/* ' + og + ' */</style>',
    '<title>' + og + '</title>',
    og.replace('property=', 'data-property='),
    '<meta name="synthetic" content=\'' + og + '\'>',
  ]) {
    const r = run({ mutate: replace(og, fake) });
    assert.notEqual(r.status, 0); assert.match(r.stderr, /exactly one og:image metadata tag/);
  }
});
test('duplicate actual meta attributes reject without silently choosing first or last', () => {
  for (const value of [
    og.replace('property=', 'property="unused" property='),
    og.replace('content=', 'content="wrong" CONTENT='),
    og.replace('property=', 'property="og:image" PROPERTY='),
  ]) {
    const r = run({ mutate: replace(og, value) });
    assert.notEqual(r.status, 0); assert.match(r.stderr, /duplicate static meta attribute/);
  }
});
test('valid alternate quoting, whitespace, case, reordered attributes and unrelated comments pass', () => {
  for (const tag of [
    "<meta content = '" + cardUrl + "' property = 'og:image'>",
    '<META PROPERTY=og:image CONTENT=' + cardUrl + '>',
    '<meta property="og:image" content="' + cardUrl + '" />',
    og + '<!-- ' + og + ' -->',
    og + '<script>const fake = \'' + og + '\';</script>',
  ]) {
    const r = run({ mutate: replace(og, tag) }); assert.equal(r.status, 0, r.stderr);
  }
});

test('numeric encoded duplicate OG identity refuses before uniqueness can be bypassed', () => {
  for (const identity of ['og&#58;image', 'og&#x3a;image', 'og&#X3A;image', 'og&#58image']) {
    const r = run({ mutate: replace(og, og + '<meta property="' + identity + '" content="' + cardUrl + '">') });
    assert.notEqual(r.status, 0); assert.match(r.stderr, /encoded static meta identity: property/);
  }
});
test('named encoded OG identity and encoded Twitter name refuse', () => {
  for (const [attr, identity] of [['property', 'og&colon;image'], ['property', 'OG&colon;IMAGE'], ['name', 'twitter&colon;image']]) {
    const r = run({ mutate: replace(og, og + '<meta ' + attr + '="' + identity + '" content="' + cardUrl + '">') });
    assert.notEqual(r.status, 0); assert.match(r.stderr, /encoded static meta identity:/);
  }
});
test('descriptive entity content is permitted but encoded expected card URL is not literal exact source', () => {
  const allowed = run({ mutate: replace(og, og + '<meta name="synthetic-description" content="A &amp; B &#58; other">') });
  assert.equal(allowed.status, 0, allowed.stderr);
  const encoded = run({ mutate: replace(og, og.replace('https:', 'https&#58;')) });
  assert.notEqual(encoded.status, 0); assert.match(encoded.stderr, /image must resolve to the local social card/);
});
