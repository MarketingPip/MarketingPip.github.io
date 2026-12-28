import { readFile, writeFile, mkdir, rm, cp } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import cssnano from 'cssnano';

const source = 'src/css/input.css';
const html = await readFile('index.html', 'utf8');
const result = await postcss([
  tailwindcss('./tailwind.config.js'), autoprefixer(), cssnano({ preset: 'default' }),
]).process(await readFile(source, 'utf8'), { from: source });
const { css } = result;
for (const warning of result.warnings()) console.warn(warning.toString());

// This is a small single-page profile. Including the complete minified stylesheet
// guarantees that both the visible hero and content reached by an anchor are styled
// on the initial paint, without a JavaScript loader or a second CSS request.
const cssSize = gzipSync(css).length;
if (cssSize > 7_000) throw new Error(`Inline CSS budget exceeded: ${cssSize} gzip bytes (max 7000)`);
if (/<\/style/i.test(css)) throw new Error('Unsafe CSS closing tag');
const stylesheet = '<link rel="stylesheet" href="css/styles.min.css">';
if (html.split(stylesheet).length !== 2) throw new Error('Expected exactly one stylesheet placeholder');
const output = html.replace(stylesheet, () => `<style id="site-styles">${css}</style>`);

await rm('dist', { recursive: true, force: true });
await mkdir('dist/assets', { recursive: true });
await cp('assets/imgs', 'dist/assets/imgs', { recursive: true });
await Promise.all(['robots.txt', 'sitemap.xml'].map(file => cp(file, `dist/${file}`)));
await writeFile('dist/index.html', output);
console.log(`Built dist/index.html: ${Buffer.byteLength(output)} bytes raw, ${gzipSync(output).length} bytes gzip; inline CSS: ${Buffer.byteLength(css)} raw, ${cssSize} gzip.`);
