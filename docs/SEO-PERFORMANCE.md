# SEO, identity and first-render quality

The portfolio is static HTML served by GitHub Pages. No client-side framework,
hydration, remote scripts or delayed stylesheet loader is needed to render the
page. The production build compiles Tailwind and inlines the complete minified
CSS (7 KB gzip budget) so even a direct fragment URL is fully styled at paint.
The original visual typography is restored using licensed Latin WOFF2 subsets
of Inter and Playfair Display (including italic). The historical production root HTML at commit `3acb32ec355073048bdff859df0427025f45a52f`
explicitly assigned Inter to body and Playfair Display to h1, h2, h3 and .serif.
Those roles, including the heading and editorial serif elements, are restored.
The additional project-card h4 titles retain the same historical heading face. The font faces are inline,
and a short head script starts their decoding before body layout. This avoids
an independent font request and late stylesheet injection. It is a measured
rendering strategy, not a universal guarantee against invisible or fallback
text on all browsers, disabled scripts, or slow processors. The prior
system-font solution was lighter, but changed the visual identity. The
current HTML is limited to 95 KB gzip per route (approximately 87 KB at
implementation), including a separate 84 KB gzip embedded-font budget.
The social preview is a local branded card, not a photograph or unrelated avatar.
See `assets/fonts/PROVENANCE.md` for source, licenses and reproducibility.

The homepage has three editorial featured projects, each with a concise
recognition note. Dedicated, crawlable project pages provide implementation
details, examples, verified independent sources and entity-linked
SoftwareSourceCode markup; they are included in the sitemap. Additional projects
remain linked on the homepage. No artificial reviews, ratings, affiliations,
or keyword-stuffed pages are introduced.

## Reproduce the release checks

Use Node 24. These are the standard hosted build/QA commands, not authorization to run a browser or install packages in the shared local environment:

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

# Do not launch this locally: the local audit:lighthouse entry remains on HOLD.
# The isolated hosted quality workflow alone uses audit-lighthouse-hosted.mjs.
```

The pull request workflow proposes normal sandboxed Playwright launch and a fixed Lighthouse argument plan with no sandbox-disable flags. Pinned Lighthouse 13.9.1 forwards `--chrome-ignore-default-flags` to chrome-launcher 1.2.3, which otherwise appends a Linux setuid-sandbox-disable flag. The fixed plan ignores those defaults and supplies a small explicit background-network-reducing startup flag set; this is not a network containment mechanism. It preserves the local Lighthouse fail-closed entry and independently checks exact report URL identities and pinned version. Hosted execution must independently establish actual Chromium sandbox and network containment before claiming admission; removing flags or a green score is not proof. The browser harness pre-registers same-origin GET/HEAD, redirect, service-worker and WebSocket refusal. The workflow uploads screenshots,
a timestamped first-contentful-paint filmstrip, and Lighthouse JSON/HTML reports.
It also runs one mobile and one desktop Lighthouse audit on each project route. The gate covers the **median of three runs** for
mobile and desktop: 95+ Performance, all runs 100 Accessibility/Best
Practices/SEO; median LCP ≤ 2.5 s, TBT ≤ 200 ms, CLS ≤ 0.1. Scores can vary
with CPU and browser conditions; inspect individual reports and warnings.
The deployed site must be audited separately from localhost. Lab results are
not field Core Web Vitals (particularly INP).

Browser checks cover layout at 320/390/768/1440 px, initially hidden modal,
keyboard/focus, anchor scrolling, resize, reduced motion, JS-disabled
navigation, resource failures and network-independent first paint. The filmstrip
compares actual compositor frames from FCP through settled rendering, and checks
which embedded fonts Chromium really used. It rejects first captured frames more than 20ms after FCP rather than mistaking delayed capture for evidence. The project tests cover direct URLs,
mobile/desktop/JS-disabled layout and round-trip navigation. Static checks verify
the built entity graphs, links, assets, sitemap, robots and response-size budgets.
Each of four routes must carry exactly one correct Open Graph and Twitter image
metadata tag; declared image dimensions must match the local PNG IHDR. Deployment uses the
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
  The Code Runner page links this documented contribution and the project.
  The other detailed pages link independent LogRocket and Console coverage of
  Termino.js and Frontend Focus coverage of Emoji-Fallback.js. This does not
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
