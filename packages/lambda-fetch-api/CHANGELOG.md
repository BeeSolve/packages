# @beesolve/lambda-fetch-api

## 2.2.1

### Patch Changes

- 77f0424: Do not throw for events without `headers`. Document that `ORIGIN` should be set because `Host` and `X-Forwarded-Proto` are client controlled otherwise.

## 2.2.0

### Minor Changes

- 3aad153: The request URL is no longer built from the attacker-controlled `Origin` header. That made `url.origin` always equal the request `Origin`, which disabled SvelteKit's CSRF check. The URL now uses the `ORIGIN` environment variable when set (a canonical origin such as `https://example.com`), and otherwise the `Host` header.

  **Action required behind CloudFront without a forwarded viewer `Host` (for example `kit-on-lambda`):** set `ORIGIN` on the function to the public origin. Without it, `url.origin` is the Function URL host and SvelteKit rejects every `POST` (remote functions, forms) with 403. See the README section "Request URL and the `ORIGIN` environment variable".

  The streaming handler now returns `400 Bad Request` for malformed request URLs instead of failing with a stack trace.

## 2.1.6

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/helpers@1.0.1

## 2.1.5

### Patch Changes

- d3835a5: `@types/aws-lambda` is now a dependency instead of a dev dependency. The published type declarations import from `aws-lambda`, so consumers without `@types/aws-lambda` installed got type errors such as TS2883 ("cannot be named without a reference to ...").

## 2.1.4

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/helpers@1.0.0

## 2.1.3

### Patch Changes

- 07a3f5e: Return `400 Bad Request` instead of crashing the handler when the incoming
  request has a malformed URL. Internet scanners probe API Gateway with paths like
  `//`, `//?phpinfo=1`, and `//:2375/containers/json`, which `new URL()` rejects
  with `ERR_INVALID_URL`; previously this threw out of `awsRequest` and surfaced as
  a Lambda invocation error (and a `Errors` alarm). `awsEventURL` now wraps URL
  construction and throws a typed `MalformedRequestError` for `ERR_INVALID_URL`,
  rethrowing anything else untouched so genuine failures still surface as 500s. The
  `asHttp*Handler` factories catch `MalformedRequestError` and return a 400 without
  invoking the inner fetch. `MalformedRequestError` is exported.

## 2.1.2

### Patch Changes

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

- Updated dependencies [b9e6f26]
  - @beesolve/helpers@0.2.1

## 2.1.1

### Patch Changes

- Updated dependencies [f02c1a4]
  - @beesolve/helpers@0.2.0

## 2.1.0

### Minor Changes

- d674ccd: Use the `Origin` header to derive the request hostname when available, removing the need to manually configure `csrf.trustedOrigins` and `paths.assets` in SvelteKit's `svelte.config.js`.

  Narrow the exported `Context` type to `Omit<LambdaContext, "done" | "succeed" | "fail">`, removing long-deprecated callback methods. If your code references `context.done`, `context.succeed`, or `context.fail`, remove those calls — they were already non-functional in modern Lambda runtimes.

## 2.0.3

### Patch Changes

- 834140e: Fix promise rejection to always wrap abort reason in Error object

## 2.0.2

### Patch Changes

- f1e4fc9: Improve documentation: rewrite READMEs for clarity, add ADR documents, and reorganize docs structure.

## 2.0.1

### Patch Changes

- 04ed4d2: Add SSR session integration patterns for SvelteKit apps.

  - `createInProcessSessionHandle` — resolves sessions directly from DynamoDB without the API Gateway authorizer
  - `grantSessionAccess()` CDK method for granting a Lambda direct DynamoDB session access
  - `ensureCookieFunction` CloudFront Function to inject placeholder cookie for authorizer identity source
  - `"disabled"` authorizerCache mode for SSR apps where requests without cookies must reach the authorizer
  - `SessionContext` adds `"none"` type for routes where the authorizer did not run
  - `hasAuthorizerContext()` utility in lambda-fetch-api to detect authorizer presence

## 2.0.0

### Major Changes

- 3092176: Remove schema-less overloads from `getAwsLambdaAuthorizerContext` and `getAwsCustomAuthorizerContext`

  Schema argument is now always required — the no-argument overload that returned untyped `unknown` has been removed. This enforces type-safe access to authorizer payloads.

  Other changes:

  - Refactored `parseWithSchema` to use named object parameter
  - Moved private helpers below exports
  - Removed `export type { StandardSchemaV1 }` re-export (import directly from `@standard-schema/spec`)

## 1.0.2

### Patch Changes

- 5708b67: fix dependencies

## 1.0.1

### Patch Changes

- ff131ea: Date fields (`expiresAt`, `createdAt`, `startedAt`, `updatedAt`) are now ISO timestamp strings instead of `Date` objects. Use `Date.parse(value)` for comparisons or `new Date(value)` to convert.

  Migrate from Biome to Oxlint + Oxfmt. Add `@beesolve/lint-config` with custom rules. Replace `T[]` with `Array<T>` syntax. Add typeguards to lambda-fetch-api authorizer.

- Updated dependencies [ff131ea]
  - @beesolve/helpers@0.1.7

## 1.0.0

### Major Changes

- 0361bea: Replace header-based event/context propagation with AsyncLocalStorage.

  **New API:**

  - `getAwsEvent()` — returns the current invocation's event (v1 or v2)
  - `getAwsV1Event()` — returns the event typed as `APIGatewayProxyEvent`, throws if it's a v2 event
  - `getAwsV2Event()` — returns the event typed as `APIGatewayProxyEventV2`, throws if it's a v1 event
  - `getAwsContext()` — returns the original `Context` object (no serialization; `getRemainingTimeInMillis()` works natively)
  - `runWithAwsContext(event, context, fn)` — runs `fn` inside a store populated with the given event and context; use this in tests
  - `NotInHandlerContextError` — thrown when a getter is called outside of a handler invocation

  **Removed (breaking):**

  - `toAwsEvent(request)`, `toAwsV1Event(request)`, `toAwsV2Event(request)`, `toAwsContext(request)` → use `getAws*()` instead
  - `withAwsEvent(request, event)`, `withAwsContext(request, context)` → use `runWithAwsContext(event, context, fn)` in tests
  - `MissingAwsEventHeaderError`, `MissingAwsContextHeaderError`, `InvalidAwsEventHeaderError`, `InvalidAwsContextHeaderError` → replaced by `NotInHandlerContextError`
  - `context` parameter on `awsRequest()` — it is no longer needed

  `valibot` has been removed as a runtime dependency.

### Minor Changes

- e62252d: Add authorizer handler variants and Standard Schema-compatible payload getters.

  **New handler variants:**

  - `asLambdaAuthorizedHttpV2Handler<TAuth>(fetch)` — for HTTP API v2 routes protected by a Lambda authorizer; the Lambda event is typed as `APIGatewayProxyEventV2WithLambdaAuthorizer<TAuth>`
  - `asCustomAuthorizedHttpV1Handler<TAuth>(fetch)` — for REST API v1 routes with a custom/Lambda authorizer; the event is typed as `APIGatewayProxyWithLambdaAuthorizerEvent<TAuth>`

  **New payload getters (callable inside any handler invocation):**

  - `getAwsLambdaAuthorizerContext()` — returns `unknown`; reads `event.requestContext.authorizer.lambda` from the stored v2 event
  - `getAwsLambdaAuthorizerContext(schema)` — validates the payload with any [Standard Schema](https://standardschema.dev/) compatible library (valibot, zod, arktype, …) and returns `Promise<OutputType>`
  - `getAwsCustomAuthorizerContext()` — returns `unknown`; reads `event.requestContext.authorizer` from the stored v1 event
  - `getAwsCustomAuthorizerContext(schema)` — same as above with schema validation

  **New error class:** `AuthorizerContextValidationError` — thrown when the schema rejects the authorizer payload.

  The `StandardSchemaV1` interface is exported from the package so consumers can reference it without an additional dependency.

- feabe20: Add typed event accessors, valibot validation, and local testing helpers.
  - `toAwsV1Event(request)` and `toAwsV2Event(request)` — typed variants of `toAwsEvent` for when the caller knows which API Gateway version they're working with. `toAwsEvent` is kept as the auto-detecting union form.
  - `withAwsEvent(request, event)` and `withAwsContext(request, context)` — helpers for building test requests without going through a full `awsRequest()` call.
  - `InvalidAwsEventHeaderError` and `InvalidAwsContextHeaderError` — thrown when the header is present but fails schema validation.
  - The `aws-event` and `aws-context` headers are now validated with valibot schemas on decode.

### Patch Changes

- a4057f0: Fix `set-cookie` leaking into the flat `headers` object when cookies are present — it now only appears in `multiValueHeaders` (v1) or `cookies` (v2) as API Gateway expects. Export `MissingAwsEventHeaderError` and `MissingAwsContextHeaderError` so callers can catch them specifically.

## 0.1.8

### Patch Changes

- d0a811d: fix test imports to use each package's public index instead of internal `src/` paths
- Updated dependencies [d0a811d]
  - @beesolve/helpers@0.1.6

## 0.1.7

### Patch Changes

- adf27f3: fix content-type regex to correctly anchor `application/json` and related types; previously `application/jsonx` would be incorrectly treated as text
