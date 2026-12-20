# @beesolve/dmarc-reports

## 1.1.2

### Patch Changes

- Updated dependencies [e381d58]
  - @beesolve/cdk-constructs@3.0.0
  - @beesolve/lambda-keep-active@2.3.2

## 1.1.1

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0
  - @beesolve/lambda-keep-active@2.3.1

## 1.1.0

### Minor Changes

- 994213c: Deploy Lambda functions on the Node.js 26 runtime by using `Nodejs26Function` from `@beesolve/cdk-constructs`.

### Patch Changes

- Updated dependencies [994213c]
- Updated dependencies [994213c]
  - @beesolve/cdk-constructs@1.2.0
  - @beesolve/lambda-keep-active@2.3.0

## 1.0.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/cdk-constructs@1.1.1
  - @beesolve/dmarc-parser@1.0.2
  - @beesolve/lambda-keep-active@2.2.2

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/cdk-constructs@1.0.0
  - @beesolve/dmarc-parser@1.0.0
  - @beesolve/lambda-keep-active@2.1.15

## 0.1.8

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.
- Updated dependencies [010a478]
- Updated dependencies [0937ad2]
  - @beesolve/dmarc-parser@0.1.5
  - @beesolve/cdk-constructs@0.9.0
  - @beesolve/lambda-keep-active@2.1.13

## 0.1.7

### Patch Changes

- Updated dependencies [a185bd5]
  - @beesolve/cdk-constructs@0.8.0
  - @beesolve/lambda-keep-active@2.1.12

## 0.1.6

### Patch Changes

- Updated dependencies [b34d2a6]
  - @beesolve/cdk-constructs@0.7.0
  - @beesolve/lambda-keep-active@2.1.10

## 0.1.5

### Patch Changes

- Updated dependencies [09efb63]
  - @beesolve/cdk-constructs@0.6.0
  - @beesolve/lambda-keep-active@2.1.9

## 0.1.4

### Patch Changes

- Updated dependencies [b868372]
  - @beesolve/cdk-constructs@0.5.0
  - @beesolve/lambda-keep-active@2.1.8

## 0.1.3

### Patch Changes

- Updated dependencies [029b8eb]
  - @beesolve/cdk-constructs@0.4.0
  - @beesolve/lambda-keep-active@2.1.7

## 0.1.2

### Patch Changes

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

- Updated dependencies [58111f6]
- Updated dependencies [b9e6f26]
  - @beesolve/dmarc-parser@0.1.3
  - @beesolve/lambda-keep-active@2.1.6
  - @beesolve/cdk-constructs@0.3.2

## 0.1.1

### Patch Changes

- 6c35fb0: Fix Authentication-Results header parsing for CRLF line endings (real SES emails use `\r\n`, not `\n`)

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

## 0.0.4

### Patch Changes

- c0d250e: Fix CDK handler entry path to use `handler/` relative to import.meta.url (consistent with published dist layout)

## 0.0.3

### Patch Changes

- 67f4065: Fix CDK handler entry path from `handler/` to `dist/handler/` to match actual build output location

## 0.0.2

### Patch Changes

- Updated dependencies [d54dca7]
  - @beesolve/cdk-constructs@0.3.0
  - @beesolve/lambda-keep-active@2.1.3
