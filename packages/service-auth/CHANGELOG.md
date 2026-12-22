# @beesolve/auth-service

## 2.5.0

### Minor Changes

- 93c88ed: Add `isCookielessNavigation` and `sessionRecoveryResponse` to `@beesolve/auth-service/sveltekit`. WebKit can send a top-level navigation without the `SameSite=Strict` session cookie although the user is signed in (a restored tab after the browser was closed, or a back navigation). A guard that redirects to sign-in on such a request signs the user out visibly. Returning `sessionRecoveryResponse()` for it makes the browser re-request the same URL from a page of the site, which carries the cookie. The cookie stays `Strict`. See ADR-018 and the security how-to.

### Patch Changes

- 3e1db63: `authorize` and `verify` no longer treat every session lookup failure as "session not found". Only a missing or malformed session record gives an `invalid` result. Storage errors such as throttling, timeouts or credential failures are now thrown, so a transient DynamoDB error no longer signs the user out and no longer asks the client to clear a valid session cookie.

## 2.4.1

### Patch Changes

- 3f249ee: Keep session device data across rotations. `SessionAuthorizer.authorize` (used by the SvelteKit handle and `withSession`) now passes the request headers to rotation, and a rotation whose request carries no CloudFront viewer data keeps the previous record's data instead of storing an empty object. Previously every session rotated in-process lost its device type and location after the first refresh interval.

  `Sessions.listMany` (and so the SDK `sessionList` command) now drops records past their expiry and returns only the newest record per logical session, so a record still in its post-rotation drain window is no longer listed as a second session. `Session` returned by `getOne` now includes the optional `data`.

## 2.4.0

### Minor Changes

- 7d6b2b8: `AuthGateway` exposes the `frontendUri` it was created with. SSR handlers behind its HTTP API can set it as `ORIGIN`, so `@beesolve/lambda-fetch-api` builds request URLs from the public origin instead of the API Gateway host.

## 2.3.0

### Minor Changes

- 0f66aba: Add SDK command `sessionDelete`. It revokes one session of an account by the `id` returned by `sessionList`. It is a single conditional delete on the account's `userId`, so one account cannot revoke another account's session. An unknown session throws `NotFoundError`.
- 3d512a5: Add opt-in `allowedOrigins` prop. When set, POST auth endpoints reject a request with a present `Origin` header that is not in the list with 403. Unset by default, so existing deployments are unchanged.

### Patch Changes

- Updated dependencies [e381d58]
  - @beesolve/cdk-constructs@3.0.0
  - @beesolve/lambda-keep-active@2.3.2
  - @beesolve/sqs-handler@1.1.2

## 2.2.0

### Minor Changes

- cc36cb7: Add SDK commands `passkeyList` and `passkeyDelete`. `passkeyList` returns public passkey metadata (`credentialId`, `createdAt`, `updatedAt`, `backedUp`, `transports`, `aaguid`) and never key material. `passkeyDelete` removes one passkey of an account and cannot delete an email account or another account's credential.

## 2.1.1

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0
  - @beesolve/lambda-keep-active@2.3.1
  - @beesolve/sqs-handler@1.1.1

## 2.1.0

### Minor Changes

- 037fa18: Add opt-in `allowedOrigins` prop. When set, POST auth endpoints reject a request with a present `Origin` header that is not in the list with 403. Unset by default, so existing deployments are unchanged.

## 2.0.0

### Major Changes

- 77f0424: Security hardening.

  - `redirectTo` on `signInComplete`, `passkeyAuthComplete`, `signOut` and `endImpersonation` is validated by one shared schema. It is no longer URL-decoded before the check (so a value that clients percent-encoded is now used as sent), and rejects `/\host`, `//host`, control characters and anything not a same-origin path with `400`. Malformed input no longer causes a `500`.
  - Passkey registration endpoints now resolve the session with `verify()`, so expired and rotated-out sessions are rejected.
  - New optional `hashSessionIds` prop on `AuthGateway` and `AuthService` (and `hashIds` on `Sessions`) stores `sha256(sessionId)` in DynamoDB instead of the raw id. Default off; toggling it invalidates existing sessions.
  - Cookie parsing splits on the first `=` only.
  - Documented authorizer `Allow` semantics and caching, OTP limits and the passkey user-verification behavior in a new "Security Notes" guide.

### Patch Changes

- Updated dependencies [77f0424]
- Updated dependencies [77f0424]
  - @beesolve/action-tokens@1.1.0
  - @beesolve/lambda-fetch-api@2.2.1

## 1.5.0

### Minor Changes

- a9b6c17: Detect logins from a new device. A `__Host-DID` cookie identifies the device and a new `Devices` DynamoDB table (created on deploy) stores its SHA-256 per account with an atomically incremented `count`. A new device emits a `NewDeviceLogin` event with `isFirstDevice` (from a permanent per-account marker row in the same table) and the raw request signals, which are not stored. Add the optional `deviceRetention` prop (default 365 days). The SDK adds a `deviceList` command returning `{ firstSeenAt, deviceIds }` (the SDK handler gets `dynamodb:Query` on the Devices table) and a `parseDeviceHash(cookieHeader)` helper that maps a request's `__Host-DID` cookie to the `deviceHash` of events and `deviceIds`.

## 1.4.0

### Minor Changes

- c10c0bc: Add `grantSessionVerifyAccess(handler)` to `AuthService` and `AuthGateway`. It grants read-only access to the sessions table and sets the session environment variables, so a Lambda that only calls `SessionAuthorizer.verify` (for example a custom realtime authorizer) no longer needs the read and write access of `grantSessionAuthorizerAccess`.

## 1.3.1

### Patch Changes

- 1c9a081: `signInComplete` reports a sign-in token that no longer exists as `ExpiredTokenError` (403, "Token has expired.") instead of an unmapped `TokenDoesNotExistError`, which returned a 500 "Unexpected error." once an expired code had been removed. It also emits the `UnsuccessfulAuth` event for it.

## 1.3.0

### Minor Changes

- fca0866: Live job status in the DMARC dashboard. `DmarcDashboard` accepts `realtime: { scope }`, which adds an IoT Core WebSocket behind CloudFront so the domain page refreshes when an IP backfill or DNS refresh finishes. `DmarcConsumer.grantRealtime(realtime)` lets the tasks worker publish the new `jobRunChanged` channel, exported from `@beesolve/dmarc-consumer/realtime`. The realtime authorizer of `@beesolve/auth-service` now hashes a session `userId` that is not a valid realtime id (an email address, for example) instead of denying the connection. `EmailServiceDashboard` accepts the same `realtime: { scope }` prop and pushes message changes to the overview, messages list and message detail pages.

## 1.2.0

### Minor Changes

- 994213c: Deploy Lambda functions on the Node.js 26 runtime by using `Nodejs26Function` from `@beesolve/cdk-constructs`.

### Patch Changes

- Updated dependencies [994213c]
- Updated dependencies [994213c]
  - @beesolve/cdk-constructs@1.2.0
  - @beesolve/sqs-handler@1.1.0
  - @beesolve/lambda-keep-active@2.3.0

## 1.1.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/action-tokens@1.0.1
  - @beesolve/cdk-constructs@1.1.1
  - @beesolve/cdk-email-alarms@1.0.1
  - @beesolve/dynamo-helpers@1.0.1
  - @beesolve/helpers@1.0.1
  - @beesolve/lambda-fetch-api@2.1.6
  - @beesolve/lambda-keep-active@2.2.2
  - @beesolve/sqs-handler@1.0.2

## 1.1.0

### Minor Changes

- 9760f39: Add `createRealtimeAuthorizer(scope, id)` to `AuthGateway` and `AuthService`. It creates a read-only IoT Core custom authorizer Lambda (prebuilt `realtimeAuthorizer.zip`) that verifies the `__Host-SID` cookie via `SessionAuthorizer.verify`, for use with `@beesolve/realtime-server`.

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/action-tokens@1.0.0
  - @beesolve/cdk-constructs@1.0.0
  - @beesolve/cdk-email-alarms@1.0.0
  - @beesolve/helpers@1.0.0
  - @beesolve/dynamo-helpers@1.0.0
  - @beesolve/sqs-handler@1.0.0
  - @beesolve/lambda-keep-active@2.1.15
  - @beesolve/lambda-fetch-api@2.1.4

## 0.20.3

### Patch Changes

- e879cb5: chore: upgrade dependencies
- Updated dependencies [e879cb5]
  - @beesolve/lambda-keep-active@2.1.14

## 0.20.2

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.
- Updated dependencies [010a478]
- Updated dependencies [0937ad2]
  - @beesolve/action-tokens@0.5.6
  - @beesolve/cdk-email-alarms@0.1.8
  - @beesolve/dynamo-helpers@0.2.2
  - @beesolve/helpers@0.2.2
  - @beesolve/sqs-handler@0.2.12
  - @beesolve/cdk-constructs@0.9.0
  - @beesolve/lambda-keep-active@2.1.13

## 0.20.1

### Patch Changes

- Updated dependencies [a185bd5]
  - @beesolve/cdk-constructs@0.8.0
  - @beesolve/lambda-keep-active@2.1.12
  - @beesolve/sqs-handler@0.2.11

## 0.20.0

### Minor Changes

- ef844f6: Make DynamoDB Contributor Insights opt-in. The `contributorInsights` prop on
  `AuthGateway` and `AuthService` now defaults to `false` for every stage instead
  of `true` in prod. Contributor Insights bills per DynamoDB event and can exceed
  the cost of the rest of the service's infrastructure, so it is now an explicit
  opt-in that applies to prod and/or non-prod.

  Migration: deployments that relied on the implicit prod-on default will lose
  Contributor Insights on their next deploy (the `contributorInsightsSpecification`
  is removed from the sessions, accounts, and action-token tables). To keep it,
  set `contributorInsights: true` explicitly.

### Patch Changes

- Updated dependencies [b80dac0]
  - @beesolve/lambda-keep-active@2.1.11

## 0.19.3

### Patch Changes

- Updated dependencies [b34d2a6]
  - @beesolve/cdk-constructs@0.7.0
  - @beesolve/lambda-keep-active@2.1.10
  - @beesolve/sqs-handler@0.2.10

## 0.19.2

### Patch Changes

- Updated dependencies [09efb63]
  - @beesolve/cdk-constructs@0.6.0
  - @beesolve/lambda-keep-active@2.1.9
  - @beesolve/sqs-handler@0.2.9

## 0.19.1

### Patch Changes

- Updated dependencies [b868372]
  - @beesolve/cdk-constructs@0.5.0
  - @beesolve/lambda-keep-active@2.1.8
  - @beesolve/sqs-handler@0.2.8

## 0.19.0

### Minor Changes

- 3666a2a: `signInRequest` now emits `UnsuccessfulAuth`/`emailNotRegistered` instead of `EmailCodeAuth`
  when `allowSignUp` is `false` and the email is not registered. Previously an unregistered
  email received a sign-in code at step 1 and then a "not registered" email at step 2 (after
  submitting the code) — now it receives only the "not registered" email and never a code.

  To keep the request indistinguishable between registered and unregistered emails (preventing
  email enumeration and timing attacks), all other work is unchanged: the action token is still
  created with the same expiry and throttling, and the HTTP response still returns the same
  `token`/`referenceCode`/`expiresAt`. Only the emitted EventBridge event differs. The returned
  token is harmless for an unknown email because `signInComplete` creates no session when the
  account is missing and `allowSignUp` is `false`.

  When `allowSignUp` is `true`, behavior is unchanged (unknown emails continue to sign up at
  step 2). Consumers already subscribed to both `EmailCodeAuth` and `UnsuccessfulAuth` (as in the
  service-email-dashboard auth consumer) require no changes.

## 0.18.1

### Patch Changes

- Updated dependencies [029b8eb]
  - @beesolve/cdk-constructs@0.4.0
  - @beesolve/lambda-keep-active@2.1.7
  - @beesolve/sqs-handler@0.2.7

## 0.18.0

### Minor Changes

- 58111f6: Require SvelteKit 3: the `@sveltejs/kit` peer dependency range is now `^3.0.1` (was `^2.70.3`).

  The SSR session integration (`createSessionHandle`, `createInProcessSessionHandle`) is used from SvelteKit `hooks.server.ts`. Consumers must upgrade their app to SvelteKit 3 to use this version. No runtime code changed.

### Patch Changes

- fa73c6b: Fix: depend on the internal `@beesolve/lambda-keep-active` package via `workspace:^` instead of `catalog:`.

  `lambda-keep-active` is an intra-monorepo package, so it must be referenced with `workspace:^` like every other internal dependency - the `catalog:` is reserved for shared third-party dependencies. The package was also removed from the workspace catalog, where it did not belong. This resolves a changesets warning and ensures the published dependency range tracks the actual released version of `lambda-keep-active`.

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

- Updated dependencies [58111f6]
- Updated dependencies [b9e6f26]
  - @beesolve/lambda-keep-active@2.1.6
  - @beesolve/action-tokens@0.5.4
  - @beesolve/cdk-constructs@0.3.2
  - @beesolve/cdk-email-alarms@0.1.6
  - @beesolve/dynamo-helpers@0.2.1
  - @beesolve/helpers@0.2.1
  - @beesolve/lambda-fetch-api@2.1.2
  - @beesolve/sqs-handler@0.2.6

## 0.17.1

### Patch Changes

- b7c6890: Send a `Retry-After` header on `429` throttle responses.

  When `/auth/signInRequest` or `/auth/resendCode` is throttled, the `429` response now includes a `Retry-After` header with the number of seconds until a new code can be requested (sourced from `TokenThrottledError.retryAfterSeconds`). Clients can read it to show an accurate countdown instead of guessing the cooldown.

- Updated dependencies [b7c6890]
  - @beesolve/action-tokens@0.5.3

## 0.17.0

### Minor Changes

- d3ad659: Notify instead of leaking on unregistered sign-in, and make `UnsuccessfulAuth` a discriminated union on `code`.

  When `allowSignUp` is `false` and a sign-in is completed for an email address that has no account, `signInComplete` no longer returns "Email not registered." (which allowed account enumeration). It now emits an `UnsuccessfulAuth` event with `code: "emailNotRegistered"` and returns the same response shape as a successful sign-in, but without creating a session or setting a cookie. Subscribe to that event to notify the address owner.

  `UnsuccessfulAuth.detail` is now a discriminated union on a required `code`:

  - `{ code: "invalidToken", reason }`
  - `{ code: "emailNotRegistered", emailAddress, reason }`

  Migration for consumers of `@beesolve/auth-service/events`:

  - `detail.code` is now always present — branch on it.
  - `detail.emailAddress` now exists only on the `emailNotRegistered` variant. Narrow on `code === "emailNotRegistered"` before reading `emailAddress`; it is no longer nullable and is no longer present on other variants.

  ```ts
  if (isUnsuccessfulAuth(event)) {
    if (event.detail.code === "emailNotRegistered") {
      // event.detail.emailAddress is a string here
    }
  }
  ```

## 0.16.0

### Minor Changes

- c769f00: Refactor `Accounts.getOne` to a props object and tidy internal error handling.

  - **`Accounts.getOne` now takes a single props object**: `getOne({ username, exact })` instead of `getOne(username, { exact })`. The `exact` flag remains optional and defaults to `false`.
  - `Sessions.fetchMany` now validates its DynamoDB result with a Valibot schema instead of an unchecked type assertion.
  - `Accounts.getMany` now paginates fully via `queryAll` from `@beesolve/dynamo-helpers` instead of reading a single query page.
  - `AuthError` accepts `unknown` instead of `any` in its constructor.
  - `Sessions.parseOne` / `parseOneFull` drop the optional `errorMessage` parameter and throw fixed `BadRequestError` messages.

  BREAKING: `Accounts.getOne(username, options)` callers must migrate to `Accounts.getOne({ username, exact })`.

- f491d6b: Add user impersonation support.

  An impersonator (admin, support agent) can act as another user for support and debugging while preserving an audit trail of who initiated it. Impersonation is a reversible mutation on the impersonator's **own** session — no new session and no new cookie are created; the same session flips into impersonating mode by gaining an `impersonatedId` attribute.

  - **SDK `impersonate` command** (`AuthClient.invoke({ type: "impersonate", request: { targetUserId, cookieHeader } })`) parses `__Host-SID` from the impersonator's cookie header and mutates that session server-side (`SET impersonatedId`). It returns nothing — the impersonator's existing cookie automatically resolves to an impersonating session on the next request.
  - **`POST /auth/endImpersonation`** public endpoint ends impersonation by removing `impersonatedId` from the current session (the same session reverts to normal, with no cookie change) and emits `ImpersonationEnded` (JSON or 303 redirect via content negotiation).
  - **Discriminated session context**: `ValidSession` is now a union — `{ ..., impersonating: false }` or `{ ..., impersonating: true, impersonatedBy }`. While impersonating, `userId` is the effective (target) user and `impersonatedBy` is the impersonator. Handlers that only read `session.userId` are unaffected; those that care can pattern-match on `session.impersonating`. This applies to both the authorizer-based path (`getSessionContext` / `createSessionHandle`) and the in-process path (`SessionAuthorizer` / `withSession` / `createInProcessSessionHandle`).
  - **New EventBridge events**: `ImpersonationStarted` and `ImpersonationEnded` (`currentUserId` = impersonator, `targetUserId` = impersonated user).

  Authorization is the caller's responsibility — the auth service authenticates but does not decide who may impersonate. The calling service must verify the impersonator's permission before invoking the SDK command.

  Edge case: because the impersonation session is the impersonator's own and `session.userId` projects to the target while impersonating, "act as current user" operations keyed on `session.userId` (e.g. "sign out of all my devices") affect the **target**, not the impersonator. See the README Impersonation section and ADR-012.

  BREAKING: `ValidSession` changes from a flat object to a discriminated union. Consumers that destructure or spread the entire session object must handle both variants; accessing `userId`, `sessionId`, or `expiresAt` directly continues to work unchanged.

### Patch Changes

- Updated dependencies [b9696d1]
  - @beesolve/dynamo-helpers@0.2.0

## 0.15.1

### Patch Changes

- Updated dependencies [f02c1a4]
  - @beesolve/helpers@0.2.0
  - @beesolve/cdk-constructs@0.3.1
  - @beesolve/lambda-fetch-api@2.1.1
  - @beesolve/sqs-handler@0.2.5

## 0.15.0

### Minor Changes

- 5c417d7: Scope auth EventBridge events per application to prevent cross-app OTP email cross-talk.

  `AuthGateway`/`AuthService`:

  - New optional `appId` prop — the only knob. When set, the auth event `source` becomes `beesolve.auth.<appId>` instead of the default `beesolve.auth.api`, so two apps sharing an event bus no longer both receive each other's `EmailCodeAuth` events. The source string is computed once by the construct, exposed as the public `eventSource` field, and injected into the auth handler as `EVENT_SOURCE`.
  - Expose the resolved `eventSource` and the resolved `eventBus` (`IEventBus`) as public fields so consumers can subscribe to the exact source and bind rules to the exact bus the deployment uses.
  - No exported source helpers and no explicit `eventSource` input prop — the source format lives in a single place.

  `EmailServiceDashboard` / `DmarcDashboard`:

  - Their auth-events rule binds to `props.auth.eventBus` and filters on `props.auth.eventSource`, so it matches whether the auth deployment uses the default bus, a custom bus (`eventBusArn`), and/or a distinct `appId`. Previously the rule was hardcoded to `source: ["beesolve.auth.api"]` on the default bus, which silently stopped delivering OTP emails when auth was moved to a custom bus.
  - `EmailServiceDashboard` drops its `eventBusName` prop. SES configuration-set event destinations can only target the account `default` bus, so the email-events rule (and the internal `Emails` construct) must stay on `default`; auth isolation is configured via the `auth` construct instead. Isolate the dashboard's own sign-in flow by giving its `AuthGateway` a dedicated `eventBusArn` (and/or `appId`); the displayed delivery-status events continue to arrive on the default bus.

## 0.14.2

### Patch Changes

- 7b49cc3: Add a how-to guide for running auth-service with `kit-on-lambda` locally
  (`docs/how-to/local-development-with-kit-on-lambda.md`): why the authorizer/AWS
  context is unavailable under `vite dev`, mapping the dev `fallbackSession` to a real
  user via `DEV_USER_EMAIL`, loading `.env.local`, and the required
  `@beesolve/lambda-fetch-api` SSR-externals config. Linked from the README.

## 0.14.1

### Patch Changes

- f7e28a0: Raise `@sveltejs/kit` peer dependency range to ^2.70.3.

## 0.14.0

### Minor Changes

- ebd8317: Add passkey (WebAuthn) registration and authentication support.

  - New endpoints: `/auth/passkey/registerOptions`, `/auth/passkey/registerComplete`, `/auth/passkey/authOptions`, `/auth/passkey/authComplete`
  - Minimal CBOR decoder and COSE key parser for attestation/assertion verification (no external dependencies)
  - Account model extended with discriminated union schema supporting passkey-specific fields
  - New EventBridge events: `PasskeyRegistered`, `PasskeyAuthUsed`
  - CDK: `AuthGateway` accepts `rpId` and `rpName` props to enable passkey endpoints
  - Fix: `getOne` now accepts `{ exact: true }` option to preserve case-sensitive credential ID lookups

## 0.13.0

### Minor Changes

- f8e3f7b: Add `sessionRefreshInterval` prop to `AuthGateway` and `AuthService` constructs. The authorizer now skips session rotation when the current session is younger than the configured interval (default: 1 hour), reducing unnecessary DynamoDB writes while still running the authorizer on every request.

### Patch Changes

- d54dca7: Fix `identitySource` for `authorizerCache: "disabled"` — use empty array instead of `undefined` so CDK doesn't fall back to the default `$request.header.Authorization`, which caused API Gateway to return 401 without invoking the authorizer Lambda.
- Updated dependencies [d54dca7]
- Updated dependencies [d674ccd]
  - @beesolve/cdk-constructs@0.3.0
  - @beesolve/lambda-fetch-api@2.1.0
  - @beesolve/sqs-handler@0.2.4

## 0.12.1

### Patch Changes

- 0615a63: Move aws-cdk-lib and constructs from dependencies to peerDependencies to prevent duplicate package instances in consuming projects
- Updated dependencies [0615a63]
  - @beesolve/cdk-constructs@0.2.1
  - @beesolve/cdk-email-alarms@0.1.5
  - @beesolve/sqs-handler@0.2.2
  - @beesolve/action-tokens@0.5.2

## 0.12.0

### Minor Changes

- f1e4fc9: Add dual-mode request/response support. Handlers now accept both `application/json` and `application/x-www-form-urlencoded` request bodies via the new `getBody` helper. Sign-in and sign-out handlers return a JSON response when the client sends `Accept: application/json`, falling back to a 303 redirect otherwise. Fix redirect status from 301 to 303 (correct semantics for POST→redirect).

### Patch Changes

- Updated dependencies [f1e4fc9]
  - @beesolve/action-tokens@0.5.1
  - @beesolve/sqs-handler@0.2.1
  - @beesolve/lambda-fetch-api@2.0.2

## 0.11.0

### Minor Changes

- 04ed4d2: Add SSR session integration patterns for SvelteKit apps.

  - `createInProcessSessionHandle` — resolves sessions directly from DynamoDB without the API Gateway authorizer
  - `grantSessionAccess()` CDK method for granting a Lambda direct DynamoDB session access
  - `ensureCookieFunction` CloudFront Function to inject placeholder cookie for authorizer identity source
  - `"disabled"` authorizerCache mode for SSR apps where requests without cookies must reach the authorizer
  - `SessionContext` adds `"none"` type for routes where the authorizer did not run
  - `hasAuthorizerContext()` utility in lambda-fetch-api to detect authorizer presence

### Patch Changes

- Updated dependencies [04ed4d2]
  - @beesolve/lambda-fetch-api@2.0.1

## 0.10.0

### Minor Changes

- 3092176: Add SvelteKit integration (`@beesolve/auth-service/sveltekit`)

  - New `createSessionHandle` hook factory that populates `event.locals.session` from the Lambda authorizer context and forwards session cookies to the response
  - Dev fallback presets: `devValidSession`, `devInvalidSession`, `devExpiredSession`
  - New `getSessionContext()` with auto-detection of HTTP API (v2) vs REST API (v1)
  - Explicit `getSessionContextV1()` and `getSessionContextV2()` for full control
  - Optional `@sveltejs/kit` peer dependency (only needed when importing `/sveltekit`)

  Breaking changes:

  - Removed `requireSessionV1` and `requireSessionV2` (unused, replaced by `getSessionContext`)
  - Renamed internal `src/requireSession.ts` to `src/sessionContext.ts`

### Patch Changes

- Updated dependencies [3092176]
  - @beesolve/lambda-fetch-api@2.0.0

## 0.9.0

### Minor Changes

- 39a97ac: Split `Auth` CDK construct into `AuthGateway` (with API Gateway authorizer) and `AuthService` (standalone, no API Gateway). Add `./sessionAuthorizer` export with `SessionAuthorizer` class and `withSession` wrapper for in-process session verification. Extract shared authorize logic into `src/authorize.ts` and refactor CDK code into composable helper functions.

## 0.8.0

### Minor Changes

- c5a8322: Add resend code endpoint (`/auth/resendCode`) with per-email throttling and configurable cooldown. Migrate `signInRequest` to use `createNewWithThrottling` with reference code generation. Map `TokenThrottledError` to HTTP 429. Add `resendCooldown` and `drainOnResend` CDK props.

  Update README: add mermaid sequence diagrams, use relative URLs in client examples, document resend flow, add FAQ entries.

## 0.7.0

### Minor Changes

- ff131ea: Date fields (`expiresAt`, `createdAt`, `startedAt`, `updatedAt`) are now ISO timestamp strings instead of `Date` objects. Use `Date.parse(value)` for comparisons or `new Date(value)` to convert.

  Migrate from Biome to Oxlint + Oxfmt. Add `@beesolve/lint-config` with custom rules. Replace `T[]` with `Array<T>` syntax. Add typeguards to lambda-fetch-api authorizer.

### Patch Changes

- Updated dependencies [ff131ea]
  - @beesolve/action-tokens@0.5.0
  - @beesolve/lambda-fetch-api@1.0.1
  - @beesolve/helpers@0.1.7

## 0.6.1

### Patch Changes

- 3b965b3: Fix API Gateway access log deployment failure by adding required `format` field to `accessLogSettings`.

## 0.6.0

### Minor Changes

- c2bd8aa: Add optional `encryptionKey` prop for customer-managed KMS encryption on all data-at-rest resources (DynamoDB tables and SQS queues).

  **@beesolve/cdk-constructs**

  - `SqsWithDlq`: add `encryptionKey?: IKey` — uses KMS encryption when provided
  - `Nodejs24Function`: add VPC + DynamoDB Gateway Endpoint documentation

  **@beesolve/sqs-handler**

  - `SqsHandler`: add `encryptionKey?: IKey` — forwarded to SQS queues

  **@beesolve/action-tokens**

  - Add `encryptionKey?: IKey` for customer-managed table encryption
  - Add `contributorInsights?: boolean` for CloudWatch Contributor Insights
  - Default `deletionProtection` to `true` when `removalPolicy` is `RETAIN`
  - Default `pointInTimeRecoveryEnabled` to `true` when `deletionProtection` is `true`

  **@beesolve/auth-service**

  - Add `encryptionKey?: IKey` applied to all tables and SQS queues
  - Add `contributorInsights?: boolean` (default `true` in prod)
  - Add `accessLogging?: boolean` for HTTP API access logs (default `true` in prod)
  - Add `authorizerReservedConcurrency?: number`
  - Add `sdkHandlerReservedConcurrency?: number`
  - Add CDK warning when `alarms` is not provided

### Patch Changes

- Updated dependencies [c2bd8aa]
  - @beesolve/cdk-constructs@0.2.0
  - @beesolve/sqs-handler@0.2.0
  - @beesolve/action-tokens@0.4.0

## 0.5.0

### Minor Changes

- d34336c: Fix cross-stack CloudFormation export error for Lambda@Edge version ARN. Add `createAuthBehavior(scope)` method to create the edge function within the consuming stack, avoiding export update conflicts. Fix session refresh drift check to compare against `createdAt` instead of `startedAt`.

## 0.4.1

### Patch Changes

- 7253dfa: fix prevention of rotating young sessions

## 0.4.0

### Minor Changes

- 35eb37e: implement AuthHandler OAC instead of origin token

## 0.3.2

### Patch Changes

- 9823894: fix session list type

## 0.3.1

### Patch Changes

- dc5d7bf: add missing prebuilt tasks handler

## 0.3.0

### Minor Changes

- 5628db5: Security hardening based on OWASP Top 10:2025 review:

  - **[Critical]** Fix open redirect via unvalidated `redirectTo` — decode + validate against `^/(?!/)`
  - **[High]** Add `requireSessionV1`/`requireSessionV2` middleware and `withDevSession` dev helper
  - **[High]** Add authorizer cache presets (`immediate`/`balanced`/`relaxed`) — default changed from 1h to `balanced` (45s)
  - **[Medium]** Add optional WAF rule group for rate limiting (`waf` prop)
  - **[Medium]** Reduce OTP `remainingUses` from 10 to 3
  - **[Low]** Emit `UnsuccessfulAuth` event from `signInComplete`
  - **[Low]** Replace `catch(asNull)` in sign-out with SQS retry for eventual session deletion
  - **[Low]** Restrict CORS to `frontendUri` with explicit allowed headers
  - **[Low]** Change `__Host-DataToken` to `SameSite=Strict`
  - **[Low]** Remove validation error details from response (log server-side only)
  - **[Low]** Add schema validation per type branch in `sdkHandler`
  - **[Low]** Add `sessions.deleteAllForUser` and expose via SDK (`deleteAllSessions` command)
  - **[Low]** Add origin verification token for CloudFront → Lambda

  ### Breaking changes
  - `authorizerCacheTtl` prop replaced with `authorizerCache` (preset string or `Duration`)
  - Default authorizer cache changed from 1h to 45s
  - CORS no longer allows all origins — `frontendUri` is now required and used
  - `UnsuccessfulAuth` event detail changed from `{ userId }` to `{ emailAddress, reason }`
  - `ORIGIN_TOKEN` env var now required (auto-injected by CDK construct)
  - SQS queue now always created (new `BEESOLVE_TASKS_MAIN_QUEUE_URL` env var)

### Patch Changes

- Updated dependencies [5628db5]
  - @beesolve/action-tokens@0.3.0

## 0.2.1

### Patch Changes

- cb6e17e: Fix `./api` export and publish pipeline.

  **`./api` export now ships compiled JavaScript**

  Previously the `./api` entry pointed at the raw `api.ts` source file, which failed in standard Node.js environments. It is now built by bunup and exported as `dist/api.js` with a matching `dist/api.d.ts` declaration file, consistent with all other package exports.

  **Publish pipeline path corrected**

  `dependencies.json` referenced `packages/auth` instead of `packages/service-auth`, causing the CI publish script to fail silently and leave the package unpublished (or published without the prebuilt Lambda zip files). The path is now correct so `prepublishOnly` runs and `dist/api.zip`, `dist/authorizer.zip`, and `dist/sdkHandler.zip` are included in the tarball.

## 0.2.0

### Minor Changes

- 02a7ace: Add `@beesolve/auth-service` package — passwordless email-code auth backed by DynamoDB and EventBridge, deployable via CDK.
  - **CDK construct** (`/cdk`): provisions DynamoDB tables (Sessions, Accounts), three Lambda functions (auth API, authorizer, SDK bridge), a Lambda Function URL (`authUrl`) for public auth endpoints, and an API Gateway HTTP API (`api`) for session-protected routes. Designed for same-domain CloudFront deployment — see `docs/cloudfront.md`.
  - **API handler**: handles `POST /auth/signInRequest`, `POST /auth/signInComplete`, and `POST /auth/signOut`. Emits EventBridge events on each action.
  - **Lambda authorizer**: validates `__Host-SID` session cookies, rotates sessions transparently, and forwards session context to downstream Lambdas.
  - **SDK client** (`/sdk`): server-to-server `AuthClient` for account lookup, account creation, and session listing from other Lambdas granted access via `auth.grantSdkAccess`.
  - **Typed event helpers** (`/events`): consumer-facing TypeScript types and `parseAuthEvent` / `isEmailCodeAuth` / `isSessionInvalidated` (etc.) type guards for processing EventBridge events via SQS without casting to `any`.
  - **Cookie utilities** (main export): `parseSid`, `parseDataTokenCookie`, `toDataTokenCookie`, `addSetCookies` helpers for server-side middleware.
  - **Error types** (main export): `BadRequestError`, `ForbiddenError`, `NotFoundError`, `UnauthorizedError`.
  - **Docs**: `docs/consuming-events.md` (typed EventBridge handler, locale detection), `docs/data-token.md` (anonymous-to-authenticated handoff), `docs/cloudfront.md` (complete CDK CloudFront example).

### Patch Changes

- Updated dependencies [d425826]
- Updated dependencies [9ac7256]
  - @beesolve/action-tokens@0.2.0
  - @beesolve/cdk-constructs@0.1.30
