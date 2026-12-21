# @beesolve/email-service-dashboard

## 1.5.1

### Patch Changes

- 0d59af9: The Content Security Policy restricts `frame-src`, `media-src`, `worker-src` and `manifest-src` to `'self'`. `strictCsp()` from kit-on-lambda sets no `default-src`, so these directives had no restriction since the move to the strict policy. The dashboards load frames (the email preview), media, workers and manifests only from their own origin, so nothing changes for them.
- 0d59af9: `cdk synth` now fails with "auth.frontendUri is missing - the dashboard needs @beesolve/auth-service >= 2.4.0" when the `AuthGateway` passed as `auth` comes from an older `@beesolve/auth-service`. Before, the handler was deployed without `ORIGIN`, and SvelteKit rejected every form and remote function call with `403` ("Cross-site remote requests are forbidden").

## 1.5.0

### Minor Changes

- 7d6b2b8: The shared dashboard UI, server code and CDK wiring now come from the private `@beesolve/dashboard-kit`, which is bundled at build time. The existing resources keep their logical ids. User-visible wording: the invitation e-mail keeps its subject ("You've been invited to Email Dashboard"), but the signature separator and the dash in the body are now hyphens instead of em dashes. The edit-user role control is now a set of radio buttons instead of a select.

  The dashboard Lambda now rejects requests that did not come through CloudFront. A generated `OriginToken` secret is set as `ORIGIN_TOKEN` on the handler and sent by CloudFront as the `x-origin-token` header, so direct calls to the `execute-api` URL get `403`. Only new resources are added; existing logical ids are unchanged.

  The dashboard now serves a strict Content Security Policy without `unsafe-inline` for styles or `https:` images: inline `style` attributes were converted to classes. The stored e-mail HTML is no longer rendered through `srcdoc`. The message page now loads it in the sandboxed iframe from a new route, `/messages/{messageId}/preview`, which requires a signed-in user and answers with its own `Content-Security-Policy` (`default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'; sandbox; frame-ancestors 'self'`), `x-content-type-options: nosniff` and `cache-control: no-store`. Unless you pass `responseHeadersPolicy`, the construct creates a CloudFront response headers policy (logical id `DashboardResponseHeadersPolicy...`) that sends `frame-ancestors 'self'`, `base-uri`, `form-action` and `object-src` as a real header. CloudFront allows 20 custom response headers policies per account, so pass a shared policy when many stacks live in one account. A custom `responseHeadersPolicy` replaces the default one, so it must set `frame-ancestors` and the other strict CSP security headers itself for the app pages. The preview route sets its own `frame-ancestors 'self'`.

  The dashboard handler now gets `ORIGIN` set to the `AuthGateway` frontend URI. Without it, `@beesolve/lambda-fetch-api` built request URLs from the API Gateway host and SvelteKit rejected every form and remote function call as cross-site with `403`.

### Patch Changes

- 7d6b2b8: Require `kit-on-lambda` `^2.4.3`. Earlier 2.4.x releases fail every request on a custom CloudFront origin with `ORIGIN_TOKEN must be set to a non-empty value`.
- Updated dependencies [7d6b2b8]
  - @beesolve/auth-service@2.4.0

## 1.4.2

### Patch Changes

- Updated dependencies [0f66aba]
- Updated dependencies [3d512a5]
- Updated dependencies [e381d58]
  - @beesolve/auth-service@2.3.0
  - @beesolve/cdk-constructs@3.0.0
  - @beesolve/lambda-keep-active@2.3.2
  - @beesolve/realtime-server@0.2.2
  - @beesolve/email-service@2.0.2

## 1.4.1

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0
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
  - @beesolve/email-service@2.0.0
  - @beesolve/lambda-fetch-api@2.2.1
  - @beesolve/lambda-function-url-protection@2.0.0
  - @beesolve/auth-service@2.0.0

## 1.3.0

### Minor Changes

- aedf2ab: Add the optional `responseHeadersPolicy` prop to `EmailServiceDashboard`. It attaches a CloudFront response headers policy to the default behavior and every static asset behavior (requires `kit-on-lambda` 2.2.0 or later).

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

## 1.2.0

### Minor Changes

- fca0866: Live job status in the DMARC dashboard. `DmarcDashboard` accepts `realtime: { scope }`, which adds an IoT Core WebSocket behind CloudFront so the domain page refreshes when an IP backfill or DNS refresh finishes. `DmarcConsumer.grantRealtime(realtime)` lets the tasks worker publish the new `jobRunChanged` channel, exported from `@beesolve/dmarc-consumer/realtime`. The realtime authorizer of `@beesolve/auth-service` now hashes a session `userId` that is not a valid realtime id (an email address, for example) instead of denying the connection. `EmailServiceDashboard` accepts the same `realtime: { scope }` prop and pushes message changes to the overview, messages list and message detail pages.

### Patch Changes

- Updated dependencies [fca0866]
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

## 1.0.3

### Patch Changes

- 58e032e: upgrade dependencies
- Updated dependencies [58e032e]
  - @beesolve/lambda-keep-active@2.2.3

## 1.0.2

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/cdk-constructs@1.1.1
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
  - @beesolve/cdk-constructs@1.0.0
  - @beesolve/helpers@1.0.0
  - @beesolve/lambda-function-url-protection@1.0.0
  - @beesolve/auth-service@1.0.0
  - @beesolve/email-service@1.0.0
  - @beesolve/lambda-keep-active@2.1.15
  - @beesolve/lambda-fetch-api@2.1.4

## 0.6.11

### Patch Changes

- e879cb5: chore: upgrade dependencies
- Updated dependencies [e879cb5]
  - @beesolve/auth-service@0.20.3
  - @beesolve/lambda-keep-active@2.1.14

## 0.6.10

### Patch Changes

- 89c0328: Add a footer to every dashboard showing "Made with ❤️ by BeeSolve s.r.o." and
  the deployed package version (`v<version>`). The version is injected at build
  time from each package's `package.json` via a Vite `define` (`__APP_VERSION__`),
  so the running UI always reflects which published version is deployed.

## 0.6.9

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.
- Updated dependencies [010a478]
- Updated dependencies [0937ad2]
  - @beesolve/helpers@0.2.2
  - @beesolve/lambda-function-url-protection@0.2.1
  - @beesolve/auth-service@0.20.2
  - @beesolve/email-service@0.5.8
  - @beesolve/cdk-constructs@0.9.0
  - @beesolve/lambda-keep-active@2.1.13

## 0.6.8

### Patch Changes

- 25b3bcf: Highlight the active section in the top navigation. Each nav link now reflects
  the current route with a solid-primary pill, medium weight, and
  `aria-current="page"`, matching sub-routes to their parent section (e.g. a
  drill-down page keeps its section highlighted). The active state is readable in
  both light and dark themes.

## 0.6.7

### Patch Changes

- Updated dependencies [a185bd5]
  - @beesolve/cdk-constructs@0.8.0
  - @beesolve/lambda-keep-active@2.1.12
  - @beesolve/auth-service@0.20.1
  - @beesolve/email-service@0.5.7

## 0.6.6

### Patch Changes

- b80dac0: Update dependencies. Bump `kit-on-lambda` to `^1.1.2`, which generates a Lambda
  handler that imports `@beesolve/lambda-function-url-protection/runtime`; that
  package is now declared as a dependency so the adapter's bundle resolves it.
  Also refreshes `vite` to `^8.3.4`.
- Updated dependencies [ef844f6]
- Updated dependencies [b80dac0]
  - @beesolve/auth-service@0.20.0
  - @beesolve/lambda-keep-active@2.1.11

## 0.6.5

### Patch Changes

- Updated dependencies [b34d2a6]
  - @beesolve/cdk-constructs@0.7.0
  - @beesolve/lambda-keep-active@2.1.10
  - @beesolve/auth-service@0.19.3
  - @beesolve/email-service@0.5.6

## 0.6.4

### Patch Changes

- Updated dependencies [09efb63]
  - @beesolve/cdk-constructs@0.6.0
  - @beesolve/lambda-keep-active@2.1.9
  - @beesolve/auth-service@0.19.2
  - @beesolve/email-service@0.5.5

## 0.6.3

### Patch Changes

- Updated dependencies [b868372]
  - @beesolve/cdk-constructs@0.5.0
  - @beesolve/lambda-keep-active@2.1.8
  - @beesolve/auth-service@0.19.1
  - @beesolve/email-service@0.5.4

## 0.6.2

### Patch Changes

- Updated dependencies [3666a2a]
  - @beesolve/auth-service@0.19.0

## 0.6.1

### Patch Changes

- Updated dependencies [029b8eb]
  - @beesolve/cdk-constructs@0.4.0
  - @beesolve/lambda-keep-active@2.1.7
  - @beesolve/auth-service@0.18.1
  - @beesolve/email-service@0.5.3

## 0.6.0

### Minor Changes

- bfba5e1: Migrate the dashboard data layer to SvelteKit remote functions.

  All `+page.server.ts` `load` functions and form `actions` are replaced by `query` / `form` / `command` definitions in `src/lib/remote/*.remote.ts`, organized by domain area (`overview`, `messages`, `recipients`, `users`, `setup`). URL filters become Valibot-validated query arguments, mutations use the default (unnamed) `form()` semantics with single-flight `query(...).refresh()`, and domain-error-to-HTTP mapping is centralized in `src/lib/server/httpErrors.ts` (`toRemoteError` / `requireUser`). The on-demand message body stays a `command` (`loadMessageBody`) so S3 is read only when the user triggers it. Environment variables now resolve through `src/env.ts` (`defineEnvVars`) and `$app/env/private`.

  The `createSessionHandle` auth boundary, the `/auth/*` flows, and `ssr.external: ["@beesolve/lambda-fetch-api"]` are unchanged. This is an internal data-layer refactor with no change to the exported CDK construct API or deployment behavior.

## 0.5.0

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
  - @beesolve/lambda-keep-active@2.1.6
  - @beesolve/cdk-constructs@0.3.2
  - @beesolve/email-service@0.5.2
  - @beesolve/helpers@0.2.1
  - @beesolve/lambda-fetch-api@2.1.2

## 0.4.0

### Minor Changes

- d3ad659: Send a notification email on an unregistered sign-in attempt.

  The auth-events consumer now reacts to `UnsuccessfulAuth` events with `code: "emailNotRegistered"` (emitted by `@beesolve/auth-service` when a sign-in is completed for an address that has no account while sign-up is disabled) by emailing the attempted address to tell them someone tried to sign in with their email and that they should contact an administrator. Other `UnsuccessfulAuth` reasons continue to be logged only.

### Patch Changes

- Updated dependencies [d3ad659]
  - @beesolve/auth-service@0.17.0

## 0.3.7

### Patch Changes

- Updated dependencies [c769f00]
- Updated dependencies [f491d6b]
  - @beesolve/auth-service@0.16.0

## 0.3.6

### Patch Changes

- e20cd28: preview email

## 0.3.5

### Patch Changes

- cf7de0c: Add `@beesolve/lambda-keep-active` as a direct dependency.

  The `kit-on-lambda` adapter generates a Lambda handler that imports `@beesolve/lambda-keep-active/runtime`. Without declaring the package as a dependency, esbuild fails to resolve the import during the production build under a clean install (as in CI), breaking the lambda bundle.

- 9dfeceb: Migrate hand-rolled UI to graffiti design-system components across the dashboard.

  - Summary and rate grids now use graffiti's Card Grid (`.layout-card`) instead of custom grid CSS.
  - Toolbar and search rows on the messages and recipient pages use graffiti Cluster (`.cluster`).
  - Back links on the message and recipient detail pages are now graffiti Breadcrumbs.
  - The message-detail info panel and per-recipient timeline wrapper adopt graffiti Card (`.card`); the timeline component itself is unchanged.
  - The overview rate cards render via the shared `SummaryCard` (graffiti Stat Card), with the SES-threshold "flagged" error tint preserved as a small non-colliding modifier.
  - Data tables use graffiti's Table wrapper (`.table`), removing the custom `.table-scroll` shim from the layout.

  No behavior changes — data loading, forms, dialogs, and the month picker are untouched. The layout scaffold was intentionally left hand-rolled (graffiti App Shell would regress the whole-page scroll model).

- d098af7: Rebuild the per-recipient timeline on the message detail page using graffiti's built-in `.timeline` component instead of a hand-rolled layout.

  - Each entry is now a graffiti timeline item with a small tone-coloured marker on a single continuous connector line (success/error/warning/info mapped from the event status).
  - The status badge, timestamp, and detail sit inline on a single row, so graffiti's marker alignment keeps the dot level with the badge. This fixes the earlier misaligned dots, doubled connector lines, and mid-word text wrapping caused by custom timeline CSS colliding with graffiti's own `.timeline` rules.
  - Removed the redundant "(at …)" timestamp from each detail line — the entry timestamp is already shown on the row.
  - Also added the `DASHBOARD_REQUESTS_BUCKET` entry to `.env.local.example`.

## 0.3.4

### Patch Changes

- 245b751: Address a round of dashboard feedback across the overview, messages list, and message detail views.

  - Fix the per-recipient timeline showing every recipient's deliveries. The SES delivery consumer now fans out delivered events by `delivery.recipients` (the recipients that delivery notification actually covers) instead of `mail.destination` (all message recipients), so each recipient's timeline lists only its own delivery events.
  - Remove the meaningless "Total" summary card (an on-the-fly sum of overlapping counters) from both the overview and recipient detail pages.
  - Bound the messages list month picker by the setup completion date. The year/month selector no longer offers years before setup existed, months before the start month, or future months, and the previous-month arrow is disabled at the start month. Arrows now sit inline flanking the dropdowns on a single row.
  - Replace the exact-match recipient search with a datalist-backed autocomplete populated from a new keys-only recipients endpoint, so recipients can be found without typing the full address.
  - Restyle the message detail per-recipient timeline: normal-weight recipient headings, per-event markers on the rail, tighter spacing, and clearer separation between recipient sections.

## 0.3.3

### Patch Changes

- 8b821bc: chore: upgrade dependencies

## 0.3.2

### Patch Changes

- Updated dependencies [f02c1a4]
  - @beesolve/helpers@0.2.0
  - @beesolve/cdk-constructs@0.3.1
  - @beesolve/lambda-fetch-api@2.1.1
  - @beesolve/auth-service@0.15.1
  - @beesolve/email-service@0.5.1

## 0.3.1

### Patch Changes

- eeba945: Fix overlapping content in the per-recipient timeline on the message detail page. Each timeline entry now uses a grid layout with the status badge in its own column and the timestamp and detail text stacked vertically beside it, so they no longer collide when the timestamp wraps to multiple lines at narrow widths.
- Updated dependencies [936adc3]
  - @beesolve/email-service@0.5.0

## 0.3.0

### Minor Changes

- fb7b89a: Store the full email request on the dashboard's own S3 bucket (keyed `messages/<messageId>.json`) when the `EmailSentSuccess` event is consumed, and show it on demand in a modal on the message detail page.

  The message body is now fetched only when the user clicks "Request message body" (via a dedicated form action) and rendered as JSON in a dialog. This removes the previous dependency on the `@beesolve/email-service` SDK `getMessage` call from the dashboard's request path — the dashboard and email service stay decoupled through EventBridge, and the dashboard no longer needs a second email-service SDK instance to read message bodies.

## 0.2.1

### Patch Changes

- dc48a0d: Fix message list ordering and resilience in `messagesManyForMonth` and `messageManyByRecipient`. Results are now returned in the query order (newest-first) instead of the arbitrary order returned by DynamoDB `BatchGetItem`, duplicate index rows are de-duplicated so a single message is not fetched twice, and index rows whose message item is missing are skipped instead of throwing.

## 0.2.0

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

- ed1840f: Fix the message projection so lifecycle events are recorded correctly.

  - `requestId` is now written only on the `requested` event and is optional on read (defaults to `"unknown"`), so later lifecycle events no longer overwrite a real request id with `"unknown"`.
  - The recipient and monthly query records are written only for non-`requested` events, matching the query schemas that back the message and recipient listings.
  - The `requested` entry is excluded from the per-message log rendered in the UI, so the displayed status reflects the latest delivery lifecycle state.

- Updated dependencies [5c417d7]
  - @beesolve/auth-service@0.15.0

## 0.1.1

### Patch Changes

- 22f3dce: Fix the users page returning a 500. `Users.listAll()` queries the `reverse` GSI and validates each item against the full user schema (`email`, `type`, `createdAt`), but the index projected only the message/recipient stats attributes, so those fields were missing and every user record failed validation with "Malformed stored user record". The `reverse` GSI now also projects `email`, `type`, and `createdAt`.

  Note: applying this requires DynamoDB to recreate the `reverse` GSI (projection changes are not in-place), during which the index is briefly unavailable while it backfills.

  Also widened the email event consumer's `commonHeaderString` helper to tolerate SES events that omit `mail.commonHeaders`.

- Updated dependencies [b827446]
- Updated dependencies [22f3dce]
  - @beesolve/email-service@0.4.1

## 0.1.0

### Minor Changes

- Add `@beesolve/email-service-dashboard` — a prebuilt kit-on-lambda SvelteKit dashboard for viewing `@beesolve/email-service` delivery status. It ships a single `./cdk` construct (`EmailServiceDashboard`) that provisions the SSR Lambda behind CloudFront, wires `@beesolve/auth-service` email-code auth, provisions its own OTP `Emails`, and runs an event-ingest Lambda that projects the email delivery lifecycle (from EventBridge) into its own DynamoDB table — giving the UI durable, queryable message, status, and aggregate-stats data.
