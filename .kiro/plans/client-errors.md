# Client Errors (browser error reporting) + shared dashboard-kit

## Status: In Progress (Tasks 1-10 and 12 implemented on branch `feat/client-errors`, uncommitted, awaiting user review; Task 11 deploy awaits user approval)

## Handoff Notes (read first)

- Implementation is on branch `feat/client-errors`. Originally written during planning: `main` has unrelated uncommitted changes from another agent (workflows, `bun.lock`, `analytics-dashboard` setup files). Do not touch or revert them. Note that `analytics-dashboard/src/lib/server/setup.ts` is already modified in the working tree: Task 3 must read the current content and not overwrite the other agent's change.
- Decisions made with the user (do not re-ask):
  - The dashboard is a **standalone** SvelteKit dashboard with its own CloudFront distribution, its own `AuthGateway`, users and first-run setup, exactly like `analytics-dashboard`. There is no `allowedViewers` and no configurable dashboard path.
  - Only the **report endpoint** attaches to the host app's existing distribution (it must see the host's `__Host-SID` cookie). Its path is configurable (`reportPath`, default `/report-error`).
  - A private `@beesolve/dashboard-kit` package holds everything shared by the dashboards, including `Users`, `Setup` (domains optional), graffiti and reusable Svelte components. Graffiti is upgraded in one place.
  - Unauthenticated dashboard access is handled the way the existing dashboards do it (redirect to `/sign-in`); users without a session on the report endpoint are silently dropped (204).
  - Package name `@beesolve/client-errors` (directory `packages/client-errors`). Per-user rate limit on the report endpoint is on by default.
  - Error statuses in the dashboard: `new`, `inProgress`, `resolved`, `ignored`. A `resolved` group with a newer occurrence is shown as `new` with a "regressed" chip (derived on read). Any signed-in dashboard user can change a status.
  - `dashboard-kit` also provides CDK helpers (`@beesolve/dashboard-kit/cdk`) for the wiring repeated in each dashboard's `cdk.ts`.
  - `packages/samples` follows the kit's graffiti version if that is not awkward; otherwise it keeps its own pin.
- Repo rules that apply: motivation ADR per package (also for `dashboard-kit`, even though private), `0.x` stability banner in README of published packages, changesets use the real package name, Valibot `v.picklist` for string sets and derived types, no `Scan`, `queryAll`/`batchGet` from `@beesolve/dynamo-helpers`, services created once in `hooks.server.ts`, graffiti first for UI, no narrating comments, no em dashes in prose, minimal implementation, never push without approval.
- Prior art: an ad hoc implementation in a production SvelteKit app (window `error` and `unhandledrejection` listeners on the client, a remote function that only `console.error`s on the server).

## Problem Statement

A browser app has no visibility into errors on user devices. One production app logs them to CloudWatch through an ad hoc remote function. This plan builds a reusable package that any app behind CloudFront can add, kit-on-lambda or not (for example a React SPA on an S3 website origin).

Pieces: (1) a tiny browser function that listens for global errors and posts them, (2) a silent report endpoint (Lambda Function URL behind `lambda-function-url-protection`) added to the host's existing distribution, which verifies the host's auth-service session cookie and writes the report to DynamoDB with a TTL (default 90 days), (3) a standalone dashboard (own distribution, own auth and users, graffiti) that lists grouped errors and lets users mark them `new`, `inProgress`, `resolved` or `ignored`.

Since this is the fourth dashboard, the duplicated parts of the three existing dashboards are first extracted into a private `@beesolve/dashboard-kit` and the existing dashboards are migrated onto it. Upgrading graffiti then means changing one dependency and rebuilding.

## Evidence for the extraction (current duplication)

- Byte-identical in `analytics-dashboard`, `dmarc-dashboard`, `service-email-dashboard`: `themeSwitcher.svelte`, `versionFooter.svelte`, `src/authConsumer.ts`, `routes/sign-in/+page.svelte`, `sign-in/verify/+page.svelte`, `sign-in/verify/+page.ts`, `sign-in/+layout.server.ts`, `routes/setup/+page.svelte`.
- Identical in analytics and dmarc: `lib/server/setup.ts`, `lib/server/users.ts`, `vite.config.ts`, `setup/+page.server.ts`, `summaryCard.svelte`. Email differs only by: no `domains` on users (schema, `create`, `updateDomains`), `Setup.get()` returning a parsed config instead of `isComplete()`, and `style-src`/`img-src` CSP directives.
- Near identical: `httpErrors.ts` (dmarc has one extra branch), `+layout.svelte` shell (the `<style>` blocks differ by ~120 diff lines, to be reconciled in Task 2), `users.remote.ts`, `users/*` pages (dmarc and email; analytics nests them under `settings/users`).
- Each of the three depends on `@drop-in/graffiti` separately (`^4.30.0`); `packages/samples` also depends on it and is left as is.
- Each already has `tests/users.test.ts` and `tests/setup.test.ts` (dmarc, email) that move with the code.

## Architecture / Approach

### `@beesolve/dashboard-kit` (private, `"private": true`, never published, no changeset, no banner)

A source package consumed by the dashboards as a `workspace:^` **devDependency**. Vite bundles it into each dashboard build, so it never appears in a published manifest. It owns the graffiti dependency.

```
packages/dashboard-kit/
  package.json            deps: @drop-in/graffiti (single pin), valibot, @aws-sdk/lib-dynamodb; peers: svelte, @sveltejs/kit, @beesolve/auth-service, @beesolve/email-service
  docs/adr-001-motivation.md, adr-002-shared-source-package.md
  src/graffiti.ts         side effect import "@drop-in/graffiti" (the one place that imports it)
  src/vite.ts             dashboardViteConfig({ adapterOut, appVersion, csp? })
  src/components/         themeSwitcher, versionFooter, summaryCard, appShell (layout), signIn, signInVerify, setup, usersList, userInvite, userEdit
  src/server/users.ts     Users (domains optional)
  src/server/setup.ts     Setup (isComplete + get)
  src/server/httpErrors.ts, access.ts (requireUser, requireAdmin)
  src/authConsumer.ts     Lambda entry bundled by each dashboard's build.ts
  src/cdk.ts              CDK helpers shared by the dashboards' cdk.ts (see below)
  tests/                  users.test.ts, setup.test.ts, vite.test.ts (moved/added)
```

Rules for what goes in: it must already exist in at least two dashboards, or be needed by the new one and be generic. Dashboard-specific components (calendar, periodPicker, tooltip, statusBadge, requestModal, etc.) stay where they are.

Optional capabilities so all dashboards are satisfied:

- `Users`: `domains` is optional. `create({ email, type, domains? })`, `updateDomains` stays available and is simply unused by email and client-errors. Existing stored items without `domains` parse (`v.optional(v.array(v.string()), [])`).
- `Setup`: exposes both `isComplete()` and `get()`; `get()` returns `{ completedAt, adminEmail } | null` parsed with a kit schema (replaces email's `setupSchema`).
- `appShell`: props `brand`, `links: Array<{ href, label, adminOnly? }>`, `user`, optional snippet for extra header content.
- Users pages: `usersList`, `userInvite`, `userEdit` take a prop `withDomains: boolean`. Route stubs: each dashboard keeps thin `+page.svelte` / `+page.server.ts` files that render the kit component or call the kit load function (SvelteKit requires routes and `.remote.ts` files inside the app). Thin means about 1 to 5 lines.

Verified by the Task 1 spike: kit components, server modules and remote functions work from a workspace package, with the `svelte-check` caveats listed in "Task 1 Spike Result".

### CDK helpers (`@beesolve/dashboard-kit/cdk`)

The three `cdk.ts` files repeat the same wiring (analytics and dmarc nearly line for line, email except its own table). Helpers, all plain functions taking `scope` plus a props object, named after what they create:

```ts
/** Users table (pk/sk, on-demand, RETAIN) with the `reverse` GSI used by the kit's `Users` class. */
export function createUsersTable(props: { readonly scope: Construct; readonly id?: string }): {
  readonly table: TableV2;
  readonly reverseIndexName: string;
};

/** Grants read/write and sets `<envPrefix>_USERS_TABLE` and `<envPrefix>_USERS_REVERSE_INDEX` on the handler. */
export function grantUsersTable(props: {
  readonly handler: Function;
  readonly users: { readonly table: TableV2; readonly reverseIndexName: string };
  readonly envPrefix: string;
}): void;

/**
 * The `toDefaultOrigin` body shared by the dashboards: addAuthorizedEndpoint("/{proxy+}"), grantSdkAccess,
 * returns the HttpOrigin of the auth API. Callers add their own grants inside their own `toDefaultOrigin`.
 */
export function authorizedDashboardOrigin(props: {
  readonly auth: AuthGateway;
  readonly handler: Function;
}): HttpOrigin;

/** Adds the ensure-cookie CloudFront function override on the default behavior and the `/auth/*` behavior. */
export function addDashboardAuthBehaviors(props: {
  readonly auth: AuthGateway;
  readonly distribution: Distribution;
}): void;

/** `Emails` grant, the `AuthConsumer` Lambda from `entry` and the `AuthEventsRule` for EmailCodeAuth and UnsuccessfulAuth. */
export function addAuthEventConsumer(props: {
  readonly scope: Construct;
  readonly auth: AuthGateway;
  readonly emails: Emails;
  readonly entry: string;
  readonly description: string;
}): void;
```

Rules:

- `entry` stays a path computed by each dashboard relative to its own `dist/cdk.js`, so published layouts do not change.
- Helpers are applied inside the existing construct ids so logical ids stay stable. Wrong ids would replace the users table (it is `RETAIN`, but a replacement still loses the data link) and the auth consumer on existing deployments. Each migration task therefore compares synthesized templates before and after (see Task 3).
- Public props and `.d.ts` output of the dashboards must not expose kit types. The kit is a devDependency, so `bunup` inlines it into `dist/cdk.js`; Task 1 verifies this and the `.d.ts` output.
- Anything dashboard-specific (the email dashboard's content table, requests bucket, realtime, processor grants) stays in each `cdk.ts`.

### Graffiti upgrade story

`@drop-in/graffiti` is a dependency of `dashboard-kit` only (apps in `packages/samples` follow it too, see Task 5). The dashboards import `@beesolve/dashboard-kit/graffiti` (in the shared layout) and no longer list graffiti in their own `package.json`. Upgrading: bump the version in `packages/dashboard-kit/package.json`, `bun install`, rebuild all dashboards. The vite helper pins the lightningcss targets so `light-dark()` survives (moved with its explanatory comment). Task 5 adds a check that fails when a dashboard's `package.json` lists graffiti directly.

### `@beesolve/client-errors` (published, starts as a `0.0.0` placeholder via the `publish-placeholder-package` skill)

```
packages/client-errors/
  package.json            exports: "." (browser runtime), "./cdk"
  build.ts                esmBuild: dist/report (report Lambda), dist/authConsumer (from dashboard-kit); vite build: dist/build (dashboard)
  cdk.ts                  ClientErrorsReporter, ClientErrorsDashboard
  vite.config.ts          dashboardViteConfig(...)
  docs/adr-001-motivation.md, adr-002-silent-endpoint-and-session-verification.md, adr-003-status-model.md
  docs/how-to/getting-started.md, sveltekit.md, spa.md
  src/index.ts            re-export of client.ts
  src/client.ts           browser runtime (zero dependencies)
  src/model.ts            valibot schemas, table access classes (shared by report Lambda and dashboard)
  src/report.ts           report Lambda handler
  src/env.ts, app.d.ts, hooks.server.ts, routes/**, lib/remote/**   dashboard
  tests/
```

`src/model.ts` has two runtimes (report Lambda, dashboard server) and is the one justified shared file. `src/client.ts` imports nothing from it.

### Types and Schemas

```ts
export const clientErrorSources = ["window", "unhandledrejection", "manual"] as const;
export type ClientErrorSource = (typeof clientErrorSources)[number];

export const clientErrorLimits = { message: 1000, stack: 4000, url: 500, userAgent: 300 } as const;

export const reportBodySchema = v.object({
  /** Where the error was captured. */
  source: v.picklist(clientErrorSources),
  message: v.pipe(v.string(), v.maxLength(clientErrorLimits.message)),
  stack: v.optional(v.pipe(v.string(), v.maxLength(clientErrorLimits.stack))),
  /** `location.href` at the time of the error. */
  url: v.pipe(v.string(), v.maxLength(clientErrorLimits.url)),
  /** Free form app version, e.g. a git sha. */
  release: v.optional(v.pipe(v.string(), v.maxLength(100))),
  /** Client-side timestamp in ms since epoch. The server timestamp orders items. */
  clientTime: v.optional(v.number()),
  viewport: v.optional(v.pipe(v.string(), v.maxLength(30))),
  language: v.optional(v.pipe(v.string(), v.maxLength(35))),
});
export type ReportBody = v.InferInput<typeof reportBodySchema>;

export const errorStatuses = ["new", "inProgress", "resolved", "ignored"] as const;
export type ErrorStatus = (typeof errorStatuses)[number];
```

Table items (one table, no GSI in v1; items written by the report Lambda and by the dashboard live in the same table):

| item         | `pk`                  | `sk`                     | attributes                                                                                              |
| ------------ | --------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------- |
| error event  | `DAY#<yyyy-mm-dd>`    | `<ISO timestamp>#<uuid>` | body fields, `userId` (host app user), `fingerprint`, `userAgent`, `country?`, `ttl`                    |
| group status | `GROUP#<fingerprint>` | `state`                  | `status` (picklist), `changedAt`, `changedBy` (dashboard user email), `ttl` (refreshed on every change) |
| rate counter | `RATE#<userId>`       | `<yyyy-mm-ddThh>`        | `count`, `ttl` (2 hours)                                                                                |

`fingerprint` is the first 16 hex characters of sha256 over `source`, the normalized message (digits and hex runs collapsed) and the first stack frame without line and column numbers.

### Status model (dashboard)

- No state item means `new`. Setting `new` deletes the item.
- `inProgress`, `resolved`, `ignored` write the state item with `changedAt` and `changedBy`.
- Effective status shown in the UI: a group in `resolved` whose latest occurrence is newer than `changedAt` is shown as `new` with a "regressed" chip, because the error came back. `inProgress` and `ignored` are never auto-changed. This is derived on read; nothing is written by the report Lambda, which stays write-only on events.
- Any signed-in dashboard user can change a status; only admins manage users (existing role model).
- Status lookup for a page of groups uses one `batchGet` over the `GROUP#<fingerprint>` keys of the groups in the selected window (no get inside a loop).
- The state item TTL is `ttlDays` from the last change so statuses disappear together with their events.
- The list has status tabs (graffiti Tabs) with counts and defaults to `new` + `inProgress`; the detail page has a status control (graffiti dropdown or button group) as a remote command that validates the fingerprint format and status with Valibot.

### Public API Surface

Browser runtime (`@beesolve/client-errors`):

```ts
export interface ReportClientErrorsProps {
  /** Endpoint path or absolute URL. Must match the construct's `reportPath`. @default "/report-error" */
  readonly endpoint?: string;
  /** Free form version string stored with each report. */
  readonly release?: string;
  /** Max reports sent per page load. @default 10 */
  readonly maxReportsPerPage?: number;
  /** Return false to drop an error (extension noise, expected errors). */
  readonly filter?: (error: unknown) => boolean;
}
/** Registers window `error` and `unhandledrejection` listeners. Idempotent. Returns an unregister function. */
export function reportClientErrors(props?: ReportClientErrorsProps): () => void;
/** Manual report for React error boundaries or SvelteKit `handleError`. Uses the config from `reportClientErrors`. */
export function reportError(error: unknown): void;
```

Behaviour: `fetch(endpoint, { method: "POST", credentials: "same-origin", keepalive: true, headers: { "content-type": "application/json" }, body })`, every failure swallowed, identical message+stack deduped within the page, capped per page, fields truncated to `clientErrorLimits`, a cross-origin `"Script error."` event without stack ignored. `navigator.sendBeacon` is not used because a JSON content type can trigger a CORS preflight in some browsers; `fetch` with `keepalive` covers page unload.

CDK (`@beesolve/client-errors/cdk`), two constructs because they live on different distributions and use different auth:

```ts
export interface ClientErrorsReporterProps {
  /** The host app's AuthGateway. The report endpoint verifies ITS session cookie. */
  readonly auth: AuthGateway;
  /** The host app's distribution. One behavior is added to it. */
  readonly distribution: Distribution;
  /** @default "/report-error" */
  readonly reportPath?: string;
  /** @default 90 */
  readonly ttlDays?: number;
  readonly isProd?: boolean;
  readonly removalPolicy?: RemovalPolicy;
  readonly warmer?: LambdaKeepActive;
}
export class ClientErrorsReporter extends Construct {
  readonly table: TableV2;
}

export interface ClientErrorsDashboardProps {
  /** AuthGateway of the dashboard itself, separate from the host app's. */
  readonly auth: AuthGateway;
  readonly reporter: ClientErrorsReporter;
  readonly emailSender: { readonly name: string; readonly emailAddress: string };
  readonly responseHeadersPolicy?: IResponseHeadersPolicy;
}
export class ClientErrorsDashboard extends Construct {
  readonly distribution: Distribution;
}
```

### Cross-Package Dependencies

- `@beesolve/auth-service` (`/cdk`, `/sessionAuthorizer` for `SessionAuthorizer.verify` in the report Lambda, `/sveltekit`, `/sdk`), `@beesolve/email-service` (dashboard sign-in e-mails, as in analytics-dashboard), `@beesolve/lambda-function-url-protection`, `@beesolve/lambda-fetch-api`, `@beesolve/cdk-constructs`, `@beesolve/dynamo-helpers` (`queryAll`, `batchGet`), `@beesolve/lambda-keep-active`, `kit-on-lambda`, `valibot`, AWS SDK DynamoDB clients.
- `@beesolve/dashboard-kit` as a devDependency of all four dashboards.

### CDK Constructs

`ClientErrorsReporter` (added to the host stack):

1. `TableV2` (pk, sk, on-demand, `timeToLiveAttribute: "ttl"`, PITR when `isProd`, `removalPolicy`). `ttlDays` goes to the Lambda as `CLIENT_ERRORS_TTL_DAYS`.
2. Report Lambda: `Nodejs26Function` from `dist/report/`, `InvokeMode.BUFFERED`, 256 MB, 5 s. `auth.grantSessionVerifyAccess(handler)` (read-only, never rotates or sets cookies), `table.grantWriteData(handler)`, `warmer`.
3. Origin from `protectedFunctionUrlOrigin({ handler, invokeMode: BUFFERED })` and one behavior at `reportPath` (exact path only): `ALLOW_ALL`, `CACHING_DISABLED`, a custom origin request policy forwarding all cookies, `user-agent` and `CloudFront-Viewer-Country` (no managed policy fits: `ALL_VIEWER_AND_CLOUDFRONT_2022` forwards `Host`, which a Function URL rejects, and `ALL_VIEWER_EXCEPT_HOST_HEADER` carries no `CloudFront-*` headers), `REDIRECT_TO_HTTPS`. No response headers policy is attached (the response is an empty 204).

`ClientErrorsDashboard`: built from the kit CDK helpers (`createUsersTable`, `grantUsersTable` with prefix `CLIENT_ERRORS`, `authorizedDashboardOrigin` inside `toDefaultOrigin`, `addDashboardAuthBehaviors`, `Emails`, `addAuthEventConsumer`) around the `SvelteKit` construct, plus `reporter.table.grantReadWriteData(site.handler)` and env `CLIENT_ERRORS_TABLE_NAME`, `CLIENT_ERRORS_TTL_DAYS`. The read-write grant on the errors table is deliberate: the dashboard writes status items. The cross-stack table reference is plain CDK.

### Key Design Decisions

- **Two different auth domains.** Reports carry the host app's `userId`; dashboard users are separate people with their own accounts. The dashboard shows the reported `userId` as a string and never resolves it.
- **Report endpoint is silent.** Always `204` with an empty body: invalid session, invalid JSON, schema failure, oversized body (cap 16 KB read as text), wrong method, DynamoDB failure, thrown exceptions (logged server-side). Over-long fields are truncated, not rejected. The only non-204 is a 403 from `protectFetch` on direct invocation without the origin token, which is unreachable through CloudFront.
- **Abuse limit:** per-user counter item (`UpdateItem ADD` with a condition), 100 reports an hour, silent drop above. Fixed constant in v1.
- **Report Lambda is write-only on events**; it has no permission on `GROUP#` status items beyond what `grantWriteData` implies. Status logic stays on the read side.
- **Day partitioning**: `Query` per day key for the selected window (7 days default, up to `ttlDays`), merged and grouped in memory. TTL deletion can lag up to 48 h, so the window is enforced by day keys, not by trusting the table.
- **Thin route stubs in apps, logic in kit**: SvelteKit routes must be in the app, so each dashboard keeps one-line route files.
- **No new distribution for the host**, no host auth changes, and a distribution-wide SPA 404 rewrite does not matter because the report behavior only ever returns 204 (CloudFront custom error responses apply to 4xx/5xx).

### Host integration notes

- **kit-on-lambda apps:** `new ClientErrorsReporter(this, "ClientErrors", { auth, distribution: site.distribution })`; `reportClientErrors({ release })` in `hooks.client.ts` `init`; `reportError(error)` in `handleError`. The old `reportClientError` remote function can then be removed by the app owner.
- **React SPA on an S3 website origin:** the `Distribution` is created in the web stack. Add the reporter in a stack that can reference both the host `AuthGateway` (api stack) and the distribution (web stack); only a behavior is added, no Lambda@Edge, so cross-stack is fine. Call `reportClientErrors()` once before `createRoot`, and `reportError` from an error boundary. The dashboard is deployed as its own stack with its own `AuthGateway`.
- The app and the report endpoint must be on the same CloudFront host (the cookie is `__Host-SID`).

## Execution Instructions

This plan is executed by a main session that spawns one subagent per task.
After each task, the user reviews changes and signals "continue" to proceed.

**Check gates** (run after every task):

1. `bun run check` (oxfmt + oxlint)
2. `bun run type-check` (tsc per workspace package)
3. `bun test` (tests across all packages)

**Rules for subagents:**

- Each task must be self-contained
- No commits, leave changes uncommitted for review
- Do not touch unrelated modified files already in the working tree; where a file this plan edits is already modified, read it first and preserve the other changes
- Follow the project's code style (see `.kiro/steering/`)
- If check gates fail on unrelated existing issues, note them but don't fix
- Use `workspace:^` for intra-monorepo dependencies, `catalog:` for shared external dependencies
- Run `bun install` after adding dependencies, `bun run recalculate-dependencies` after changing intra-monorepo deps
- Read the target package's `DOCS.md` and how-to guides before wiring it (`auth-service`, `lambda-function-url-protection`, `kit-on-lambda`)
- Dashboard migrations must not change behaviour: compare built output where possible

**Operational notes:**

- Build tool is bunup; dashboards use `vite build` and `build.ts` with `esmBuild`
- New package scaffold: `bun run add-package <name>`
- Barrel exports (`index.ts`) are used for package public APIs
- Package names differ from directory names: read `package.json` before creating changesets
- Files checkpoint (minimal-implementation rule): at the end, list new files and the second caller or runtime for each

## Tasks

### Task 1: Spike - can a workspace package supply Svelte components, server code and remote functions to SvelteKit apps?

Throwaway work, nothing committed.

- [ ] In a scratch copy of `service-email-dashboard` (or a branch-free temp dir inside the workspace), create a minimal `packages/dashboard-kit` with one Svelte component that imports `$app/state`, one server module, and a `.remote.ts` file using `command`/`query` from `$app/server`. Import them from a route.
- [ ] Verify under `vite dev`, `vite build` and `svelte-check` that: components compile (check `svelte` export condition and whether `ssr.noExternal` is required), `$app/*` and `$app/env/private` resolve inside the kit, and remote functions defined in the kit are registered and callable.
- [ ] Verify the build output does not need the kit at runtime and that `npm pack --dry-run` of the dashboard lists no kit dependency.
- [ ] Add a trivial `src/cdk.ts` helper to the scratch kit, import it from the scratch dashboard's `cdk.ts`, run the package's normal `bunup` build and confirm that `dist/cdk.js` has the helper inlined (no `@beesolve/dashboard-kit` import) and that `dist/cdk.d.ts` contains no reference to the kit. If bunup does not inline it, find the config (`noExternal`) that does and record it.
- [ ] Check whether `packages/samples` sites (`fileStorage/site/src/main.ts`, `realtime/site/src/routes/+layout.svelte`) can `import "@beesolve/dashboard-kit/graffiti"` with `@beesolve/dashboard-kit` as a `workspace:^` dependency and still build; record yes or "awkward, because ...".
- [x] Result recorded in "Task 1 Spike Result" below.

**Acceptance criteria:** written result in this plan; scratch changes removed.

---

### Task 2: Create `dashboard-kit` (graffiti, vite helper, components, server classes, authConsumer)

Use the Task 1 result. Do not migrate dashboards yet; build the kit and its tests only.

- [ ] Scaffold `packages/dashboard-kit` as private (`bun run add-package`, then set `"private": true`, no publish config, excluded from changesets/publish if the scripts need it; confirm `scripts/publish.ts` skips private packages). Add `docs/adr-001-motivation.md` and `docs/adr-002-shared-source-package.md` (why a private source package bundled by Vite rather than a published library; one graffiti pin).
- [ ] `src/graffiti.ts` imports `@drop-in/graffiti`; pin the version currently used (`^4.30.0` from the dashboards). It is the only file in the repo's dashboards that imports graffiti.
- [ ] `src/vite.ts`: `dashboardViteConfig({ adapterOut, appVersion, csp? })` returning the full config object from `analytics-dashboard/vite.config.ts` (lightningcss targets with its explanatory comment, `paths.relative: false`, base CSP, `experimental.remoteFunctions`, `compilerOptions.experimental.async`). `csp` merges per directive so email can override `style-src` and `img-src`.
- [ ] Move `themeSwitcher.svelte`, `versionFooter.svelte`, `summaryCard.svelte` (analytics/dmarc version; check email's differences first and either unify or leave email's local), `httpErrors.ts` (union of branches: dmarc's `ReportNotFoundError` mapping stays in dmarc as an app-level wrapper, since it imports a dmarc package), `access.ts`.
- [ ] `src/server/users.ts`: from `analytics-dashboard` (current content), `domains` optional as described above. `src/server/setup.ts`: from analytics (current working-tree content) plus `get()`. Re-use each dashboard's existing `users.test.ts` and `setup.test.ts` (merge dmarc/email variants) into `packages/dashboard-kit/tests`, adding cases: user without `domains` parses, `create` without `domains`, `get()` returns null before and the config after `markComplete`.
- [ ] Components for `appShell` (reconcile the three `<style>` blocks; anything that differs by more than tokens stays behind a prop or snippet), `signIn`, `signInVerify`, `setup`, `usersList`, `userInvite`, `userEdit` (`withDomains` prop), using only graffiti classes and tokens. Where Task 1 allows, the remote functions for users and setup too.
- [ ] Spike findings to apply: `packages/dashboard-kit/svelte.config.js` with `compilerOptions.experimental.async: true`; every kit `.svelte` file has a `<script lang="ts">` block (even empty); an ambient `__APP_VERSION__` declaration inside the kit; kit remote functions use `locals`, never `event.url`; `package.json` exports use the `svelte` condition for `./components/*`.
- [ ] `src/authConsumer.ts` moved from the dashboards (identical in all three).
- [ ] `src/cdk.ts` with the helpers from "CDK helpers", extracted by reading the three `cdk.ts` files side by side. Export it as `@beesolve/dashboard-kit/cdk`. Tests in `tests/cdk.test.ts` with a small stack: `createUsersTable` has the `reverse` GSI keyed `sk`/`pk` with `ProjectionType.ALL` and RETAIN; `grantUsersTable` sets both env vars with the given prefix; `addDashboardAuthBehaviors` adds the `/auth/*` behavior and the viewer-request function association; `addAuthEventConsumer` creates the Lambda and a rule on the auth event bus matching `EmailCodeAuth` and `UnsuccessfulAuth`.
- [ ] `tests/vite.test.ts`: default CSP equals the old analytics values; overrides replace only the given directives.

**Files:** `packages/dashboard-kit/**`

**Acceptance criteria:** kit type-checks (`svelte-check` for the Svelte files), kit tests pass, no dashboard changed yet.

---

### Task 3: Migrate `analytics-dashboard` onto the kit

- [ ] Replace `vite.config.ts`, layout, sign-in, verify, setup, settings/users pages and server files with kit imports and thin route stubs; delete the moved files. Keep `settings/users` route location (analytics nests users under settings); the kit components take the base href as a prop if links differ.
- [ ] `cdk.ts`: first synthesize the existing `cdk.test.ts` stack (or a throwaway script) and save the template JSON. Replace the repeated wiring with the kit CDK helpers inside the same construct ids, then synthesize again and diff: the only acceptable differences are none. Any logical-id change is a bug in the migration.
- [ ] `build.ts` bundles `authConsumer` from the kit entry; update `esmBuild` `entryPoints` accordingly. Output path `dist/authConsumer` unchanged so `cdk.ts` is untouched.
- [ ] `package.json`: remove `@drop-in/graffiti`, add `@beesolve/dashboard-kit` (`workspace:^`) under `devDependencies`. `bun install`, `bun run recalculate-dependencies`, confirm via `npm pack --dry-run` and the packed `package.json` that the published manifest has no kit and no graffiti dependency.
- [ ] Preserve the other agent's uncommitted edits to `docs/how-to/getting-started.md`, `src/lib/remote/setup.remote.ts` and `src/lib/server/setup.ts` by reading them first (their content decides what the kit `Setup` and setup remote functions must look like).
- [ ] `bun run build`: check the output still contains native `light-dark()` and the same CSP; run the package tests and the existing `cdk.test.ts`.
- [ ] Changeset: patch `@beesolve/analytics-dashboard`.

**Acceptance criteria:** build, type-check, tests pass; `git diff --stat` shows deletions of moved files and thin stubs.

---

### Task 4: Migrate `dmarc-dashboard` onto the kit

Same steps as Task 3, including the template diff for `cdk.ts`. Keep `ReportNotFoundError` mapping as a local wrapper over the kit's `httpErrors`. Users pages live at `/users` here. Realtime and consumer grants stay in `cdk.ts`. Changeset: patch `@beesolve/dmarc-dashboard`.

**Acceptance criteria:** same as Task 3.

---

### Task 5: Migrate `service-email-dashboard` onto the kit and lock the graffiti upgrade story

- [ ] Same steps as Task 3, including the template diff for `cdk.ts` (the content table, requests bucket and realtime stay local; only auth and users wiring use the helpers; the email dashboard's users live in its single `Table`, so check whether `createUsersTable` applies or whether it keeps the existing table and only uses the auth helpers). Email passes `csp` overrides (`style-src` with `unsafe-inline`, `img-src` with `https:`), uses `withDomains={false}` for users pages and `Setup.get()` in its remote/setup code. Remove `schema.ts` `setupSchema` and `SetupConfig` if unused afterwards.
- [ ] Add `packages/dashboard-kit/tests/graffiti-single-source.test.ts` which reads the `package.json` of every dashboard (`analytics-dashboard`, `dmarc-dashboard`, `service-email-dashboard`, `client-errors`) and, when samples was migrated, `packages/samples`, and fails if any lists `@drop-in/graffiti`.
- [ ] `packages/samples`: replace `@drop-in/graffiti` in `packages/samples/package.json` with a `workspace:^` dependency on `@beesolve/dashboard-kit`, change the imports in `fileStorage/site/src/main.ts` and `realtime/site/src/routes/+layout.svelte` to `@beesolve/dashboard-kit/graffiti`, delete the two `ambient.d.ts` graffiti declarations. Verify both sites with `bun run vite build`. Ignore the pre-existing `tsc` errors in `packages/samples` (see spike result).
- [ ] Prove the upgrade path once: bump graffiti in `dashboard-kit` to the latest compatible version in a scratch run, rebuild all three dashboards, confirm all pick it up from the one change, then revert the bump.
- [ ] Changeset: patch `@beesolve/email-service-dashboard`.

**Acceptance criteria:** all three dashboards build from the kit; the single-source test passes.

---

### Task 6: `client-errors` package scaffold, data model and report Lambda

- [ ] Placeholder publish per the `publish-placeholder-package` skill (only after the user confirms), then `bun run add-package client-errors` if not already scaffolded; `isolatedDeclarations: false` in tsconfig (Valibot derived types). README with the `0.x` banner, `DOCS.md`, ADRs 001 to 003 (motivation; silent endpoint and read-only session verification; status model and derived "regressed"). Changeset (`minor`, new package).
- [ ] `src/model.ts`: schemas above; `fingerprint` pure function; table class `ClientErrorTable` with `putEvent`, `consumeRate`, `listDays({ days, now })` (parallel `queryAll` per day key), `getStatuses({ fingerprints })` (single `batchGet`), `setStatus({ fingerprint, status, changedBy, now })` (delete item for `new`, otherwise put with TTL). All `PutCommand`s with composite key conditions. DynamoDB client with the required marshall options.
- [ ] `src/report.ts`: `protectFetch` wrapped by `asHttpV2Handler` and `keptActive`. Flow: POST only, read at most 16 KB, `SessionAuthorizer.verify({ cookieHeader })`, lenient parse (truncate long fields), rate check, put. Whole body in `try/catch`; every path returns `new Response(null, { status: 204 })`.
- [ ] `build.ts`: bundle `src/report.ts` to `dist/report` and the kit's `authConsumer.ts` to `dist/authConsumer` using `esmBuild({ target: "node26" })`, like `analytics-dashboard/build.ts`.
- [ ] Tests (follow the DynamoDB test approach already used in `packages/dmarc-reports/tests` and `packages/service-email-dashboard/tests`): valid session stores one event with correct `pk`, `sk`, `ttl` (90 days default, custom `ttlDays`), `userId`, `userAgent`; no cookie, invalid session, invalid JSON, wrong shape, oversized body, wrong method and DynamoDB failure all return 204 and store nothing; 101st report in an hour is dropped; fingerprint is stable across line/column changes and differs by message; `listDays` newest first across a day boundary; `setStatus` writes, overwrites and deletes (`new`); `getStatuses` returns only existing items.

**Acceptance criteria:** `bun test packages/client-errors` passes; `bun build.ts` produces `dist/report` and `dist/authConsumer`.

---

### Task 7: Browser runtime

- [ ] `src/client.ts` per "Public API Surface": module state for config, sent counter and dedupe set; idempotent registration returning an unregister function; `describeError` ported from the prior art described in the Handoff Notes.
- [ ] `src/index.ts` barrel; `package.json` `"."` export with types and default. Confirm the built `dist/index.js` imports nothing (no valibot, no AWS).
- [ ] Tests (`tests/client.test.ts`, bun with minimal `window`/`fetch` stubs): correct request shape (`credentials: "same-origin"`, `keepalive`, JSON body); stops at `maxReportsPerPage`; dedupes; `filter` drops; truncation to limits; `fetch` rejection and synchronous throw never surface; two registrations add one listener; unregister stops reporting; `"Script error."` without stack ignored; `reportError` before `reportClientErrors` is a no-op.

**Acceptance criteria:** `bun test packages/client-errors/tests/client.test.ts` passes.

---

### Task 8: Dashboard (SvelteKit, graffiti, with statuses)

Structure like `packages/analytics-dashboard`, using the kit for shell, sign-in, setup, users, theme, vite config. Services created once in `hooks.server.ts` and passed through `event.locals.services` (`errors`, `users`, `setup`, `authClient`, `email`).

- [ ] `src/env.ts` (`CLIENT_ERRORS_TABLE_NAME`, `CLIENT_ERRORS_TTL_DAYS`, users table and index like analytics), `app.d.ts`, `hooks.server.ts` (session handle plus auth guard identical in shape to analytics, dev fallback via `DEV_USER_EMAIL`), `vite.config.ts` via `dashboardViteConfig`.
- [ ] Routes: `/` grouped list with graffiti stat cards (open, in progress, total occurrences, distinct users), status tabs with counts (default `new` + `inProgress`), range selector (24 h, 7 d, 30 d, up to `ttlDays`); `/group/[fingerprint]` detail with the status control, `changedBy`/`changedAt`, "regressed" chip when applicable, and the latest occurrences (stack, url, user agent, country, release, host user id). `users/*` and `setup` as kit stubs. Remote functions in `src/lib/remote/errors.remote.ts`: `list`, `detail`, `setStatus` (Valibot-validated fingerprint format and status).
- [ ] Grouping, effective status (regressed rule) and status counts are pure functions defined in the file that uses them unless a second caller exists; tests exercise them through the remote function handlers or the table class.
- [ ] Tests: effective status (resolved + newer occurrence is `new` with regressed flag; `ignored` and `inProgress` unchanged; resolved with no newer occurrence stays resolved); status counts per tab; range filtering; `setStatus` rejects an invalid fingerprint or status; guard redirects unauthenticated users to `/sign-in`.

**Files:** `packages/client-errors/src/**`, `vite.config.ts`, `tests/**`

**Acceptance criteria:** `bun run build` produces `dist/build`; `svelte-check` passes; tests pass; in `vite dev` the dashboard renders against a local or stubbed table.

---

### Task 9: CDK constructs

- [ ] `cdk.ts` with `ClientErrorsReporter` and `ClientErrorsDashboard` per "CDK Constructs". Dashboard part uses the kit CDK helpers (the migrated `packages/analytics-dashboard/cdk.ts` is the reference); reporter part uses `protectedFunctionUrlOrigin`.
- [ ] Validate props at construct time with plain `Error`s: `reportPath` starts with `/`, no trailing slash, no wildcards; `ttlDays` is a positive integer.
- [ ] `package.json` `./cdk` export like analytics-dashboard, `files` includes `dist`, `docs/how-to`, `DOCS.md`, `CHANGELOG.md`; `tsconfig.cdk.json`; optional peers `aws-cdk-lib`, `constructs`.
- [ ] Tests (`tests/cdk.test.ts`, `Template.fromStack`): table has TTL on `ttl`; reporter adds exactly one behavior at `reportPath` allowing POST with caching disabled and forwarding cookie; report Lambda env has `ORIGIN_TOKEN`, session table env, `CLIENT_ERRORS_TTL_DAYS`; report Lambda has read-only actions on the sessions table and no write actions on it; report Lambda can write but not read the errors table; dashboard handler has read/write on the errors table; dashboard has its own distribution with `/auth/*` behavior and the `AuthEventsRule`; invalid `reportPath` throws; custom `ttlDays` reaches both Lambdas.

**Acceptance criteria:** `bun test packages/client-errors/tests/cdk.test.ts` and type-check pass.

---

### Task 10: Docs and sample

- [ ] `docs/how-to/getting-started.md` (reporter + dashboard wiring, first admin through `/setup`), `docs/how-to/sveltekit.md` (`hooks.client.ts` `init` and `handleError`), `docs/how-to/spa.md` (React entry, error boundary, the stack split and where to place the reporter).
- [ ] README: banner, props, security model (a user with a valid session can only add rate-limited, size-capped rows; cannot read anything), status model, non-goals.
- [ ] Sample in `packages/samples/clientErrors` following an existing sample for stack shape and `mise.toml.example`, with the first-deploy `FRONTEND_URI` note. Update `DOCS.md` Working Examples and run the `sync-package-docs` skill.
- [ ] Add a short `docs/how-to/` note in `packages/dashboard-kit` for maintainers: how to add a dashboard, how to upgrade graffiti.

**Acceptance criteria:** sample type-checks; docs links resolve; `sync-package-docs` leaves no drift.

---

### Task 11: Deploy verification of the sample (needs your approval before any deploy)

- [ ] Ask for approval and target account/stage, deploy the sample (first-deployment workflow with placeholder `FRONTEND_URI`).
- [ ] Verify: report without a cookie returns 204 and writes nothing; with a valid host session returns 204 and writes one item with TTL about 90 days out; garbage body returns 204; direct Function URL call without the origin token returns 403; first-run `/setup` on the dashboard works; the item appears in the dashboard; statuses can be set to each value and persist; a new occurrence after `resolved` shows as regressed.
- [ ] Destroy the sample stack, following the AWS conventions rule for any `edge-lambda-stack-*` left in `DELETE_FAILED`.

**Acceptance criteria:** each check recorded in this plan.

---

### Task 12: End-to-end verification

- [ ] `bun run build` for the workspace, then `bun run check`, `bun run type-check`, `bun test`.
- [ ] `npm pack --dry-run` for `client-errors` (contains `dist/report`, `dist/authConsumer`, `dist/build`, `dist/cdk.*`, `dist/index.*`, docs how-to, `DOCS.md`) and for the three dashboards (no kit or graffiti dependency in the packed manifests).
- [ ] Changesets present: `@beesolve/client-errors` (minor) and patch for the three dashboards; `dashboard-kit` has none.
- [ ] Final files checkpoint: new files and the second caller or runtime for each.

**Acceptance criteria:** all gates green, pack output as described.

---

## Task 1 Spike Result

Done in a scratch copy of `service-email-dashboard` plus a scratch kit package (both deleted afterwards; no tracked file changed, `bun.lock` untouched; workspace links were made by hand-made symlinks, not `bun install`).

**1. Components, server code and remote functions from a workspace package: works.**

- A kit Svelte component importing `$app/state` and calling a kit-defined `query` remote function compiles and runs under `vite dev` (SSR response contained the remote result) and `vite build` (remote registered in client and server bundles; the `<id>/hello` hash appeared in the client chunk). No `ssr.noExternal` and no `svelte` field in a vite config were needed. The kit exports `./components/*` with a `svelte` condition, `./remote/*`, `./server/*`, `./graffiti` and `./cdk` pointing at source files.
- `import "@beesolve/dashboard-kit/graffiti"` (a one-line module that imports `@drop-in/graffiti`) inlined graffiti CSS into the page. The kit must resolve `@drop-in/graffiti` itself, so graffiti must be a real dependency of the kit (it was available through the shared `node_modules` in the spike).
- **Consequence for the plan: remote functions CAN live in the kit.** `users.remote.ts` and `setup.remote.ts` move into `dashboard-kit/src/remote/`; each app re-exports nothing, it imports the kit's remote functions directly in its route components. Thin wrappers are only needed where a remote function needs app-specific services, which `event.locals.services` already abstracts.
- SvelteKit rule found: remote functions must not read `event.url` (they throw `remote_request_property`); they already use `locals` today, so the kit's remote functions must do the same.

**2. `svelte-check` against kit files needs three things (all verified):**

- The kit needs its own `svelte.config.js` with `compilerOptions: { experimental: { async: true } }`. Without it, a dashboard's `svelte-check` reports `experimental_async` errors for kit components that use template `await`.
- Every kit `.svelte` file needs a `<script lang="ts">` block, even an empty one. A script-less component (the version footer) produced "Could not find a declaration file for module" in the importing dashboard; adding an empty `<script lang="ts"></script>` fixed it.
- `__APP_VERSION__` is declared per app (`app.d.ts`); the kit needs its own ambient declaration for its own type-check.

**3. Bundling kit CDK helpers into a published `dist/cdk.js`: works.** With `@beesolve/dashboard-kit` as a `devDependency` in the dashboard's `package.json`, `bunup cdk.ts --dts` inlined the helper into `dist/cdk.js` (no `@beesolve/dashboard-kit` import remained) and `dist/cdk.d.ts` had no reference to the kit. The kit helper imports `aws-cdk-lib` itself, which bunup resolved to the dashboard's own peer dependency (single `import ... from "aws-cdk-lib"` in the output, aliased `Duration2` only because both modules import it). Task 7 still checks that public helper signatures avoid exposing kit-only types.

**4. `packages/samples` can adopt the kit's graffiti: not awkward.**

- `fileStorage/site` (plain Vite SPA) and `realtime/site` (SvelteKit) both built after changing the import to `@beesolve/dashboard-kit/graffiti` with `@beesolve/dashboard-kit` linked into `samples/node_modules/@beesolve/`. The fileStorage output CSS was 129 KB, same graffiti content. `tsc --noEmit -p fileStorage/site` is clean.
- `packages/samples` `tsc --noEmit` already fails on unrelated stack errors (`refererId` missing in `StaticWebsiteProps`, `responseHeadersPolicy` not in `DmarcDashboardProps`, stale `dist` types) with and without the change; none mention the sites, graffiti or the kit. The Task 5 subagent must not "fix" those.
- Samples keep their `ambient.d.ts` `declare module "@drop-in/graffiti"` files only until the import swap; they can then be deleted.
- Decision: Task 5 migrates the samples (add `@beesolve/dashboard-kit` as `workspace:^` to `packages/samples/package.json`, drop its `@drop-in/graffiti` entry, swap the two imports, delete the two ambient declarations).

**Plan edits triggered by the spike:** Task 2 adds the kit `svelte.config.js`, the `<script lang="ts">` rule and the ambient `__APP_VERSION__` declaration, and moves users/setup remote functions into the kit; Task 5 loses its "if awkward" branch.

## Open Questions

None.

## Future Work (out of scope)

- Source map symbolication for minified stacks.
- E-mail alerts on new fingerprints (`@beesolve/cdk-email-alarms`).
- Status notes/comments and assignees.
- Breadcrumb trail of recent user actions; release-to-error correlation.
- Server-side error capture (Lambda errors already go to CloudWatch).
