# @beesolve/email-service

## 2.0.2

### Patch Changes

- Updated dependencies [e381d58]
  - @beesolve/cdk-constructs@3.0.0

## 2.0.1

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0

## 2.0.0

### Major Changes

- 77f0424: Breaking: public URL attachments must use `https:`, must resolve only to public addresses (loopback, private, link-local and reserved ranges are rejected, the validated address is the one connected to), redirects are not followed, non-2xx responses fail, and the body is streamed with a 25 MB cap that does not rely on `content-length`.

## 1.1.0

### Minor Changes

- 994213c: Deploy Lambda functions on the Node.js 26 runtime by using `Nodejs26Function` from `@beesolve/cdk-constructs`.

### Patch Changes

- Updated dependencies [994213c]
  - @beesolve/cdk-constructs@1.2.0

## 1.0.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/cdk-constructs@1.1.1
  - @beesolve/helpers@1.0.1

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/cdk-constructs@1.0.0
  - @beesolve/helpers@1.0.0

## 0.5.8

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.
- Updated dependencies [010a478]
- Updated dependencies [0937ad2]
  - @beesolve/helpers@0.2.2
  - @beesolve/cdk-constructs@0.9.0

## 0.5.7

### Patch Changes

- Updated dependencies [a185bd5]
  - @beesolve/cdk-constructs@0.8.0

## 0.5.6

### Patch Changes

- Updated dependencies [b34d2a6]
  - @beesolve/cdk-constructs@0.7.0

## 0.5.5

### Patch Changes

- Updated dependencies [09efb63]
  - @beesolve/cdk-constructs@0.6.0

## 0.5.4

### Patch Changes

- Updated dependencies [b868372]
  - @beesolve/cdk-constructs@0.5.0

## 0.5.3

### Patch Changes

- Updated dependencies [029b8eb]
  - @beesolve/cdk-constructs@0.4.0

## 0.5.2

### Patch Changes

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

- Updated dependencies [b9e6f26]
  - @beesolve/cdk-constructs@0.3.2
  - @beesolve/helpers@0.2.1

## 0.5.1

### Patch Changes

- Updated dependencies [f02c1a4]
  - @beesolve/helpers@0.2.0
  - @beesolve/cdk-constructs@0.3.1

## 0.5.0

### Minor Changes

- 936adc3: Remove DynamoDB message persistence from the email service. The sent-log role is now owned by `@beesolve/email-service-dashboard`, which projects this service's EventBridge lifecycle events into its own DynamoDB table and stores request bodies in its own S3 bucket — so the email service no longer needs to persist anything itself.

  The CDK construct no longer provisions the `EmailLog` DynamoDB table and drops the now-unused props `messagesRetentionDays`, `isProd`, `removalPolicy`, and `deletionProtection`. The handler no longer writes send records to DynamoDB, and the SDK drops the `getMessage` method along with the `BEESOLVE_EMAILS_TABLE_NAME` env var. EventBridge (`EmailSentSuccess` / `EmailSentFailure`) is now the single integration point for observing sends. See `docs/adr-002-drop-dynamodb-message-persistence.md`.

## 0.4.1

### Patch Changes

- b827446: Tighten the `@beesolve/email-service/events` parse contract. All seven event schemas (`EmailSentSuccess`, `EmailSentFailure`, `Email Delivered`, `Email Bounced`, `Email Complaint`, `Email Sent`, `Email Rejected`) now require a top-level `id: string` (the EventBridge event id, usable as an idempotency key), and `EmailSentSuccess` now carries the full `request` payload in `detail`. The `is*` type guards validate against these schemas via `v.is(...)` rather than checking `detail-type` alone, so a malformed event no longer narrows to a typed event.
- 22f3dce: Fix the SES `detail-type` values in `@beesolve/email-service/events` to match the event names AWS SES actually publishes to EventBridge. The delivery, bounce, complaint, send, and reject schemas previously matched `"SES Delivery"`, `"SES Bounce"`, `"SES Complaint"`, `"SES Message Sent"`, and `"SES Reject"`, which never occur — SES emits `"Email Delivered"`, `"Email Bounced"`, `"Email Complaint"`, `"Email Sent"`, and `"Email Rejected"`. As a result `parseEmailEvent` returned `null` for every SES event and consumers silently dropped all delivery/bounce/complaint/reject/send notifications. The schemas now use the correct `detail-type` literals so these events parse and are processed. Additionally, `mail.headers` and `mail.commonHeaders` are now optional, since SES does not always populate them (e.g. a templated Send event before the subject is rendered).

## 0.4.0

### Minor Changes

- 562809c: Add `replyToAddresses` support to `sendEmail`. Reply-to addresses are passed through to SES as `ReplyToAddresses` and, unlike the sender, do not need to be verified in SES.

## 0.3.6

### Patch Changes

- Updated dependencies [d54dca7]
  - @beesolve/cdk-constructs@0.3.0

## 0.3.5

### Patch Changes

- 834140e: Fix return-await in try/finally block to preserve stack traces on attachment fetch errors

## 0.3.4

### Patch Changes

- 0615a63: Move aws-cdk-lib and constructs from dependencies to peerDependencies to prevent duplicate package instances in consuming projects
- Updated dependencies [0615a63]
  - @beesolve/cdk-constructs@0.2.1

## 0.3.3

### Patch Changes

- f1e4fc9: Improve documentation: rewrite READMEs for clarity, add ADR documents, and reorganize docs structure.

## 0.3.2

### Patch Changes

- Updated dependencies [c2bd8aa]
  - @beesolve/cdk-constructs@0.2.0

## 0.3.1

### Patch Changes

- a1a259e: add permissions for configuration-set

## 0.3.0

### Minor Changes

- 8fad7d8: fix permissions

## 0.2.0

### Minor Changes

- 7ef69a7: Add `./events` entry point, templating helpers, and documentation.

  **New: `@beesolve/email-service/events`**

  Typed EventBridge event types and runtime helpers for both event sources the email service emits:

  - `beesolve.email.api` — `EmailSentSuccess`, `EmailSentFailure`
  - `aws.ses` — `SES Delivery`, `SES Bounce`, `SES Complaint`, `SES Message Sent`, `SES Reject`

  All types are derived from valibot schemas. `parseEmailEvent(body)` safely parses and validates an SQS record body; `is*` type guards narrow the union type in handlers.

  **New: `hydrateTemplate()` in `@beesolve/email-service/templating`**

  Replaces `$$$__KEY__$$$` placeholder tokens in pre-built HTML/text with runtime values. Pairs with the pre-build pattern to keep React out of the Lambda bundle.

  **New: `buildTemplates()` in `@beesolve/email-service/templating`**

  Build-time helper that discovers React template components in a directory, renders each with all requested locales, and writes `<name>_<locale>.json` files. Eliminates the need to hand-write the build script in every consuming package.

### Patch Changes

- Updated dependencies [9ac7256]
  - @beesolve/cdk-constructs@0.1.30

## 0.1.20

### Patch Changes

- adf27f3: fix several correctness, error handling, and security issues
  - DynamoDB `batchWrite` now chunked into ≤25-item groups; previously would throw for emails with many recipients
  - EventBridge `putEvents` failures are now logged instead of silently swallowed
  - Sender `emailAddress` field now validated as a valid email address
  - Public attachment fetching now has a 10s timeout and a 25 MB size guard
  - SES IAM policy scoped to account identities instead of `"*"`
  - Migrated from SES v1 (`SendRawEmail`) to SES v2 (`SendEmailCommand`); raises effective message size limit from 10 MB to 40 MB
