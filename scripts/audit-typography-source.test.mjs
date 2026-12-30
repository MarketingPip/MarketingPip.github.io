import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const css=read('src/css/input.css'), browser=read('scripts/audit-browser.mjs');
const face=rule=>rule?.match(/font-family:\s*([^;]+);/)?.[1];
test('historical 3acb32ec root body Inter and h1/h2/h3/.serif Playfair hierarchy, including new card h4',()=>{
 assert.match(css,/body\s*\{[^}]*font-family:\s*"JVV Site Sans"/);
 assert.equal(face(css.match(/h1, h2, h3, \.serif\s*\{[^}]+\}/)?.[0]),'"JVV Editorial Serif", Georgia, "Times New Roman", serif');
 assert.equal(face(css.match(/\.project-title\s*\{[^}]+\}/)?.[0]),'"JVV Editorial Serif", Georgia, "Times New Roman", serif');
 assert.match(browser,/\['main h1', 'JVV Editorial Serif'\]/);
 assert.match(browser,/\['main p', 'JVV Site Sans'\]/);
 assert.match(browser,/\['\.project-title', 'JVV Editorial Serif'\]/);
});
test('existing exact font generator and linked credit/product pages retain their source design',()=>{
 const build=read('scripts/build.mjs'), home=read('index.html'), projects=read('src/projects.mjs');
 for(const file of ['jvv-site-sans.woff2','jvv-editorial-serif.woff2','jvv-editorial-serif-italic.woff2'])assert.ok(build.includes(file));
 assert.match(build,/font-display:block;src:url\(data:font\/woff2;base64,/);
 assert.match(home,/<!-- FEATURED_PROJECTS -->/);
 assert.match(projects,/Credited in Snefru/);
 assert.match(projects,/https:\/\/learningc.org\/cover/);
 assert.match(home,/In every line of code, there is an opportunity/);
});
test('hosted workflow explicitly selects sandbox-normal entry, default local Lighthouse retains unconditional guard',()=>{
 const hosted=read('scripts/audit-lighthouse-hosted.mjs'), local=read('scripts/audit-lighthouse.mjs'), workflow=read('.github/workflows/quality.yaml');
 assert.match(browser,/chromiumSandbox: true/);
 assert.doesNotMatch(browser+hosted,/--no-sandbox|--disable-setuid-sandbox/);
 assert.match(hosted,/lighthouseArgs\(url, mode, file\)/);
 assert.match(hosted,/validateLighthouseReport\(/);
 assert.match(local,/requireLighthouseLiveAdmission\(\);[\s\S]*mkdirSync\(dir/);
 assert.match(workflow,/node scripts\/audit-lighthouse-hosted\.mjs http:\/\/127\.0\.0\.1:8080\//);
 assert.doesNotMatch(workflow,/npm run audit:lighthouse/);
});
