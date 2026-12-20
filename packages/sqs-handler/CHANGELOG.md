# @beesolve/sqs-handler

## 1.1.2

### Patch Changes

- Updated dependencies [e381d58]
  - @beesolve/cdk-constructs@3.0.0

## 1.1.1

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0

## 1.1.0

### Minor Changes

- 994213c: Deploy Lambda functions on the Node.js 26 runtime by using `Nodejs26Function` from `@beesolve/cdk-constructs`.

### Patch Changes

- Updated dependencies [994213c]
  - @beesolve/cdk-constructs@1.2.0

## 1.0.2

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/cdk-constructs@1.1.1
  - @beesolve/cdk-email-alarms@1.0.1
  - @beesolve/helpers@1.0.1

## 1.0.1

### Patch Changes

- d3835a5: `@types/aws-lambda` is now a dependency instead of a dev dependency. The published type declarations import from `aws-lambda`, so consumers without `@types/aws-lambda` installed got type errors such as TS2883 ("cannot be named without a reference to ...").
- Updated dependencies [85d735e]
  - @beesolve/cdk-constructs@1.1.0

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/cdk-constructs@1.0.0
  - @beesolve/cdk-email-alarms@1.0.0
  - @beesolve/helpers@1.0.0

## 0.2.12

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.
- Updated dependencies [010a478]
- Updated dependencies [0937ad2]
  - @beesolve/cdk-email-alarms@0.1.8
  - @beesolve/helpers@0.2.2
  - @beesolve/cdk-constructs@0.9.0

## 0.2.11

### Patch Changes

- Updated dependencies [a185bd5]
  - @beesolve/cdk-constructs@0.8.0

## 0.2.10

### Patch Changes

- Updated dependencies [b34d2a6]
  - @beesolve/cdk-constructs@0.7.0

## 0.2.9

### Patch Changes

- Updated dependencies [09efb63]
  - @beesolve/cdk-constructs@0.6.0

## 0.2.8

### Patch Changes

- Updated dependencies [b868372]
  - @beesolve/cdk-constructs@0.5.0

## 0.2.7

### Patch Changes

- Updated dependencies [029b8eb]
  - @beesolve/cdk-constructs@0.4.0

## 0.2.6

### Patch Changes

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

- Updated dependencies [b9e6f26]
  - @beesolve/cdk-constructs@0.3.2
  - @beesolve/cdk-email-alarms@0.1.6
  - @beesolve/helpers@0.2.1

## 0.2.5

### Patch Changes

- Updated dependencies [f02c1a4]
  - @beesolve/helpers@0.2.0
  - @beesolve/cdk-constructs@0.3.1

## 0.2.4

### Patch Changes

- Updated dependencies [d54dca7]
  - @beesolve/cdk-constructs@0.3.0

## 0.2.3

### Patch Changes

- 834140e: Fix floating promises in queued function invocations

  - `localInvocation` mode now properly awaits the handler function
  - SQS `send()` is now awaited, ensuring message delivery errors are caught

## 0.2.2

### Patch Changes

- 0615a63: Move aws-cdk-lib and constructs from dependencies to peerDependencies to prevent duplicate package instances in consuming projects
- Updated dependencies [0615a63]
  - @beesolve/cdk-constructs@0.2.1
  - @beesolve/cdk-email-alarms@0.1.5

## 0.2.1

### Patch Changes

- f1e4fc9: Improve documentation: rewrite READMEs for clarity, add ADR documents, and reorganize docs structure.

## 0.2.0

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

## 0.1.22

### Patch Changes

- d0a811d: fix test imports to use each package's public index instead of internal `src/` paths
- Updated dependencies [d0a811d]
  - @beesolve/helpers@0.1.6

## 0.1.21

### Patch Changes

- adf27f3: throw explicitly on unknown function name instead of silently no-oping
- Updated dependencies [adf27f3]
  - @beesolve/cdk-email-alarms@0.1.4
