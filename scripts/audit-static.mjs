import { readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { projects } from '../src/projects.mjs';
import { validateSocialCard } from './audit-social-card-contract.mjs';

const base = 'https://marketingpip.github.io/';
const paths = ['/', ...projects.map(project => '/projects/' + project.slug + '/')];
const docs = new Map(paths.map(path => [path, readFileSync('dist' + path + 'index.html', 'utf8')]));
const titles = new Set();
const descriptions = new Set();
const socialCard = readFileSync('dist/assets/imgs/social-card.png');

function checkAsset(path) {
  assert.ok(statSync('dist' + path).size > 0, path);
}
for (const [path, html] of docs) {
  const canonical = new URL(path, base).href;
  try { validateSocialCard(html, socialCard); }
  catch (error) { throw new Error(path + ' social card: ' + error.message, { cause: error }); }
  const required = [
    ['doctype', /<!doctype html>/i],
    ['viewport', /<meta name="viewport"/i],
    ['main content', /<main\b/i],
    ['menu controls', /aria-controls="mobile-menu"/],
    ['native menu', /<dialog id="mobile-menu"/],
    ['no-JS fallback', /<noscript>/],
    ['site name', /<meta property="og:site_name" content="Jared Van Valkengoed">/],
    ['large favicon', /sizes="192x192"/],
  ];
  for (const [name, matcher] of required) assert.match(html, matcher, path + ' ' + name);
  const title = html.match(/<title>([^]*?)<\/title>/)?.[1];
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  assert.ok(title && description && description.length >= 50, path + ' metadata');
  assert.ok(!titles.has(title) && !descriptions.has(description), path + ' unique metadata');
  titles.add(title);
  descriptions.add(description);
  assert.equal((html.match(/<h1\b/g) || []).length, 1, path + ' one H1');
  assert.equal(html.match(/<link rel="canonical" href="([^"]+)"/)?.[1], canonical);
  assert.equal(html.match(/<meta property="og:url" content="([^"]+)"/)?.[1], canonical);
  assert.doesNotMatch(html, /<base\b|<link[^>]+rel="stylesheet"|<script[^>]+src=|fonts\.gstatic\.com|fonts\.googleapis\.com|noindex/i);
  assert.doesNotMatch(html, /"@type":\s*"FAQPage"/);
  assert.doesNotMatch(html, /<!-- SITE_|\{\{[A-Z_]+\}\}/, 'unexpanded template');
  const css = html.match(/<style id="site-styles">([^]*?)<\/style>/)?.[1];
  const fonts = html.match(/<style id="site-fonts">([^]*?)<\/style>/)?.[1];
  assert.ok(css && css.length > 1000, 'Full inlined production CSS missing');
  assert.ok(gzipSync(css).length <= 7000, 'layout CSS payload budget');
  assert.ok(fonts, 'inline fonts present');
  assert.equal((fonts.match(/@font-face\{/g) || []).length, 3);
  assert.equal((fonts.match(/data:font\/woff2;base64,d09GMg/g) || []).length, 3);
  assert.equal((fonts.match(/font-display:block/g) || []).length, 3);
  assert.doesNotMatch(fonts, /https?:\/\//, 'no separate font requests');
  assert.ok(gzipSync(fonts).length <= 84_000, 'font budget');
  assert.ok(gzipSync(html).length <= 95_000, path + ' HTML gzip budget');
  assert.doesNotMatch(html, /rel="preload"[^>]*as="font"/i);
  for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
    if (href.startsWith('/assets/')) checkAsset(href);
    else if (href.startsWith('/') || href.startsWith('#')) {
      const target = new URL(href, canonical);
      const destination = docs.get(target.pathname);
      assert.ok(destination, 'Missing internal route: ' + href);
      if (target.hash) assert.ok(destination.includes('id="' + target.hash.slice(1) + '"'), 'Missing fragment: ' + href);
    }
  }
}
for (const filename of ['jvv-site-sans.woff2','jvv-editorial-serif.woff2','jvv-editorial-serif-italic.woff2']) {
  assert.equal(readFileSync('dist/assets/fonts/' + filename).subarray(0,4).toString(), 'wOF2');
}
for (const filename of ['Inter-OFL.txt','Playfair-Display-OFL.txt','PROVENANCE.md']) checkAsset('/assets/fonts/' + filename);
checkAsset('/assets/imgs/social-card.png');

const home = docs.get('/');
const parseGraph = html => new Map(JSON.parse(html.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)[1])['@graph'].map(node => [node['@id'], node]));
const graph = parseGraph(home);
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
for (const project of projects) {
  const path = '/projects/' + project.slug + '/';
  const canonical = new URL(path, base).href;
  assert.ok(home.includes('href="' + path + '"'), 'project discoverable from homepage');
  const html = docs.get(path);
  const graph = parseGraph(html);
  const webPage = graph.get(canonical + '#page');
  const software = graph.get(canonical + '#software');
  assert.equal(webPage['@type'], 'WebPage');
  assert.equal(webPage.mainEntity['@id'], software['@id']);
  assert.equal(webPage.isPartOf['@id'], site['@id']);
  assert.equal(software['@type'], 'SoftwareSourceCode');
  assert.equal(software.name, project.name);
  assert.equal(software.codeRepository, project.repo);
  assert.equal(software.creator['@id'], person['@id']);
  assert.equal(software.creator.name, person.name);
  assert.equal(software.publisher['@id'], org['@id']);
  assert.equal(software.publisher.name, org.name);
  assert.equal(software.license, project.licenseUrl);
  assert.deepEqual(software.citation.map(source => source.url), project.coverage.map(source => source.url));
  for (const source of project.coverage) assert.ok(html.includes('href="' + source.url + '"'), 'visible citation');
}
assert.match(readFileSync('dist/robots.txt','utf8'), /Sitemap: https:\/\/marketingpip\.github\.io\/sitemap\.xml/);
const sitemap = readFileSync('dist/sitemap.xml','utf8');
assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]).sort(), paths.map(path => new URL(path, base).href).sort());
console.log('Static SEO, entity, all 4 routes, links, embedded fonts, licenses and payload budgets passed.');
