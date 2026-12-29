import { readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

const html = readFileSync('dist/index.html', 'utf8');
const base = 'https://marketingpip.github.io/';
const socialCardPath = 'assets/imgs/social-card.png';
const required = [
  ['doctype', /<!doctype html>/i],
  ['description', /<meta name="description" content="[^"]+"/i],
  ['canonical', /<link rel="canonical" href="https:\/\/marketingpip\.github\.io\/">/i],
  ['viewport', /<meta name="viewport"/i],
  ['main content', /<main\b/i],
  ['menu controls', /aria-controls="mobile-menu"/],
  ['native menu', /<dialog id="mobile-menu"/],
  ['no-JS fallback', /<noscript>/],
];
for (const [name, matcher] of required) assert.match(html, matcher, name);
assert.equal((html.match(/<h1\b/g) || []).length, 1);
assert.doesNotMatch(html, /<base\b|<link[^>]+rel="stylesheet"|<script[^>]+src=|fonts\.gstatic\.com|fonts\.googleapis\.com/i);
assert.doesNotMatch(html, /"@type":\s*"FAQPage"/);
const css = html.match(/<style id="site-styles">([^]*?)<\/style>/)?.[1];
assert.ok(css && css.length > 1000, 'Full inlined production CSS missing');
assert.ok(gzipSync(css).length <= 7000, 'CSS payload budget');
assert.doesNotMatch(css, /@font-face|url\([^)]*\.woff/i, 'avoid network-dependent font swaps');
assert.doesNotMatch(html, /rel="preload"[^>]*as="font"/i);
for (const [, file] of html.matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)) {
  assert.ok(statSync(`dist${file}`).size > 0, file);
}
for (const [, file] of css.matchAll(/url\(["']?(\/assets\/[^)'"]+)["']?\)/g)) {
  assert.ok(statSync(`dist${file}`).size > 0, file);
}
for (const [, fragment] of html.matchAll(/href="#([^"]+)"/g)) {
  assert.ok(html.includes(`id="${fragment}"`), `Missing anchor #${fragment}`);
}
// Crawlers use the absolute metadata URL, not an unrelated local file.
// Admit only this static page's explicit, simple head structure, not arbitrary
// malformed HTML or a general HTML DOM parser. Unsupported markup fails closed.
function headMetadata(source) {
  const token = /[\t\n\f\r ]*(?:<!--[\s\S]*?-->|<!doctype[\t\n\f\r ]+html[\t\n\f\r ]*>|<(\/?)([a-z][a-z0-9-]*)(?=[\t\n\f\r />])((?:"[^"]*"|'[^']*'|[^"'<>])*)>)/igy;
  const meta = [];
  let started = false;
  let openedHtml = false;
  while (token.lastIndex < source.length) {
    const match = token.exec(source);
    assert.ok(match, 'unsupported or malformed static head markup');
    if (!match[2]) continue;
    const name = match[2].toLowerCase();
    const closing = match[1] === '/';
    if (!started) {
      if (name === 'html' && !closing && !openedHtml) { openedHtml = true; continue; }
      assert.ok(openedHtml && name === 'head' && !closing, 'expected explicit static head');
      started = true;
      continue;
    }
    if (closing && name === 'head') return meta;
    assert.ok(!closing && ['meta', 'link', 'title', 'script', 'style'].includes(name), 'unsupported static head tag');
    if (['title', 'script', 'style'].includes(name)) {
      const end = new RegExp('</' + name + '[\\t\\n\\f\\r ]*>', 'ig');
      end.lastIndex = token.lastIndex;
      assert.ok(end.exec(source), 'unclosed static head raw text');
      token.lastIndex = end.lastIndex;
      continue;
    }
    if (name !== 'meta') continue;
    const attrs = new Map();
    const attr = /[\t\n\f\r ]+([^\t\n\f\r "'<>\/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r "'<>\x60=]+)))?/gy;
    const fields = match[3];
    while (attr.lastIndex < fields.length) {
      if (/^[\t\n\f\r ]*\/?[\t\n\f\r ]*$/.test(fields.slice(attr.lastIndex))) break;
      const field = attr.exec(fields);
      assert.ok(field, 'malformed static meta attribute');
      const key = field[1].toLowerCase();
      assert.ok(!attrs.has(key), 'duplicate static meta attribute: ' + key);
      attrs.set(key, field[2] ?? field[3] ?? field[4] ?? null);
    }
    // Identity values on this static site are literal ASCII tokens. Refuse
    // ampersands here rather than decoding character references incompletely:
    // an encoded second identity could otherwise evade the uniqueness check.
    // Descriptive content remains unrestricted (including ordinary entities).
    for (const key of ['property', 'name']) {
      assert.ok(!attrs.get(key)?.includes('&'), 'encoded static meta identity: ' + key);
    }
    meta.push(attrs);
  }
  throw Error('missing explicit static head close');
}
const socialTags = headMetadata(html);
function socialMeta(attribute, name) {
  const tags = socialTags.filter(tag => tag.get(attribute)?.toLowerCase() === name);
  assert.equal(tags.length, 1, 'exactly one ' + name + ' metadata tag required');
  const content = tags[0].get('content');
  assert.ok(typeof content === 'string' && content.length > 0, 'exactly one ' + name + ' content value required');
  return content;
}
const expectedCard = new URL(socialCardPath, base).href;
assert.equal(socialMeta('property', 'og:image'), expectedCard, 'Open Graph image must resolve to the local social card');
assert.equal(socialMeta('name', 'twitter:image'), expectedCard, 'Twitter image must resolve to the local social card');
// Verify PNG header dimensions only; this is not a full image decoder.
const card = readFileSync('dist/' + socialCardPath);
assert.ok(card.length >= 33 && card.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  && card.readUInt32BE(8) === 13 && card.toString('ascii', 12, 16) === 'IHDR', 'valid local PNG IHDR required');
const width = card.readUInt32BE(16);
const height = card.readUInt32BE(20);
assert.ok(width > 0 && height > 0, 'positive social card dimensions required');
assert.equal(socialMeta('property', 'og:image:width'), String(width), 'Open Graph image width must match PNG IHDR');
assert.equal(socialMeta('property', 'og:image:height'), String(height), 'Open Graph image height must match PNG IHDR');
const data = JSON.parse(html.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)[1]);
const graph = new Map(data['@graph'].map(node => [node['@id'], node]));
assert.equal(graph.size, 4);
const person = graph.get(base + '#person');
const page = graph.get(base + '#profile');
const site = graph.get(base + '#website');
const org = graph.get(base + '#marketingpipeline');
assert.equal(person['@type'], 'Person');
assert.equal(person.name, 'Jared Van Valkengoed');
assert.equal(person.url, base);
assert.equal(page['@type'], 'ProfilePage');
assert.equal(page.mainEntity['@id'], person['@id']);
assert.equal(page.isPartOf['@id'], site['@id']);
assert.equal(site.publisher['@id'], person['@id']);
assert.equal(org['@type'], 'Organization');
assert.equal(org.founder['@id'], person['@id']);
assert.deepEqual(person.sameAs, ['https://github.com/MarketingPip', 'https://www.linkedin.com/in/jared-van-valkengoed']);
assert.equal(person.worksFor['@id'], org['@id']);
assert.equal(person.address.addressRegion, 'Ontario');
assert.ok(!person.sameAs.includes(org.url));
assert.match(readFileSync('dist/robots.txt','utf8'), /Sitemap: https:\/\/marketingpip\.github\.io\/sitemap\.xml/);
assert.match(readFileSync('dist/sitemap.xml','utf8'), /<loc>https:\/\/marketingpip\.github\.io\/<\/loc>/);
console.log('Static SEO, entity relationship, asset integrity and inline CSS budgets passed.');
