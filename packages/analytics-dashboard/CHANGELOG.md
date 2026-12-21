# @beesolve/analytics-dashboard

## 1.3.1

### Patch Changes

- 0d59af9: The Content Security Policy restricts `frame-src`, `media-src`, `worker-src` and `manifest-src` to `'self'`. `strictCsp()` from kit-on-lambda sets no `default-src`, so these directives had no restriction since the move to the strict policy. The dashboards load frames (the email preview), media, workers and manifests only from their own origin, so nothing changes for them.
- 0d59af9: `cdk synth` now fails with "auth.frontendUri is missing - the dashboard needs @beesolve/auth-service >= 2.4.0" when the `AuthGateway` passed as `auth` comes from an older `@beesolve/auth-service`. Before, the handler was deployed without `ORIGIN`, and SvelteKit rejected every form and remote function call with `403` ("Cross-site remote requests are forbidden").

## 1.3.0

### Minor Changes

- 7d6b2b8: The shared dashboard UI, server code and CDK wiring now come from the private `@beesolve/dashboard-kit`, which is bundled at build time. The existing resources keep their logical ids. The invitation e-mail wording now comes from the shared kit (the subject "You've been invited to Analytics Dashboard" is unchanged in meaning, and the em dashes in the body are now hyphens). New users are stored without a `domains` attribute, because analytics only ever stored `[]`; reads default to `[]`.

  The dashboard Lambda now rejects requests that did not come through CloudFront. A generated `OriginToken` secret is set as `ORIGIN_TOKEN` on the handler and sent by CloudFront as the `x-origin-token` header, so direct calls to the `execute-api` URL get `403`. Only new resources are added; existing logical ids are unchanged.

  The dashboard now serves a strict Content Security Policy without `unsafe-inline` for styles: inline `style` attributes were converted to classes, SVG and CSSOM. Unless you pass `responseHeadersPolicy`, the construct creates a CloudFront response headers policy (logical id `DashboardResponseHeadersPolicy...`) that sends `frame-ancestors`, `base-uri`, `form-action` and `object-src` as a real header. CloudFront allows 20 custom response headers policies per account, so pass a shared policy when many stacks live in one account. A custom `responseHeadersPolicy` replaces the default one, so it must set `frame-ancestors` and the other strict CSP security headers itself.

  The dashboard handler now gets `ORIGIN` set to the `AuthGateway` frontend URI. Without it, `@beesolve/lambda-fetch-api` built request URLs from the API Gateway host and SvelteKit rejected every form and remote function call as cross-site with `403`.

### Patch Changes

- 7d6b2b8: Require `kit-on-lambda` `^2.4.3`. Earlier 2.4.x releases fail every request on a custom CloudFront origin with `ORIGIN_TOKEN must be set to a non-empty value`.
- Updated dependencies [7d6b2b8]
  - @beesolve/auth-service@2.4.0

## 1.2.4

### Patch Changes

- 3d512a5: Security hardening: `/setup` now claims the setup with a conditional put of a `setup-pending` item and binds it to the submitting browser through a `__Host-SETUP` cookie (SHA-256 of the token stored). Other browsers get 403, and concurrent requests can no longer create two admins. A failed admin creation can be retried from the same browser. See the getting-started guide for recovery.
- Updated dependencies [0f66aba]
- Updated dependencies [3d512a5]
- Updated dependencies [e381d58]
  - @beesolve/auth-service@2.3.0
  - @beesolve/cdk-constructs@3.0.0
  - @beesolve/analytics-processor@1.3.2
  - @beesolve/lambda-keep-active@2.3.2
  - @beesolve/email-service@2.0.2

## 1.2.3

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0
  - @beesolve/analytics-processor@1.3.1
  - @beesolve/lambda-keep-active@2.3.1
  - @beesolve/auth-service@2.1.1
  - @beesolve/email-service@2.0.1

## 1.2.2

### Patch Changes

- 037fa18: Security hardening: `/setup` now claims the setup with a conditional put of a `setup-pending` item and binds it to the submitting browser through a `__Host-SETUP` cookie (SHA-256 of the token stored). Other browsers get 403, and concurrent requests can no longer create two admins. A failed admin creation can be retried from the same browser. See the getting-started guide for recovery.
- Updated dependencies [037fa18]
  - @beesolve/auth-service@2.1.0

## 1.2.1

### Patch Changes

- 77f0424: Security hardening.

  - `dmarc-dashboard` and `email-service-dashboard`: `/setup` now claims the setup with a conditional put of a `setup-pending` item and binds it to the submitting browser through a `__Host-SETUP` cookie (SHA-256 of the token stored). Other browsers get 403, and concurrent requests can no longer create two admins. A failed admin creation can be retried from the same browser. See the getting-started guide for recovery.
  - All three dashboards send a `Content-Security-Policy` header through SvelteKit `kit.csp` (nonces for inline scripts). `email-service-dashboard` allows `https:` images and inline styles because its sandboxed email preview inherits the policy.
  - `dmarc-dashboard`: HTML-escape domain names in the invite email.

- Updated dependencies [77f0424]
- Updated dependencies [77f0424]
- Updated dependencies [77f0424]
- Updated dependencies [77f0424]
  - @beesolve/email-service@2.0.0
  - @beesolve/lambda-fetch-api@2.2.1
  - @beesolve/lambda-function-url-protection@2.0.0
  - @beesolve/auth-service@2.0.0

## 1.2.0

### Minor Changes

- f9f8f05: Add the optional `responseHeadersPolicy` prop to `AnalyticsDashboard`. It attaches a CloudFront response headers policy to the default behavior and every static asset behavior (requires `kit-on-lambda` 2.2.0 or later).

### Patch Changes

- Updated dependencies [6ec55ac]
  - @beesolve/lambda-function-url-protection@1.1.0

## 1.1.0

### Minor Changes

- 994213c: Deploy Lambda functions on the Node.js 26 runtime by using `Nodejs26Function` from `@beesolve/cdk-constructs`.

### Patch Changes

- Updated dependencies [994213c]
- Updated dependencies [994213c]
  - @beesolve/cdk-constructs@1.2.0
  - @beesolve/analytics-processor@1.3.0
  - @beesolve/lambda-keep-active@2.3.0
  - @beesolve/email-service@1.1.0
  - @beesolve/auth-service@1.2.0

## 1.0.3

### Patch Changes

- 58e032e: upgrade dependencies
- Updated dependencies [58e032e]
  - @beesolve/lambda-keep-active@2.2.3

## 1.0.2

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/analytics-processor@1.2.1
  - @beesolve/cdk-constructs@1.1.1
  - @beesolve/dynamo-helpers@1.0.1
  - @beesolve/helpers@1.0.1
  - @beesolve/lambda-fetch-api@2.1.6
  - @beesolve/lambda-function-url-protection@1.0.2
  - @beesolve/lambda-keep-active@2.2.2
  - @beesolve/auth-service@1.1.1
  - @beesolve/email-service@1.0.1

## 1.0.1

### Patch Changes

- fc1962a: Upgrade dependencies. The dashboards now use `kit-on-lambda` 2.0.1 with `@sveltejs/kit` 3.4.1 (all dashboards deploy on the Node.js runtime, so the Bun runtime changes do not apply).
- Updated dependencies [fc1962a]
  - @beesolve/lambda-keep-active@2.2.1

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

### Patch Changes

- Updated dependencies [58e7624]
- Updated dependencies [58e7624]
  - @beesolve/analytics-processor@1.0.0
  - @beesolve/cdk-constructs@1.0.0
  - @beesolve/helpers@1.0.0
  - @beesolve/dynamo-helpers@1.0.0
  - @beesolve/lambda-function-url-protection@1.0.0
  - @beesolve/auth-service@1.0.0
  - @beesolve/email-service@1.0.0
  - @beesolve/lambda-keep-active@2.1.15
  - @beesolve/lambda-fetch-api@2.1.4

## 0.8.3

### Patch Changes

- e879cb5: chore: upgrade dependencies
- Updated dependencies [e879cb5]
  - @beesolve/auth-service@0.20.3
  - @beesolve/lambda-keep-active@2.1.14

## 0.8.2

### Patch Changes

- 434e622: Redesign the dashboard controls and navigation for clarity, and fix related
  bugs:

  - Overview now has a single time navigator. The redundant "Previous / Next"
    window row is removed; the period picker's own arrows and year/month/day
    selects drive the window.
  - The period picker's selects are widened so the full year, month and day
    values are no longer clipped.
  - Granularity and traffic tier are now distinct, labelled chip groups inside a
    controls panel, each with a hover tooltip explaining what it does. The period
    picker always sits on its own row so the panel keeps a consistent shape across
    grains.
  - Breakdowns reuses the same controls panel and labelled chip groups, with
    human-readable dimension and granularity labels and a single compact caption.
  - URLs shows the total count of distinct URLs, and its table no longer wraps the
    "first seen" date or the action button onto two lines.
  - Watchlist opens a bucket's hits-trend in a modal dialog instead of rendering
    it above the (possibly off-screen) table, so a selection is always visible.
  - Settings "Invite user" is now a primary button that opens a dialog; the
    standalone `/settings/users/invite` route is removed and the invite form
    refreshes the user list in place instead of redirecting.
  - "About this data" is now an on-demand popover opened from a button on each
    page, scoped to the notes relevant to that page, instead of an always-present
    block at the bottom of every page.
  - Fix a client-side crash that rendered a 500 on every page: pages imported
    runtime values (`hourKey`, `parsePeriodKey`, `tiers`, `grains`, `dimensions`)
    from the `@beesolve/analytics-processor` barrel, which dragged its AWS SDK
    dependencies into the browser bundle and threw on `node:crypto.createHash`
    during hydration. These values now come from a small client-safe
    `periodKeys` module; server code still imports from the processor.
  - Fix a 400 on the hourly Breakdowns view: the status-URLs query rejected the
    four-segment hour period key (`YYYY-MM-DD-HH`); its validation now accepts it.

## 0.8.1

### Patch Changes

- 89c0328: Add a footer to every dashboard showing "Made with ❤️ by BeeSolve s.r.o." and
  the deployed package version (`v<version>`). The version is injected at build
  time from each package's `package.json` via a Vite `define` (`__APP_VERSION__`),
  so the running UI always reflects which published version is deployed.

## 0.8.0

### Minor Changes

- 4081a01: Add three-tier totals and breakdowns: `all` (every request, unchanged), `real`
  (successful HTML page views — `sc_content_type LIKE 'text/html%' AND sc_status
  BETWEEN 200 AND 299`), and `watch` (the active sitemap URL set). Each tier is
  stored in its own namespace (`totals#<tier>#…`, `breakdown#<tier>#…`) with its
  own applied-marker namespace, so the tiers are computed, rolled up, and
  backfilled independently and never collide. The `all` tier's keys are
  byte-identical to before.

  Processor:

  - `requiredRecordFields` and `columnMap` now include `sc_content_type` so the
    `real` tier can filter by content type. Consumers configuring CloudFront log
    delivery from `requiredRecordFields` must redeploy to deliver the new column;
    the `real` tier populates from that point forward (no historical backfill).
  - `buildHourlyQuery`/`runHourlyAthenaQuery` accept an optional `extraPredicate`;
    `processHour`, `applyDailyRollup`, and `applyMonthlyRollup` accept `tier` and
    `force`; the hourly/daily/monthly handlers now also compute the `real` and
    `watch` tiers.
  - The backfill CLI gains `--tier <all|real|watch>` (repeatable) and `--force`
    (reprocess ignoring the applied marker) for one-off tier recomputes.
  - The resolvers (`resolveTotalsLive`, `resolveBreakdownLive`,
    `classifyBucketState`) accept a `tier`, defaulting to `all`.
  - New `tierPredicates` module and `Tier`/`tiers`/`tierSegment` exports.
  - The v1→v2 compaction column map now carries `sc-content-type` (correctness for
    future compactions).

  Dashboard:

  - The Overview and Breakdowns pages gain a traffic-tier selector (All / Real /
    Sitemap) wired through the URL, threading `tier` into `getOverview` and
    `getBreakdown`.

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.
- Updated dependencies [010a478]
- Updated dependencies [0937ad2]
- Updated dependencies [4081a01]
  - @beesolve/analytics-processor@0.10.0
  - @beesolve/dynamo-helpers@0.2.2
  - @beesolve/helpers@0.2.2
  - @beesolve/lambda-function-url-protection@0.2.1
  - @beesolve/auth-service@0.20.2
  - @beesolve/email-service@0.5.8
  - @beesolve/cdk-constructs@0.9.0
  - @beesolve/lambda-keep-active@2.1.13

## 0.7.5

### Patch Changes

- 0354e08: Fix low-contrast tooltip text. The Tooltip surface used `--fg-1` (10% opacity
  foreground), making the explanation text nearly invisible in both light and dark
  mode. Use the full-strength `--fg` so the text meets the surface contrast.

## 0.7.4

### Patch Changes

- Updated dependencies [3f6a481]
  - @beesolve/analytics-processor@0.9.0

## 0.7.3

### Patch Changes

- Updated dependencies [45182c5]
  - @beesolve/analytics-processor@0.8.0

## 0.7.2

### Patch Changes

- 76e1086: Fix the status-code explanation being clipped inside the breakdown table. The
  graffiti `.tip` tooltip is absolutely positioned and was cut off by the table
  wrapper's `overflow-x: auto`. Use a native `title` tooltip instead, which the
  browser renders outside any scroll container.
- a86aac1: Add a reusable graffiti-styled `Tooltip` component that renders in the browser
  top layer via the Popover API, so it is never clipped by an ancestor's
  `overflow` (the problem that cut off the status-code explanation inside the
  scrollable breakdown table). It is anchored to its trigger with CSS anchor
  positioning, keyboard-focusable and described via `aria-describedby`, uses an
  SSR-safe id, and falls back to a native `title` tooltip when the Popover API is
  unavailable. The status-code breakdown now uses this component.

## 0.7.1

### Patch Changes

- 3bf4809: Reconcile sitemap watch entries immediately on save, and explain breakdown
  values in the UI.

  - Saving the sitemap URL now also triggers `syncSitemapNow`, so `source="sitemap"`
    watch entries are created right away instead of waiting for the next daily
    rollup. The watch list is refreshed so the new entries appear immediately.
  - The status-code breakdown now shows a tooltip explaining each HTTP status,
    including the CloudFront pseudo-status `0` (no response recorded — typically a
    viewer disconnect).
  - The country breakdown now shows the full country name (via `Intl.DisplayNames`)
    alongside the ISO code, falling back to the raw value for unknown codes.

- 170eacc: Make the watch pattern suffix slash-optional and show it in the list.

  - `addWatch` now accepts `/blog*` (split) and `/assets+` (group) in addition to
    `/blog/*` and `/assets/+` — the slash before the `*`/`+` suffix is optional.
  - The watchlist table in settings now renders each entry's full pattern
    (e.g. `/blog*`, `/assets+`) instead of only the bare matcher, so the
    split/group suffix is visible alongside the mode column.

- Updated dependencies [3bf4809]
  - @beesolve/analytics-processor@0.7.1

## 0.7.0

### Minor Changes

- 25b3bcf: Add URLs and Watchlist routes, cache and unique-visitor surfaces, watch
  management in Settings, and data-transparency UX; remove the sitemap route.

  - New `/urls` route: the URL directory (every URL served, with first-seen) and an
    admin "Add to watchlist" action per row.
  - New `/watch` route (replaces `/sitemap`): a ranked table per watch bucket
    (hits, bytes transferred, cache hit/miss/error ratio, bytes saved) with a
    status badge (`active`/`stopped`), `source` (sitemap/manual), per-bucket trend
    chart, grain switcher, and period picker.
  - Settings gains watchlist management: add manual patterns with `*` (split) / `+`
    (group) sugar, stop/resume, and delete (manual only). All writes go through the
    processor SDK handler and are admin-gated.
  - Overview gains a cache hit/miss/error ratio panel (correct at every grain) and
    a site-wide approximate unique-visitor figure (day/month only, shown per
    period and never summed; omitted at hour/year).
  - The Status breakdown gains a "URLs that errored / were redirected" view driven
    by watch metrics (class only: redirect / client+server error).
  - New "About this data" disclosure and inline cues stating processing lag,
    hourly retention window, daily sitemap sync, watch-forward semantics, and
    approximate/non-summable uniques. Lag and retention render from the deployed
    config via two new env vars (`ANALYTICS_PROCESSING_LAG_HOURS`,
    `ANALYTICS_HOURLY_TTL_DAYS`).
  - The top navigation highlights the active section (solid-primary pill,
    `aria-current="page"`, readable in light and dark), matching sub-routes to
    their parent section.
  - BREAKING: the `/sitemap` route and the legacy top-paths breakdown view are
    removed; the breakdown dimensions are now status, country, and device.

- def7f18: Add a decoupled SDK write path to `@beesolve/analytics-processor` and route the
  dashboard's sitemap-URL write through it.

  `@beesolve/analytics-processor` now ships a processor-owned SDK handler Lambda
  with read/write access to the analytics table, invoked through a typed
  `AnalyticsClient` from the new `@beesolve/analytics-processor/sdk` export. The
  client exposes `updateSitemapUrl({ sitemapUrl })`, which dispatches to the
  handler via synchronous Lambda invocation (mirroring the `@beesolve/auth-service`
  SDK pattern). The CDK construct's `grantRead(handler)` method is renamed to
  `grantAccess(handler)`: it still grants read-only access to the table and sets
  the `ANALYTICS_TABLE_NAME`/`ANALYTICS_REVERSE_INDEX` env vars, and additionally
  grants invoke on the SDK handler and sets `BEESOLVE_ANALYTICS_SDK_HANDLER_ARN`.

  `@beesolve/analytics-dashboard` keeps read-only table access and now routes the
  `setSitemapUrl` form action through `AnalyticsClient.updateSitemapUrl` instead of
  writing to DynamoDB directly (the dashboard handler has no write permission). The
  dashboard now requires the `BEESOLVE_ANALYTICS_SDK_HANDLER_ARN` environment
  variable, wired automatically by `AnalyticsProcessor.grantAccess`.

### Patch Changes

- Updated dependencies [def7f18]
- Updated dependencies [25b3bcf]
  - @beesolve/analytics-processor@0.7.0

## 0.6.0

### Minor Changes

- baee73b: Replace the sitemap two-month comparison with a hit-trends view. The page now
  has a Daily / Monthly / Yearly grain switcher plus the shared period picker
  (matching the breakdown and overview pages), a ranked per-URL hits table for the
  selected period, and a per-URL trend bar chart when a path is selected. Daily and
  monthly values come straight from the stored monthly sitemap items (per-day `dNN`
  attributes and the month total); yearly sums the twelve months in memory. Hourly
  is intentionally omitted because the sitemap store keeps no per-hour data.

## 0.5.2

### Patch Changes

- ff814b2: Rebuild against `@beesolve/analytics-processor@0.6.2` to fix a 500 on the sitemap
  view.

  The dashboard bundles the processor's `SitemapUrlStats` model, and
  `sitemap.remote.ts` calls `getForMonth`. Before the processor fix, that query
  returned the monthly totals rollup (`totals#month`) alongside the sitemap-url
  records because both share the `YYYY-MM` reverse-index sort key, and parsing
  threw `Malformed stored sitemap url stat record`. Picking up the processor patch
  scopes the query to `sitemapurl#` records.

## 0.5.1

### Patch Changes

- Updated dependencies [99d7a13]
  - @beesolve/analytics-processor@0.6.0

## 0.5.0

### Minor Changes

- ed53ed0: Add a Settings admin page and a sitemap comparison view.

  - The admin area moves from `/users` to `/settings`, combining user management (list, invite, edit) with a sitemap configuration form to view and edit the `sitemapUrl`.
  - New `/sitemap` page compares two months of per-URL hits joined by path, sorted by the later month's hits, with a nav link alongside Overview and Breakdowns.
  - `SitemapUrlStats` is wired into `event.locals.services` for the new remote queries.

### Patch Changes

- Updated dependencies [1947290]
  - @beesolve/analytics-processor@0.5.0

## 0.4.0

### Minor Changes

- bd6b5d8: Correct partial-period aggregation and surface bucket processing state.

  Processor:

  - Partial periods are now computed from exactly one grain finer, following only the current edge deeper: a partial month sums the stored day aggregates for its finished days plus the live current day (which sums hours), and a partial year sums stored month aggregates plus the live current month. A partial month no longer fans out to hourly records for its finished days, keeping the read count bounded (a year touches ~12 months + ~31 days + ~24 hours) and the request sub-second.
  - Add `classifyBucketState` / `BucketState` (`sealed` | `partial` | `pending`) so a finalized zero-traffic bucket can be told apart from one that has not been processed yet. Classification is marker-driven.

  Dashboard:

  - The overview chart distinguishes the three bucket states: final (solid), in-progress/partial (striped), and awaiting-processing/pending (a faint dashed ghost), with a legend and explanatory tooltips, so empty-because-no-data reads differently from empty-because-not-yet-calculated.

### Patch Changes

- Updated dependencies [bd6b5d8]
  - @beesolve/analytics-processor@0.4.0

## 0.3.0

### Minor Changes

- ef6f582: Dashboard UX improvements and on-the-fly partial aggregation.

  Processor:

  - Add `Config` model persisting the earliest ingested hour (`system#config` / `analytics`) so the dashboard can clamp navigation to a known start boundary. `processHour` records it on first data, and the backfill moves it earlier when older hours are ingested.
  - Add `resolveTotalsLive` / `resolveBreakdownLive`: an in-progress period (and any past period still missing its rollup marker) is computed on the fly from the grain below it, so the current day sums the hours ingested so far and the current month folds down through the current day. Sealed past periods are read from their stored rollup.
  - Add `parsePeriodKey` / `grainForPeriodKey` time helpers.

  Dashboard:

  - Overview and breakdown screens now compute the current, not-yet-rolled-up period live instead of showing it empty.
  - Period/grain state moved into URL parameters so views are bookmarkable.
  - Replace the free-text period input with a clamped picker (year/month/day/hour dropdowns) that jumps directly to any point in `[start, now]` and never navigates before the first record or into the future.
  - Time buckets are shown as human, local-timezone labels (an hour bucket reads as the clock range it spans) instead of the internal `YYYY-MM-DD-HH` key.
  - Fix unreadable selected breakdown/grain buttons.
  - Bar-chart tooltips now use the graffiti `.tooltip` component.

### Patch Changes

- Updated dependencies [ef6f582]
  - @beesolve/analytics-processor@0.3.0

## 0.2.6

### Patch Changes

- Updated dependencies [a185bd5]
  - @beesolve/cdk-constructs@0.8.0
  - @beesolve/analytics-processor@0.2.4
  - @beesolve/lambda-keep-active@2.1.12
  - @beesolve/auth-service@0.20.1
  - @beesolve/email-service@0.5.7

## 0.2.5

### Patch Changes

- b80dac0: Update dependencies. Bump `kit-on-lambda` to `^1.1.2`, which generates a Lambda
  handler that imports `@beesolve/lambda-function-url-protection/runtime`; that
  package is now declared as a dependency so the adapter's bundle resolves it.
  Also refreshes `vite` to `^8.3.4`.
- Updated dependencies [ef844f6]
- Updated dependencies [b80dac0]
  - @beesolve/auth-service@0.20.0
  - @beesolve/lambda-keep-active@2.1.11

## 0.2.4

### Patch Changes

- Updated dependencies [b34d2a6]
  - @beesolve/cdk-constructs@0.7.0
  - @beesolve/analytics-processor@0.2.3
  - @beesolve/lambda-keep-active@2.1.10
  - @beesolve/auth-service@0.19.3
  - @beesolve/email-service@0.5.6

## 0.2.3

### Patch Changes

- Updated dependencies [09efb63]
  - @beesolve/cdk-constructs@0.6.0
  - @beesolve/analytics-processor@0.2.2
  - @beesolve/lambda-keep-active@2.1.9
  - @beesolve/auth-service@0.19.2
  - @beesolve/email-service@0.5.5

## 0.2.2

### Patch Changes

- Updated dependencies [b868372]
  - @beesolve/cdk-constructs@0.5.0
  - @beesolve/analytics-processor@0.2.1
  - @beesolve/lambda-keep-active@2.1.8
  - @beesolve/auth-service@0.19.1
  - @beesolve/email-service@0.5.4

## 0.2.1

### Patch Changes

- Updated dependencies [3666a2a]
  - @beesolve/auth-service@0.19.0

## 0.2.0

### Minor Changes

- e1fff17: Add `@beesolve/analytics-dashboard` — a SvelteKit app, published as a CDK construct, for
  viewing CloudFront traffic analytics.

  The dashboard reads the `@beesolve/analytics-processor` DynamoDB table read-only (bounded
  `Query` calls, never `Scan`) and renders overview totals (hits, success, errors, bytes) across
  hourly/daily/monthly/yearly grains with rolling prev/next windows, plus per-dimension
  breakdowns (HTTP status, country, device, top paths). It runs on `kit-on-lambda` behind
  `AuthGateway` email-code authentication and uses `@drop-in/graffiti` for UI.

  `./cdk` exports the `AnalyticsDashboard` construct, which provisions the SvelteKit Lambda,
  CloudFront distribution with auth-cookie enforcement and an `/auth/*` behavior, an SES-backed
  auth-events consumer for OTP emails, and a dedicated DynamoDB table (+ reverse GSI) for the
  dashboard's own `Users`/`Setup` records (wired via `ANALYTICS_USERS_TABLE` /
  `ANALYTICS_USERS_REVERSE_INDEX`), while taking read-only access to the processor's analytics
  table through `processor.grantRead(handler)`.

### Patch Changes

- Updated dependencies [6fc65b5]
- Updated dependencies [6fc65b5]
- Updated dependencies [029b8eb]
- Updated dependencies [dfc3824]
  - @beesolve/analytics-processor@0.2.0
  - @beesolve/cdk-constructs@0.4.0
  - @beesolve/lambda-keep-active@2.1.7
  - @beesolve/auth-service@0.18.1
  - @beesolve/email-service@0.5.3
