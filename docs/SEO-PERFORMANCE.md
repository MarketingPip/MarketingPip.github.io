# SEO and first-render quality checks

This repository is a static GitHub Pages portfolio. The main HTML already contains meaningful content. Keep it server-rendered; do not hide the body until JavaScript executes.

## Run locally

```sh
npm install
npm run build:prod
npm run audit:static
npm run serve
```

Test `http://localhost:8080/` in desktop and mobile Chrome with JavaScript enabled and disabled. Use a throttled connection and cache disabled for first-paint inspection.

## Lighthouse and Core Web Vitals

Run Lighthouse on **both mobile and desktop**, for **Performance, Accessibility, Best Practices and SEO**, on the production deployment as well as the local build. Save reports and captured screenshots rather than assuming a score. Suggested goals: 90+ for each Lighthouse category where practical, LCP ≤ 2.5 s, CLS ≤ 0.1 and INP ≤ 200 ms in field data. These are goals, not measured results.

Check:
- First paint shows the background, typography and hero without white flash, invisible content or layout jumps.
- `dist/css/styles.min.css` exists and styles apply without JavaScript.
- Mobile nav opens, traps focus, closes with Escape, overlay or close button, restores focus and scroll; external links remain new-tab, internal anchors remain same-tab.
- No console errors, broken external links, overflow at narrow widths or unannounced motion when reduced motion is requested.
- Inspect both initial rendering and back/forward navigation; test with slow font loading / offline fonts.
- Check canonical URL, sitemap, robots.txt, social cards, visible headings, links and JSON-LD using validators.

The old inline font stylesheet defined 33 `@font-face` rules and was removed. A small subset now loads from CSS, and first-paint layout styles are inline. The third-party body-scroll-lock module was removed from the menu path. Schema should not describe invisible FAQ content. The `<base target="_blank">` element was removed so in-page navigation is not redirected into a new tab.

Do not promise a particular Lighthouse score without recording an actual browser audit. For layout stability, compare first and final screenshots and a Performance trace.
