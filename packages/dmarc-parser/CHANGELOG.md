# @beesolve/dmarc-parser

## 1.1.0

### Minor Changes

- 77f0424: Cap decompression: attachments over 10 MiB are rejected, gzip/deflate output is limited to 10 MiB via `maxOutputLength`, zips are limited to 100 entries, and zip offsets and declared sizes are validated against the buffer. Only the first `.xml` zip entry is inflated.

## 1.0.3

### Patch Changes

- 58e032e: upgrade dependencies

## 1.0.2

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.

## 1.0.1

### Patch Changes

- fc1962a: Upgrade dependencies. The dashboards now use `kit-on-lambda` 2.0.1 with `@sveltejs/kit` 3.4.1 (all dashboards deploy on the Node.js runtime, so the Bun runtime changes do not apply).

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

## 0.1.6

### Patch Changes

- e879cb5: chore: upgrade dependencies

## 0.1.5

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.

## 0.1.4

### Patch Changes

- b80dac0: Update `mailparser` to `^3.9.38`.

## 0.1.3

### Patch Changes

- 58111f6: Upgrade dependencies.

  - `dmarc-parser`: bump `fast-xml-parser`, `mailparser`, and `@types/mailparser`.
  - `lambda-keep-active`: bump `@aws-sdk/client-lambda`, `@aws-sdk/client-resource-groups-tagging-api`, and the `aws-cdk-lib` dependency and peer range.
  - `lint-config`: bump `oxlint-plugin-eslint` and raise the `oxfmt`, `oxlint`, and `oxlint-tsgolint` peer ranges to match the toolchain versions used across the monorepo.

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

## 0.1.2

### Patch Changes

- 8b821bc: chore: upgrade dependencies

## 0.1.1

### Patch Changes

- f7e28a0: Update `fast-xml-parser` to ^5.11.1 and `mailparser` to ^3.9.20.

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
