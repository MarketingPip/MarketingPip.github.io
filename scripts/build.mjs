import { readFile, writeFile, mkdir, rm, cp } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import cssnano from 'cssnano';
import { projects } from '../src/projects.mjs';

const origin = 'https://marketingpip.github.io/';
const read = path => readFile(path, 'utf8');
const source = 'src/css/input.css';
const [home, template, header, footer, menu] = await Promise.all([
  read('index.html'), read('src/project-page.html'), read('src/layout/header.html'),
  read('src/layout/footer.html'), read('src/layout/menu.html'),
]);
const result = await postcss([
  tailwindcss('./tailwind.config.js'), autoprefixer(), cssnano({ preset: 'default' }),
]).process(await read(source), { from: source });
const { css } = result;
for (const warning of result.warnings()) console.warn(warning.toString());
const cssSize = gzipSync(css).length;
if (cssSize > 7_000) throw new Error(`Inline CSS budget exceeded: ${cssSize} gzip bytes`);
if (/<\/style/i.test(css)) throw new Error('Unsafe CSS closing tag');

const faces = [
  ['jvv-site-sans.woff2', 'JVV Site Sans', 'normal', '300 700'],
  ['jvv-editorial-serif.woff2', 'JVV Editorial Serif', 'normal', '400 700'],
  ['jvv-editorial-serif-italic.woff2', 'JVV Editorial Serif', 'italic', '400'],
];
const fontCSS = (await Promise.all(faces.map(async ([filename, family, style, weight]) => {
  const file = await readFile('assets/fonts/' + filename);
  if (file.subarray(0, 4).toString() !== 'wOF2') throw new Error('Invalid WOFF2: ' + filename);
  // Data URLs are present in the initial document; no independent font request or
  // optional-fallback swap. Start decoding during head parsing, before layout.
  return `@font-face{font-family:"${family}";font-style:${style};font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${file.toString('base64')}) format("woff2")}`;
}))).join('');
if (gzipSync(fontCSS).length > 84_000) throw new Error('Embedded font payload budget exceeded');
const stylesheet = '<link rel="stylesheet" href="css/styles.min.css">';
const replace = (document, marker, value) => {
  if (document.split(marker).length !== 2) throw new Error('Expected exactly one marker: ' + marker);
  return document.replace(marker, () => value);
};
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const route = project => '/projects/' + project.slug + '/';
const featured = `<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" id="featured-projects">${projects.map(project =>
  `<article class="project-card">
    <span class="project-category">${escape(project.category)}</span>
    <h3 class="project-title"><a href="${route(project)}" class="hover:text-amber-900">${escape(project.name)}</a></h3>
    <p class="project-description flex-1">${escape(project.summary)}</p>
    <p class="project-reference">${escape(project.recognition)}</p>
    <a href="${route(project)}" class="project-link" aria-label="Explore ${escape(project.name)}">Project details</a>
  </article>`).join('\n')}</div>`;
function addLayout(document, isHome) {
  document = replace(document, '<!-- SITE_HEADER -->', header.replaceAll('{{HOME}}', isHome ? '' : '/'));
  document = replace(document, '<!-- SITE_FOOTER -->', footer);
  document = replace(document, '<!-- SITE_MENU -->', menu);
  document = replace(document, stylesheet, `<style id="site-fonts">${fontCSS}</style>\n<script>for(const font of document.fonts)font.load().catch(()=>{});</script>\n<style id="site-styles">${css}</style>`);
  if (/\{\{[A-Z_]+\}\}/.test(document)) throw new Error('Unexpanded template token');
  return document;
}
function renderProject(project) {
  const canonical = new URL(route(project), origin).href;
  const id = canonical + '#software';
  const coverage = project.coverage.map(source => `<article class="border-l-2 border-stone-400 pl-4 py-1">
    <p class="text-xs text-stone-600 mb-1">${escape(source.source)}</p>
    <h3 class="serif text-lg font-semibold mb-2"><a href="${escape(source.url)}" class="underline underline-offset-4">${escape(source.title)}</a></h3>
    <p class="text-sm text-stone-700 leading-relaxed">${escape(source.description)}</p>
  </article>`).join('\n');
  const schema = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': canonical + '#page', url: canonical, name: project.name + ' | Jared Van Valkengoed', description: project.description,
      isPartOf: { '@id': origin + '#website' }, mainEntity: { '@id': id }, inLanguage: 'en' },
    { '@type': 'SoftwareSourceCode', '@id': id, url: canonical, name: project.name, description: project.summary, codeRepository: project.repo,
      programmingLanguage: 'JavaScript', license: project.licenseUrl, creator: { '@type': 'Person', '@id': origin + '#person', name: 'Jared Van Valkengoed', url: origin },
      publisher: { '@type': 'Organization', '@id': origin + '#marketingpipeline', name: 'MarketingPipeline', url: 'https://github.com/MarketingPipeline' }, citation: project.coverage.map(source => ({ '@type': 'CreativeWork', name: source.title, url: source.url })) },
  ] };
  const data = {
    TITLE: project.name + ' | Jared Van Valkengoed', DESCRIPTION: project.description, CANONICAL: canonical,
    CATEGORY: project.category, NAME: project.name, SUMMARY: project.summary, REPO: project.repo, DEMO: project.demo,
    DEMO_LABEL: project.demoLabel ?? 'Live demo', UPSTREAM: project.upstream ? '<a href="' + escape(project.upstream.url) + '" class="text-sm underline underline-offset-4 inline-block mt-4">' + escape(project.upstream.label) + '</a>' : '',
    LICENSE: project.license, LICENSE_URL: project.licenseUrl, PROBLEM: project.problem, IMPLEMENTATION: project.implementation,
    EXAMPLE_INTRO: project.exampleIntro, EXAMPLE: project.example, DOCS: project.docs,
    SCHEMA: JSON.stringify(schema).replaceAll('<', '\\u003c'), COVERAGE: coverage,
  };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (token, key) => {
    if (!(key in data)) throw new Error('Unknown project template token: ' + token);
    return ['SCHEMA', 'COVERAGE', 'UPSTREAM'].includes(key) ? data[key] : escape(data[key]);
  });
}
async function output(filename, html) {
  const size = gzipSync(html).length;
  if (size > 95_000) throw new Error(`HTML budget exceeded for ${filename}: ${size} gzip bytes`);
  await mkdir(filename.slice(0, filename.lastIndexOf('/')), { recursive: true });
  await writeFile(filename, html);
  console.log(`Built ${filename}: ${Buffer.byteLength(html)} raw, ${size} gzip; inline layout CSS ${cssSize} gzip.`);
}

await rm('dist', { recursive: true, force: true });
await mkdir('dist/assets', { recursive: true });
await cp('assets/imgs', 'dist/assets/imgs', { recursive: true });
await cp('assets/fonts', 'dist/assets/fonts', { recursive: true });
await Promise.all(['robots.txt', 'sitemap.xml'].map(file => cp(file, `dist/${file}`)));
await output('dist/index.html', addLayout(replace(home, '<!-- FEATURED_PROJECTS -->', featured), true));
for (const project of projects) await output('dist' + route(project) + 'index.html', addLayout(renderProject(project), false));
