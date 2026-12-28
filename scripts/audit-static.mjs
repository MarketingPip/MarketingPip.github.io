import { readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

const html = readFileSync('dist/index.html', 'utf8');
const base = 'https://marketingpip.github.io/';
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
assert.ok(statSync('dist/assets/imgs/social-card.png').size > 0, 'local social card');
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
