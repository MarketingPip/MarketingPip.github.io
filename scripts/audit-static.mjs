import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const html = readFileSync('dist/index.html', 'utf8');
const css = 'dist/css/styles.min.css';
const required = [
  ['doctype', /<!doctype html>/i],
  ['description', /<meta name="description" content="[^"]+"/i],
  ['canonical', /<link rel="canonical" href="https:\/\/marketingpip\.github\.io\//i],
  ['viewport', /<meta name="viewport"/i],
  ['primary heading', /<h1\b/i],
  ['structured profile', /"@type": "ProfilePage"/],
  ['critical inline CSS', /First-paint styles are intentionally inline/],
  ['CSS link', /href="css\/styles\.min\.css"/],
  ['menu controls', /id="menu-toggle"/],
  ['main content', /<main\b/i],
];
for (const [name, matcher] of required) assert.match(html, matcher, name);
assert.ok(existsSync(css), 'production CSS must exist');
assert.ok(readFileSync(css, 'utf8').length > 500, 'production CSS must not be empty');
assert.doesNotMatch(html, /<base\s+target=/i, 'do not force same-page anchors into new tabs');
assert.doesNotMatch(html, /esm\.sh\/gh\/vercel\/body-scroll-lock/, 'avoid menu CDN dependency');
assert.doesNotMatch(html, /"@type": "FAQPage"/, 'do not claim invisible FAQ schema');
assert.doesNotMatch(html, /@font-face/, 'font definitions belong in the CSS asset');
assert.doesNotMatch(html, /display\s*:\s*none\s*;?[^}]*}\s*<\/style>/, 'do not hide all content for hydration');
console.log('Static SEO and first-render checks passed.');
