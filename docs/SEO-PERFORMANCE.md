# SEO, identity and first-render quality

The portfolio is static HTML served by GitHub Pages. No client-side framework,
hydration, remote scripts or delayed stylesheet loader is needed to render the
page. The production build compiles Tailwind and inlines the complete minified
CSS (7 KB gzip budget) so even a direct fragment URL is fully styled at paint.
The original production HTML at Git commit `3acb32ec355073048bdff859df0427025f45a52f`
declared Inter for body and Playfair Display for h1, h2, h3 and explicit serif
text, with generic sans-serif/serif fallbacks. Preserve those family lists.
That original HTML also declared 33 remote font faces (15 distinct URLs) with
`font-display: swap`; those historical declarations remain in Git history but
are deliberately not reactivated. There are no bundled WOFF2 files in this
checkout. The current no-download policy avoids waiting for remote font
downloads; if Inter or Playfair Display is not locally installed, the generic
fallback is used. Exact historical webfont glyph fidelity and a no-swap visual
claim are therefore not established by this source change. Restoring the actual
font files requires separately authorized, verified local assets and new
cold-load browser measurements. The social preview is a local branded card,
not a photograph or unrelated avatar.

## Reproduce the release checks

Use Node 24 and a supported Chromium build:

```sh
npm ci
npm run build:prod
npm run audit:static
npx playwright install --with-deps chromium
npm run serve
```

In another terminal:

```sh
export CHROME_PATH="$(node -e "console.log(require('playwright').chromium.executablePath())")"
export AUDIT_ARTIFACT_DIR=audit-results/browser
npm run audit:browser -- http://127.0.0.1:8080/
npm run audit:lighthouse -- http://127.0.0.1:8080/
```

The Lighthouse command intentionally fails closed at the live admission
guard in this revision. The pinned 13.9.1 CLI argument plan accepts only the
canonical loopback root with an explicit unprivileged port and does not disable
the Chrome sandbox. However, the Playwright browser audit uses context request
routes that refuse external origins and redirects; those routes do not protect
a separate Lighthouse-launched browser. Local URL checks and final report URL
checks are not a network isolation boundary. Before enabling a live run, an
independently reviewed trusted runner adapter must establish real Chrome
sandboxing and enforce exact-origin traffic/redirect containment before
navigation (including subresources and WebSockets), with bounded process
ownership and teardown. Caller-provided flags or environment assertions are not
admission evidence. This guard must not be bypassed; a blocked run is HOLD, not
a successful Lighthouse score.

The pull request workflow invokes these commands and uploads screenshots and
Lighthouse JSON/HTML reports when produced; until trusted admission is integrated,
the Lighthouse release gate remains blocked. The gate covers the **median of three runs** for
mobile and desktop: 95+ Performance, all runs 100 Accessibility/Best
Practices/SEO; median LCP ≤ 2.5 s, TBT ≤ 200 ms, CLS ≤ 0.1. Scores can vary
with CPU and browser conditions; inspect individual reports and warnings.
The deployed site must be audited separately from localhost. Lab results are
not field Core Web Vitals (particularly INP).

Browser checks cover layout at 320/390/768/1440 px, initially hidden modal,
keyboard/focus, anchor scrolling, resize, reduced motion, JS-disabled
navigation, resource failures and network-independent first paint. Static checks verify
the built entity graph, links, assets, sitemap and robots. Deployment uses the
same fail-fast build and static gate; dependencies are locked with npm ci.

## Google's entity and indexing process

- The canonical homepage is `https://marketingpip.github.io/`. Keep URLs,
  visible identity, description, titles and canonical consistent.
- The ProfilePage identifies Jared Van Valkengoed as its main Person, and the
  WebSite identifies him as publisher. MarketingPipeline has a separate
  Organization ID and a founder reference. Personal `sameAs` links only point
  to Jared's verified personal profiles, not to the organization.
- Maintain genuine external corroboration. The
  [Snefru textbook's acknowledgments](https://learningc.org/cover)
  explicitly credit Jared for developing the interactive code-block library.
  The site links this documented contribution and the project. This does not
  imply university enrollment, employment or authorship of the textbook.
- When an approved real profile photo is available, use a stable crawlable
  image URL in Person.image, with matching visible image content. Do not
  identify an avatar or branded graphic as a picture of the person.
- After deployment, run the
  [Rich Results Test](https://search.google.com/test/rich-results) and
  [Schema Markup Validator](https://validator.schema.org/). Verify the URL
  prefix property in [Search Console](https://search.google.com/search-console),
  submit the sitemap and inspect/request indexing for the canonical homepage.
- [Knowledge Panel claiming](https://support.google.com/knowledgepanel/answer/7534902)
  is only possible if Google displays an eligible claimable panel. Search
  Console ownership, schema or Lighthouse scores alone do not create one.
  Google generates panels from multiple sources. Verification may require
  the owner's official account or additional evidence.

Official documentation: [ProfilePage](https://developers.google.com/search/docs/appearance/structured-data/profile-page),
[structured data guidelines](https://developers.google.com/search/docs/appearance/structured-data/sd-policies),
[knowledge panels](https://support.google.com/knowledgepanel/answer/9163198).
