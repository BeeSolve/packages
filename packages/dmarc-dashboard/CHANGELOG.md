# @beesolve/dmarc-dashboard

## 1.5.2

### Patch Changes

- 0d59af9: The Content Security Policy restricts `frame-src`, `media-src`, `worker-src` and `manifest-src` to `'self'`. `strictCsp()` from kit-on-lambda sets no `default-src`, so these directives had no restriction since the move to the strict policy. The dashboards load frames (the email preview), media, workers and manifests only from their own origin, so nothing changes for them.
- 0d59af9: `cdk synth` now fails with "auth.frontendUri is missing - the dashboard needs @beesolve/auth-service >= 2.4.0" when the `AuthGateway` passed as `auth` comes from an older `@beesolve/auth-service`. Before, the handler was deployed without `ORIGIN`, and SvelteKit rejected every form and remote function call with `403` ("Cross-site remote requests are forbidden").

## 1.5.1

### Patch Changes

- c5192d1: Only record DKIM selectors of signatures made by the report's domain. Reports also list signatures by other domains (for example the extra `amazonses.com` signature SES adds), and checking those selectors under the report's domain produced a false "DKIM selector is not published" warning.

  The IP backfill ("Refresh IP details") now also rebuilds a domain's stored selectors from its reports, which removes selectors recorded before this fix. Run it, then "Refresh DNS", to clear an existing false warning.

- Updated dependencies [c5192d1]
  - @beesolve/dmarc-consumer@1.2.4

## 1.5.0

### Minor Changes

- 7d6b2b8: The shared dashboard UI, server code and CDK wiring now come from the private `@beesolve/dashboard-kit`, which is bundled at build time. The existing resources keep their logical ids. User-visible wording: the invitation e-mail keeps its subject ("You've been invited to DMARC Dashboard"), but the signature separator is now a hyphen instead of an em dash. The first admin created by setup is stored without a `domains` attribute instead of an empty list, because reads default to `[]`.

  The dashboard Lambda now rejects requests that did not come through CloudFront. A generated `OriginToken` secret is set as `ORIGIN_TOKEN` on the handler and sent by CloudFront as the `x-origin-token` header, so direct calls to the `execute-api` URL get `403`. Only new resources are added; existing logical ids are unchanged.

  The dashboard now serves a strict Content Security Policy without `unsafe-inline` for styles: inline `style` attributes were converted to classes and SVG. Unless you pass `responseHeadersPolicy`, the construct creates a CloudFront response headers policy (logical id `DashboardResponseHeadersPolicy...`) that sends `frame-ancestors`, `base-uri`, `form-action` and `object-src` as a real header. CloudFront allows 20 custom response headers policies per account, so pass a shared policy when many stacks live in one account. A custom `responseHeadersPolicy` replaces the default one, so it must set `frame-ancestors` and the other strict CSP security headers itself.

  The dashboard handler now gets `ORIGIN` set to the `AuthGateway` frontend URI. Without it, `@beesolve/lambda-fetch-api` built request URLs from the API Gateway host and SvelteKit rejected every form and remote function call as cross-site with `403`.

### Patch Changes

- 7d6b2b8: Require `kit-on-lambda` `^2.4.3`. Earlier 2.4.x releases fail every request on a custom CloudFront origin with `ORIGIN_TOKEN must be set to a non-empty value`.
- Updated dependencies [7d6b2b8]
  - @beesolve/auth-service@2.4.0

## 1.4.2

### Patch Changes

- Updated dependencies [0f66aba]
- Updated dependencies [3d512a5]
- Updated dependencies [3d512a5]
- Updated dependencies [e381d58]
  - @beesolve/auth-service@2.3.0
  - @beesolve/ip-info@1.2.0
  - @beesolve/cdk-constructs@3.0.0
  - @beesolve/dmarc-consumer@1.2.3
  - @beesolve/lambda-keep-active@2.3.2
  - @beesolve/realtime-server@0.2.2
  - @beesolve/email-service@2.0.2

## 1.4.1

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0
  - @beesolve/dmarc-consumer@1.2.2
  - @beesolve/lambda-keep-active@2.3.1
  - @beesolve/realtime-server@0.2.1
  - @beesolve/auth-service@2.1.1
  - @beesolve/email-service@2.0.1

## 1.4.0

### Minor Changes

- 77f0424: Security hardening.

  - `dmarc-dashboard` and `email-service-dashboard`: `/setup` now claims the setup with a conditional put of a `setup-pending` item and binds it to the submitting browser through a `__Host-SETUP` cookie (SHA-256 of the token stored). Other browsers get 403, and concurrent requests can no longer create two admins. A failed admin creation can be retried from the same browser. See the getting-started guide for recovery.
  - All three dashboards send a `Content-Security-Policy` header through SvelteKit `kit.csp` (nonces for inline scripts). `email-service-dashboard` allows `https:` images and inline styles because its sandboxed email preview inherits the policy.
  - `dmarc-dashboard`: HTML-escape domain names in the invite email.

### Patch Changes

- Updated dependencies [77f0424]
- Updated dependencies [77f0424]
- Updated dependencies [77f0424]
- Updated dependencies [77f0424]
- Updated dependencies [77f0424]
- Updated dependencies [77f0424]
  - @beesolve/dmarc-parser@1.1.0
  - @beesolve/email-service@2.0.0
  - @beesolve/lambda-fetch-api@2.2.1
  - @beesolve/lambda-function-url-protection@2.0.0
  - @beesolve/ip-info@1.0.2
  - @beesolve/auth-service@2.0.0

## 1.3.0

### Minor Changes

- aedf2ab: Add the optional `responseHeadersPolicy` prop to `DmarcDashboard`. It attaches a CloudFront response headers policy to the default behavior and every static asset behavior (requires `kit-on-lambda` 2.2.0 or later).

### Patch Changes

- Updated dependencies [a9b6c17]
  - @beesolve/auth-service@1.5.0

## 1.2.1

### Patch Changes

- Updated dependencies [1c9a081]
- Updated dependencies [70b010e]
  - @beesolve/auth-service@1.3.1
  - @beesolve/realtime-core@0.2.0
  - @beesolve/realtime-server@0.2.0
  - @beesolve/realtime-client@0.2.0
  - @beesolve/dmarc-consumer@1.2.1

## 1.2.0

### Minor Changes

- fca0866: Live job status in the DMARC dashboard. `DmarcDashboard` accepts `realtime: { scope }`, which adds an IoT Core WebSocket behind CloudFront so the domain page refreshes when an IP backfill or DNS refresh finishes. `DmarcConsumer.grantRealtime(realtime)` lets the tasks worker publish the new `jobRunChanged` channel, exported from `@beesolve/dmarc-consumer/realtime`. The realtime authorizer of `@beesolve/auth-service` now hashes a session `userId` that is not a valid realtime id (an email address, for example) instead of denying the connection. `EmailServiceDashboard` accepts the same `realtime: { scope }` prop and pushes message changes to the overview, messages list and message detail pages.

### Patch Changes

- Updated dependencies [fca0866]
  - @beesolve/dmarc-consumer@1.2.0
  - @beesolve/auth-service@1.3.0

## 1.1.0

### Minor Changes

- 994213c: Deploy Lambda functions on the Node.js 26 runtime by using `Nodejs26Function` from `@beesolve/cdk-constructs`.

### Patch Changes

- Updated dependencies [994213c]
- Updated dependencies [994213c]
  - @beesolve/cdk-constructs@1.2.0
  - @beesolve/lambda-keep-active@2.3.0
  - @beesolve/email-service@1.1.0
  - @beesolve/auth-service@1.2.0
  - @beesolve/dmarc-consumer@1.1.0

## 1.0.3

### Patch Changes

- 58e032e: upgrade dependencies
- Updated dependencies [58e032e]
  - @beesolve/dmarc-parser@1.0.3
  - @beesolve/lambda-keep-active@2.2.3

## 1.0.2

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/cdk-constructs@1.1.1
  - @beesolve/dmarc-consumer@1.0.1
  - @beesolve/dmarc-parser@1.0.2
  - @beesolve/ip-info@1.0.1
  - @beesolve/lambda-fetch-api@2.1.6
  - @beesolve/lambda-function-url-protection@1.0.2
  - @beesolve/lambda-keep-active@2.2.2
  - @beesolve/auth-service@1.1.1
  - @beesolve/email-service@1.0.1

## 1.0.1

### Patch Changes

- fc1962a: Upgrade dependencies. The dashboards now use `kit-on-lambda` 2.0.1 with `@sveltejs/kit` 3.4.1 (all dashboards deploy on the Node.js runtime, so the Bun runtime changes do not apply).
- Updated dependencies [fc1962a]
  - @beesolve/dmarc-parser@1.0.1
  - @beesolve/lambda-keep-active@2.2.1

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/cdk-constructs@1.0.0
  - @beesolve/dmarc-consumer@1.0.0
  - @beesolve/dmarc-parser@1.0.0
  - @beesolve/ip-info@1.0.0
  - @beesolve/lambda-function-url-protection@1.0.0
  - @beesolve/auth-service@1.0.0
  - @beesolve/email-service@1.0.0
  - @beesolve/lambda-keep-active@2.1.15
  - @beesolve/lambda-fetch-api@2.1.4

## 0.10.11

### Patch Changes

- e879cb5: chore: upgrade dependencies
- Updated dependencies [e879cb5]
  - @beesolve/auth-service@0.20.3
  - @beesolve/dmarc-parser@0.1.6
  - @beesolve/lambda-keep-active@2.1.14

## 0.10.10

### Patch Changes

- 89c0328: Add a footer to every dashboard showing "Made with ❤️ by BeeSolve s.r.o." and
  the deployed package version (`v<version>`). The version is injected at build
  time from each package's `package.json` via a Vite `define` (`__APP_VERSION__`),
  so the running UI always reflects which published version is deployed.

## 0.10.9

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.
- Updated dependencies [010a478]
- Updated dependencies [0937ad2]
  - @beesolve/dmarc-consumer@0.4.6
  - @beesolve/dmarc-parser@0.1.5
  - @beesolve/ip-info@0.3.1
  - @beesolve/lambda-function-url-protection@0.2.1
  - @beesolve/auth-service@0.20.2
  - @beesolve/email-service@0.5.8
  - @beesolve/cdk-constructs@0.9.0
  - @beesolve/lambda-keep-active@2.1.13

## 0.10.8

### Patch Changes

- 25b3bcf: Highlight the active section in the top navigation. Each nav link now reflects
  the current route with a solid-primary pill, medium weight, and
  `aria-current="page"`, matching sub-routes to their parent section (e.g. a
  drill-down page keeps its section highlighted). The active state is readable in
  both light and dark themes.
- Updated dependencies [25b3bcf]
  - @beesolve/ip-info@0.3.0
  - @beesolve/dmarc-consumer@0.4.5

## 0.10.7

### Patch Changes

- Updated dependencies [a185bd5]
  - @beesolve/cdk-constructs@0.8.0
  - @beesolve/dmarc-consumer@0.4.4
  - @beesolve/lambda-keep-active@2.1.12
  - @beesolve/auth-service@0.20.1
  - @beesolve/email-service@0.5.7

## 0.10.6

### Patch Changes

- b80dac0: Update dependencies. Bump `kit-on-lambda` to `^1.1.2`, which generates a Lambda
  handler that imports `@beesolve/lambda-function-url-protection/runtime`; that
  package is now declared as a dependency so the adapter's bundle resolves it.
  Also refreshes `vite` to `^8.3.4`.
- Updated dependencies [ef844f6]
- Updated dependencies [b80dac0]
- Updated dependencies [b80dac0]
  - @beesolve/auth-service@0.20.0
  - @beesolve/dmarc-parser@0.1.4
  - @beesolve/lambda-keep-active@2.1.11

## 0.10.5

### Patch Changes

- Updated dependencies [b34d2a6]
  - @beesolve/cdk-constructs@0.7.0
  - @beesolve/dmarc-consumer@0.4.3
  - @beesolve/lambda-keep-active@2.1.10
  - @beesolve/auth-service@0.19.3
  - @beesolve/email-service@0.5.6

## 0.10.4

### Patch Changes

- Updated dependencies [09efb63]
  - @beesolve/cdk-constructs@0.6.0
  - @beesolve/dmarc-consumer@0.4.2
  - @beesolve/lambda-keep-active@2.1.9
  - @beesolve/auth-service@0.19.2
  - @beesolve/email-service@0.5.5

## 0.10.3

### Patch Changes

- Updated dependencies [b868372]
  - @beesolve/cdk-constructs@0.5.0
  - @beesolve/dmarc-consumer@0.4.1
  - @beesolve/lambda-keep-active@2.1.8
  - @beesolve/auth-service@0.19.1
  - @beesolve/email-service@0.5.4

## 0.10.2

### Patch Changes

- Updated dependencies [3666a2a]
  - @beesolve/auth-service@0.19.0

## 0.10.1

### Patch Changes

- dfc3824: Import `IpInfoCache` from the new shared `@beesolve/ip-info` package instead of the
  `@beesolve/dmarc-consumer/ip-info` subpath (which has been removed). The dashboard still
  depends on `@beesolve/dmarc-consumer` for its DMARC domain models. No behavior change.
- Updated dependencies [029b8eb]
- Updated dependencies [dfc3824]
- Updated dependencies [dfc3824]
  - @beesolve/cdk-constructs@0.4.0
  - @beesolve/dmarc-consumer@0.4.0
  - @beesolve/ip-info@0.2.0
  - @beesolve/lambda-keep-active@2.1.7
  - @beesolve/auth-service@0.18.1
  - @beesolve/email-service@0.5.3

## 0.10.0

### Minor Changes

- bfba5e1: Migrate the dashboard data layer to SvelteKit remote functions.

  All `+page.server.ts` `load` functions and form `actions` are replaced by `query` / `form` / `command` definitions in `src/lib/remote/*.remote.ts`, organized by domain area (`domains`, `reports`, `stats`, `users`, `setup`). URL filters become Valibot-validated query arguments, mutations use the default (unnamed) `form()` semantics with single-flight `query(...).refresh()`, and domain-error-to-HTTP mapping is centralized in `src/lib/server/httpErrors.ts` (`toRemoteError` / `requireUser`). Environment variables now resolve through `src/env.ts` (`defineEnvVars`) and `$app/env/private`.

  The `createSessionHandle` auth boundary, the `/auth/*` flows, and `ssr.external: ["@beesolve/lambda-fetch-api"]` are unchanged. This is an internal data-layer refactor with no change to the exported CDK construct API or deployment behavior.

## 0.9.0

### Minor Changes

- 58111f6: Migrate the dashboard to SvelteKit 3 (requires `@sveltejs/kit` ^3 and `kit-on-lambda` ^1).

  SvelteKit 3 no longer reads `svelte.config.js`, so the adapter and `paths` configuration now live in the `sveltekit(...)` plugin options inside `vite.config.ts`, and the `svelte.config.js` file has been removed. The removed `$lib` alias is replaced by a `#lib` Node subpath import (declared in `package.json` `imports`) with explicit file extensions. `tsconfig.json` now extends `$app/tsconfig`. The `Handle` type is imported from `@sveltejs/kit/hooks`, deprecated `json()` responses use `Response.json()`, and reads of the now-readonly `page.url.searchParams` were updated. The app's `typescript` devDependency is pinned to `~6.0.3` because the SvelteKit toolchain (`svelte-kit sync`, `svelte-check`) is not yet compatible with the TypeScript 7 native compiler.

### Patch Changes

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

- Updated dependencies [58111f6]
- Updated dependencies [fa73c6b]
- Updated dependencies [58111f6]
- Updated dependencies [b9e6f26]
  - @beesolve/auth-service@0.18.0
  - @beesolve/dmarc-parser@0.1.3
  - @beesolve/lambda-keep-active@2.1.6
  - @beesolve/cdk-constructs@0.3.2
  - @beesolve/dmarc-consumer@0.3.2
  - @beesolve/email-service@0.5.2
  - @beesolve/lambda-fetch-api@2.1.2

## 0.8.0

### Minor Changes

- d3ad659: Send a notification email on an unregistered sign-in attempt.

  The auth-events consumer now reacts to `UnsuccessfulAuth` events with `code: "emailNotRegistered"` (emitted by `@beesolve/auth-service` when a sign-in is completed for an address that has no account while sign-up is disabled) by emailing the attempted address to tell them someone tried to sign in with their email and that they should contact an administrator. Other `UnsuccessfulAuth` reasons continue to be logged only.

### Patch Changes

- Updated dependencies [d3ad659]
  - @beesolve/auth-service@0.17.0

## 0.7.2

### Patch Changes

- Updated dependencies [c769f00]
- Updated dependencies [f491d6b]
  - @beesolve/auth-service@0.16.0

## 0.7.1

### Patch Changes

- cf7de0c: Add `@beesolve/lambda-keep-active` as a direct dependency.

  The `kit-on-lambda` adapter generates a Lambda handler that imports `@beesolve/lambda-keep-active/runtime`. Without declaring the package as a dependency, esbuild fails to resolve the import during the production build under a clean install (as in CI), breaking the lambda bundle.

- a9e5037: Migrate hand-rolled UI to graffiti design-system components across the dashboard.

  - Summary-card grids (overview, domain detail, stats) use graffiti's Card Grid (`.layout-card`) instead of custom grid CSS; the stats bar chart is unchanged.
  - Back links on the domain and report detail pages are now graffiti Breadcrumbs, and the domain "Load more" link uses `.button.ghost` to match the rest of the UI.
  - The report metadata panel and domain setup-health panel adopt graffiti Card (`.card`), keeping their small toolbar head rows layered on top.
  - Data tables use graffiti's Table wrapper (`.table`), removing the custom `.table-scroll` shim from the layout; row-status tints (`.row-warn` / `.row-fail`) are preserved.

  Also fixes breadcrumb rendering: the breadcrumb list now aligns flush with the page heading (the default `<ul>` indent is reset), the domain-page actions menu is vertically aligned, and the report-detail "View Raw JSON" action moves to the top-right corner to match the domain page.

  No behavior changes — data loading, forms, dialogs, and the calendar are untouched. The layout scaffold was intentionally left hand-rolled (graffiti App Shell would regress the whole-page scroll model).

## 0.7.0

### Minor Changes

- 81699f3: Clean up the domain detail view and its setup-health presentation.

  - The "Refresh DNS" and "Refresh IP details" controls move into a single vertical-dots (⋮) actions menu in the top-right of the domain view. Each item carries a short inline explanation and its last-run status, and opens a proceed/cancel confirmation dialog before enqueuing the background refresh. The header no longer surfaces these secondary actions as prominent buttons.
  - Before a domain's DNS has ever been checked, the setup-health area no longer shows misleading "No DMARC record found" / "No SPF record found" findings. Instead it renders a neutral "DNS not checked yet" onboarding state with an inline "Check DNS" action, while report-derived findings (e.g. spoofing blocked) still show. Empty DNS metric chips are hidden until DNS is read.
  - Setup-health is now presented in its own card panel, and the advisory findings align their severity pills and text into a consistent column.
  - The raw-report JSON dialog no longer overlaps its close and Copy buttons, and Copy now shows a transient "Copied" confirmation.
  - Wide data tables keep a stable scrollbar gutter and, on narrow screens, show a "scroll →" hint.

## 0.6.1

### Patch Changes

- 1187a26: Internal refactor after the DNS advisory feature; no public API or behaviour change.

  - `dmarc-consumer`: extracted shared internals — `beginRun` (guarded run-start) now used by both `AdminSdk` start methods and the DNS cron, a `withJobFailure` wrapper shared by the backfill and DNS-refresh workers, and a shared `errorMessage` helper. Removed dead re-exports from the consumer handler module.
  - `dmarc-dashboard`: extracted a shared `LastRunStatus` component, an `ipOrigin` helper, an `encodeReportKey`/`decodeReportKey` pair, and a `requireUser`/`requireDomainAccess` server access guard, deduplicating logic across routes.

- Updated dependencies [1187a26]
- Updated dependencies [2572ed0]
  - @beesolve/dmarc-consumer@0.3.1

## 0.6.0

### Minor Changes

- 4dd7cfe: Add DNS setup guidance and reframe the pass-rate presentation.

  - New "Setup health" panel on the domain detail page: plain-language findings derived from live DNS (DMARC policy, SPF qualifier and lookup count, DKIM selector presence) combined with observed report behaviour, plus a positively-framed "spoofing blocked" note. Degrades gracefully when DNS has not been read.
  - A compact resolved-DNS summary with a "Refresh DNS" button that enqueues a background refresh (SSR only reads the cached DNS field — it never resolves DNS in the request path).
  - The "Refresh IP details" control moves from the overview to the domain detail page, next to the Source IP table. Both refresh controls post a single default form action distinguished by a hidden `intent` field (no named actions, per the CloudFront/Lambda constraint).
  - The overview drops the "Sender origins" column and no longer alarm-colours the disposition-based "pass rate". That metric is relabelled "Delivered / not actioned" and shown neutrally across the overview, domain detail, and single-report pages, so a heavily-spoofed domain that DMARC is correctly rejecting no longer reads as broken.

### Patch Changes

- Updated dependencies [4dd7cfe]
  - @beesolve/dmarc-consumer@0.3.0

## 0.5.2

### Patch Changes

- 8b821bc: chore: upgrade dependencies
- Updated dependencies [8b821bc]
  - @beesolve/dmarc-parser@0.1.2

## 0.5.1

### Patch Changes

- Updated dependencies [936adc3]
  - @beesolve/email-service@0.5.0

## 0.5.0

### Minor Changes

- 5c417d7: Scope auth EventBridge events per application to prevent cross-app OTP email cross-talk.

  `AuthGateway`/`AuthService`:

  - New optional `appId` prop — the only knob. When set, the auth event `source` becomes `beesolve.auth.<appId>` instead of the default `beesolve.auth.api`, so two apps sharing an event bus no longer both receive each other's `EmailCodeAuth` events. The source string is computed once by the construct, exposed as the public `eventSource` field, and injected into the auth handler as `EVENT_SOURCE`.
  - Expose the resolved `eventSource` and the resolved `eventBus` (`IEventBus`) as public fields so consumers can subscribe to the exact source and bind rules to the exact bus the deployment uses.
  - No exported source helpers and no explicit `eventSource` input prop — the source format lives in a single place.

  `EmailServiceDashboard` / `DmarcDashboard`:

  - Their auth-events rule binds to `props.auth.eventBus` and filters on `props.auth.eventSource`, so it matches whether the auth deployment uses the default bus, a custom bus (`eventBusArn`), and/or a distinct `appId`. Previously the rule was hardcoded to `source: ["beesolve.auth.api"]` on the default bus, which silently stopped delivering OTP emails when auth was moved to a custom bus.
  - `EmailServiceDashboard` drops its `eventBusName` prop. SES configuration-set event destinations can only target the account `default` bus, so the email-events rule (and the internal `Emails` construct) must stay on `default`; auth isolation is configured via the `auth` construct instead. Isolate the dashboard's own sign-in flow by giving its `AuthGateway` a dedicated `eventBusArn` (and/or `appId`); the displayed delivery-status events continue to arrive on the default bus.

### Patch Changes

- Updated dependencies [5c417d7]
  - @beesolve/auth-service@0.15.0

## 0.4.8

### Patch Changes

- 9916ab5: Convert the users-list delete form from a named `?/delete` action to the default form action. Named SvelteKit actions use `?/name` in the URL, and the `/` in the query string is rejected/misrouted by CloudFront in the kit-on-lambda deployment, so the delete button could fail behind CloudFront. Using the default action avoids the issue.
- Updated dependencies [b827446]
- Updated dependencies [22f3dce]
  - @beesolve/email-service@0.4.1

## 0.4.7

### Patch Changes

- 57e9f14: Upgrade `kit-on-lambda` to `^0.8.1` and tidy up a few route loaders:

  - Gate the entire authenticated nav block on `data.user != null` so nav links only render for signed-in users, with the admin-only links nested inside.
  - Parallelize independent data fetches with `Promise.all` in the home page loader (domains + backfill statuses) and the user-edit action (update domains + type).
  - Keep the user lookup and its dependent logic inside the `try` block on the user-edit loader so the 404 boundary stays tight.

## 0.4.6

### Patch Changes

- c83156a: Make the dashboard mobile friendly.

  - Wrap all data tables (domain overview, source IPs, authorized senders,
    reports, report records, processing stats, users) in a shared
    `.table-scroll` container so wide tables scroll horizontally within their
    own bounds instead of forcing the whole page to scroll sideways on narrow
    screens.
  - Make the header nav responsive: below 40rem it wraps onto multiple rows and
    tightens spacing so the brand, links, and actions stay reachable.
  - Add a viewport guard (`min-width: 0` on the main container) so no child can
    force the page wider than the viewport.

## 0.4.5

### Patch Changes

- 105a989: Support running the dashboard locally against the real backend.

  - Inject a DEV-only fake session (guarded by `import.meta.env.DEV`) built from a
    `DEV_USER_EMAIL` env var, so `bun run dev` resolves a real user without a
    sign-in flow. Compiled out of the deployed Lambda bundle.
  - `dev` script now runs `bun --env-file=.env.local vite dev` so the local env is
    loaded into `process.env` before the SDK clients parse it at import.
  - Add `.env.local.example` documenting the full env surface and a Local
    Development section to the README.
  - Add `docs/ipinfo-setup.md` explaining how to obtain and configure an
    ipinfo.io Lite API key for source IP enrichment, locally and in a deployment.

- Updated dependencies [7b49cc3]
  - @beesolve/auth-service@0.14.2

## 0.4.4

### Patch Changes

- 8bcf6d8: Bump `kit-on-lambda` to `^0.7.0`, which serves static assets from a REST S3
  origin with Origin Access Control instead of an S3 website origin. Missing
  assets now return a clean 404 with the correct Content-Type instead of an HTML
  fallback, so a version skew or partial upload no longer manifests as
  "Importing a module script failed" / silent styling breakage. The assets
  bucket also becomes fully private.

## 0.4.3

### Patch Changes

- f7f484c: Fix the theme toggle in the production build. Vite 8 uses lightningcss as its
  CSS transformer, and SvelteKit's SSR build defaults `build.cssTarget` to a Node
  target, which lightningcss interprets as an ancient browser set and uses to
  lower `light-dark()` into a `prefers-color-scheme` polyfill. That polyfill only
  tracks the OS preference and ignores the `color-scheme` property, so the toggle
  (which flips `color-scheme` on `<html>`) had no visual effect in the deployed
  app even though it worked in `vite dev`. Pin the CSS transformer targets and
  `build.cssTarget` to browsers with native `light-dark()` support so the built
  CSS keeps `light-dark()` intact and the toggle works.

## 0.4.2

### Patch Changes

- Republish the dashboard build under a new version. The theme-toggle and
  native-dialog fix was assigned to `0.4.1`, but `0.4.1` had already been
  published to npm with an older build, so the fix never shipped. Bump to
  `0.4.2` so the corrected build is publishable and deployable.

## 0.4.1

### Patch Changes

- 55f5c55: Fix the theme toggle and use graffiti's native dialog for the raw-JSON viewer.

  - Initialise the theme override and system scheme synchronously and re-read the
    OS preference on click, so the first toggle persists the correct value.
  - Map the toggle icons explicitly: light → sun, dark → moon.
  - Render the raw-JSON report viewer with graffiti's native `<dialog>`
    (`showModal`/`close`) for a real modal backdrop, Escape-to-close and focus
    trapping.

## 0.4.0

### Minor Changes

- d7d3d62: Add a light/dark theme toggle and polish the dashboard UI.

  - Add a two-state color-scheme toggle in the header (single sun/moon icon).
    It flips to the opposite of the resolved scheme, stores an explicit
    `light`/`dark` override, and reverts to the system default when the target
    matches the OS preference. A no-flash inline script applies any stored
    override before first paint.
  - Fix summary cards on the domain overview and domain detail pages so they lay
    out in a responsive row instead of stacking full-width.
  - Switch the domain detail tabs from the pill variant to plain underline tabs
    and render the per-tab counts as compact tags.
  - Colour the Authorized Senders alignment column (green "Aligned" vs neutral).
  - Pin visited link colour so content links no longer show the browser default.
  - Use a graffiti callout for the IP-refresh notice and a ghost button for the
    refresh action.
  - Vertically centre the header "Sign out" button with the rest of the nav.

## 0.3.1

### Patch Changes

- aa280e0: Set `paths.relative: false` so CSS and JS assets use root-relative paths (`/_app/...`) instead of relative paths (`./_app/...`). Because kit-on-lambda serves routes dynamically, relative asset paths were resolved against the current route depth (e.g. `/domains/_app/...`), returning the SPA fallback HTML instead of the stylesheet and leaving nested routes unstyled.

## 0.3.0

### Minor Changes

- fe9c8e7: Restyle the dashboard to be graffiti-first and add IP enrichment to the report view.

  - Adopt `@drop-in/graffiti` component classes and design tokens throughout: `.stat-card` for summary cards, `.tag` (driven by `--tag-color`) for verdict/status/disposition badges, `.button` variants for actions, and graffiti's global table/input/form styling. Custom CSS remains only for genuine gaps (top-bar layout, calendar widget, stats bar chart, JSON modal shell, full-row tints).
  - Replace the hand-rolled JS tab control on the domain view with graffiti's native `<details name>` `.tabs.pill` component (no JavaScript, accessible by default).
  - Fix the domain view layout so the summary cards and calendar sit together in the top bar and no longer overlap the tabs.
  - Show the enriched source IP origin (network operator · country) in the report detail view, matching the domain view.

### Patch Changes

- e2eee3c: Pin `typescript` to `~6.0.3` for the dashboard. `svelte-check` does not support TypeScript 7 without the `--tsgo` flag and a dual TS6/TS7 install, which was breaking the `type-check` CI step.
- f7e28a0: Update dev dependencies: `@sveltejs/kit` ^2.70.3, `svelte` ^5.57.0, `vite` ^8.2.2, and `typescript` ^7.0.2.
- Updated dependencies [f7e28a0]
- Updated dependencies [f7e28a0]
  - @beesolve/auth-service@0.14.1
  - @beesolve/dmarc-parser@0.1.1

## 0.2.1

### Patch Changes

- 5148324: Fix the IP-details backfill and improve the dashboard.

  - `dmarc-consumer`: the first backfill on a fresh table always failed with
    "already running" because `startRun` assigned into a nested `domains` map that
    was never seeded. The map is now seeded idempotently before the guarded
    transaction. `BackfillSdk.start` no longer treats every
    `TransactionCanceledException` as already-running — it inspects the
    cancellation reasons and only reports already-running on a genuine
    conditional-check failure, rethrowing real errors. A `started` run older than
    the worker's max lifetime is now treated as re-runnable so a crashed or
    timed-out worker no longer pins a domain forever. Also removed the unused
    `Backfill.putRunHistory` and the unused `BackfillSdk.complete`/`fail` methods,
    extracted a shared `toDynamoClient`, and dropped unused ipinfo response fields.
  - `dmarc-dashboard`: the backfill button is renamed to "Refresh IP details" with
    clarifying help text, restyled to match the app, and disabled while its request
    is in flight. The domain detail page groups Source IPs, Authorized senders, and
    Reports into tabs and uses a stable card grid. The date calendar now navigates
    months correctly, disables future days, and clearly distinguishes today, the
    selected day, and disabled days.

- Updated dependencies [5148324]
  - @beesolve/dmarc-consumer@0.2.1

## 0.2.0

### Minor Changes

- 46113a7: Add optional source IP enrichment (ASN + country) via ipinfo.io Lite, plus a
  per-domain backfill job for historical data.

  - `dmarc-consumer` gains an `IpInfoCache` (`./ip-info` export) that caches per-IP
    ASN/country lookups as `ipinfo#<ip>` items in the existing table. Caching is
    presence-only: an IP is looked up once and reused thereafter, with no TTL or
    staleness refresh (`fetchedAt` is stored as metadata only). The consumer enriches
    source IPs at ingestion time when `IPINFO_API_KEY` is configured, and skips
    enrichment entirely when it is not. The consumer Lambda has read+write on the table
    and accepts an optional `ipInfoApiKey` CDK prop.
  - `dmarc-consumer` also gains a per-domain backfill feature: a `BackfillSdk` (`./sdk`
    export) and an SQS-driven worker Lambda that paginates existing reports for a domain
    (never scans), collects unique source IPs, and populates the enrichment cache for
    historical data. Backfill state (a single latest-per-domain config record plus
    per-run history) is tracked in the table, writes are transactional, and the
    `DmarcConsumer` construct exposes `grantBackfill(lambda)` to let a caller (the
    dashboard) enqueue runs.
  - `dmarc-dashboard` domain detail now shows an Origin (ASN · country) column, a
    plain-language Verdict per source IP (legitimate / forwarded / suspicious / likely
    spoofing), a "Spoofing Blocked" summary card, surfaced `headerFrom` / raw SPF+DKIM
    results / policy-override reasons, an Authorized Senders alignment panel, and a
    scope note clarifying that aggregate reports are domain-level only. The domains list
    gains a per-domain "Run backfill" button, gated by backfill status.

### Patch Changes

- Updated dependencies [46113a7]
  - @beesolve/dmarc-consumer@0.2.0

## 0.1.5

### Patch Changes

- Updated dependencies [562809c]
  - @beesolve/email-service@0.4.0

## 0.1.4

### Patch Changes

- Updated dependencies [ebd8317]
  - @beesolve/auth-service@0.14.0

## 0.1.3

### Patch Changes

- ce36c9d: UI fixes: sign-out button styling, calendar month selection indicator, form spacing, verify page reference code and expiry timer

## 0.1.2

### Patch Changes

- b81b76f: Add admin promotion/demotion, invite email notification, and session revocation on user deletion

## 0.1.1

### Patch Changes

- bd74fdf: Add sign out button to the navigation header

## 0.1.0

### Minor Changes

- a08175b: feat: dashboard UX, processing stats & daily aggregation (Phase 6)

  **dmarc-parser**

  - Export `dmarcRecordSchema` for downstream validation

  **dmarc-reports**

  - Handler no longer throws on auth/spam/virus failures — emits `DmarcProcessingStats` EventBridge events instead
  - Removed DynamoDB dependency from handler (stats persisted by consumer)
  - Export `statsDetailType`, `statsCounters`, `StatsCounter`, `dmarcProcessingStatsEventSchema`

  **dmarc-consumer**

  - Subscribe to `DmarcProcessingStats` events and persist daily counters via `ProcessingStats` class
  - Add `ProcessingStats` entity (pk=`stats#daily`, sk=date, atomic ADD counters)
  - Add `getReport()` method (O(1) GetItem with full composite key)
  - Add `getDailyAggregate()` and `getDailyAggregateAllDomains()` for future alert emails
  - Add `ReportNotFoundError` for explicit not-found handling
  - Export `./processing-stats` subpath

  **dmarc-dashboard**

  - Visual overhaul: theme, nav, summary cards, status badges
  - Source IP analysis table on domain detail page
  - Report drill-down page with full per-record auth results
  - Calendar date filter with server-side time-range queries
  - Processing stats admin page (last 30 days, daily breakdown)
  - Aggregate helper for computing per-domain metrics

### Patch Changes

- Updated dependencies [a08175b]
  - @beesolve/dmarc-parser@0.1.0
  - @beesolve/dmarc-consumer@0.1.0

## 0.0.7

### Patch Changes

- 747300c: Run vite build in prepublishOnly to include SvelteKit output in published package, remove buildDirectory prop

## 0.0.6

### Patch Changes

- c0d250e: Build cdk.ts via bunup, pre-build authConsumer lambda, output SvelteKit to dist/build via adapter config
- @beesolve/dmarc-consumer@0.0.4

## 0.0.5

### Patch Changes

- Fix published files — include cdk.ts, src/authConsumer.ts, and build directory instead of empty dist

## 0.0.4

### Patch Changes

- Fix dependency version ranges for workspace packages (dmarc-consumer was unresolvable at ^0.0.1)

## 0.0.3

### Patch Changes

- 67f4065: Pin TypeScript to v6 for svelte-check compatibility (svelte-check does not yet support TS7 as sole version)
- @beesolve/dmarc-consumer@0.0.3

## 0.0.2

### Patch Changes

- Updated dependencies [d54dca7]
- Updated dependencies [f8e3f7b]
- Updated dependencies [d54dca7]
- Updated dependencies [d674ccd]
  - @beesolve/auth-service@0.13.0
  - @beesolve/cdk-constructs@0.3.0
  - @beesolve/lambda-fetch-api@2.1.0
  - @beesolve/dmarc-consumer@0.0.2
  - @beesolve/email-service@0.3.6
