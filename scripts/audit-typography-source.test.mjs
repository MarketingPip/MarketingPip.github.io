import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

// Exact active declarations in original production root index.html
// at 3acb32ec355073048bdff859df0427025f45a52f (Git blob 86ff9d0326ae6ca475682a4d1fd8914131e61533).
// The original build:prod copied that root HTML, including its inline style.
const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const css = readFileSync(new URL('src/css/input.css', root), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
function declaredFamily(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rule = css.match(new RegExp('(?:^|[{}])\\s*' + escaped + '\\s*\\{([^{}]*)\\}', 'm'));
  assert.ok(rule, 'missing source selector: ' + selector);
  const family = rule[1].match(/\bfont-family\s*:\s*([^;]+);/);
  assert.ok(family, 'missing font family: ' + selector);
  return family[1].split(',').map(name => name.trim().replace(/^["']|["']$/g, ''));
}
test('body restores exact original active family list and generic fallback', () => {
  assert.deepEqual(declaredFamily('body'), ['Inter', 'sans-serif']);
});
test('ordinary headings and explicit serif retain exact original family list', () => {
  for (const selector of ['h1, h2, h3', '.serif']) {
    assert.deepEqual(declaredFamily(selector), ['Playfair Display', 'serif']);
  }
});
test('font declarations do not reactivate remote faces or preloads', () => {
  assert.doesNotMatch(css, /@font-face|url\([^)]*\.woff/i);
  assert.doesNotMatch(html, /fonts\.gstatic\.com|fonts\.googleapis\.com|rel="preload"[^>]*as="font"/i);
});
test('credited contribution remains its own article under My Work; quote panel remains in hero', () => {
  const projects = html.indexOf('id="projects"');
  const credit = html.indexOf('aria-labelledby="code-runner-title"');
  const grid = html.indexOf('class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8"', projects);
  assert.ok(projects > 0 && credit > projects && grid > credit);
  const article = html.slice(credit, html.indexOf('</article>', credit));
  assert.match(article, /href="https:\/\/github\.com\/MarketingPipeline\/Code-Runner-Web-Component"/);
  assert.match(article, /href="https:\/\/learningc\.org\/cover"/);
  assert.match(article, /<cite>Snefru: Learning Programming with C<\/cite>/);
  assert.match(article, /The textbook credits my contribution\./);
  assert.match(html.slice(0, projects), /In every line of code, there is an opportunity to solve a problem/);
});
test('source identity metadata remains a profile/Person graph with no invented person photo', () => {
  const data = JSON.parse(html.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)[1]);
  const person = data['@graph'].find(node => node['@type'] === 'Person');
  const page = data['@graph'].find(node => node['@type'] === 'ProfilePage');
  assert.equal(person.name, 'Jared Van Valkengoed');
  assert.equal(page.mainEntity['@id'], person['@id']);
  assert.ok(!Object.hasOwn(person, 'image'), 'unverified image is not labeled as a picture of the person');
});
