# @beesolve/dmarc-consumer

## 1.2.4

### Patch Changes

- c5192d1: Only record DKIM selectors of signatures made by the report's domain. Reports also list signatures by other domains (for example the extra `amazonses.com` signature SES adds), and checking those selectors under the report's domain produced a false "DKIM selector is not published" warning.

  The IP backfill ("Refresh IP details") now also rebuilds a domain's stored selectors from its reports, which removes selectors recorded before this fix. Run it, then "Refresh DNS", to clear an existing false warning.

## 1.2.3

### Patch Changes

- Updated dependencies [3d512a5]
- Updated dependencies [e381d58]
  - @beesolve/ip-info@1.2.0
  - @beesolve/cdk-constructs@3.0.0
  - @beesolve/dmarc-reports@1.1.2
  - @beesolve/realtime-server@0.2.2
  - @beesolve/sqs-handler@1.1.2

## 1.2.2

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0
  - @beesolve/dmarc-reports@1.1.1
  - @beesolve/realtime-server@0.2.1
  - @beesolve/sqs-handler@1.1.1

## 1.2.1

### Patch Changes

- Updated dependencies [70b010e]
  - @beesolve/realtime-core@0.2.0
  - @beesolve/realtime-server@0.2.0

## 1.2.0

### Minor Changes

- fca0866: Live job status in the DMARC dashboard. `DmarcDashboard` accepts `realtime: { scope }`, which adds an IoT Core WebSocket behind CloudFront so the domain page refreshes when an IP backfill or DNS refresh finishes. `DmarcConsumer.grantRealtime(realtime)` lets the tasks worker publish the new `jobRunChanged` channel, exported from `@beesolve/dmarc-consumer/realtime`. The realtime authorizer of `@beesolve/auth-service` now hashes a session `userId` that is not a valid realtime id (an email address, for example) instead of denying the connection. `EmailServiceDashboard` accepts the same `realtime: { scope }` prop and pushes message changes to the overview, messages list and message detail pages.

## 1.1.0

### Minor Changes

- 994213c: Deploy Lambda functions on the Node.js 26 runtime by using `Nodejs26Function` from `@beesolve/cdk-constructs`.

### Patch Changes

- Updated dependencies [994213c]
- Updated dependencies [994213c]
  - @beesolve/cdk-constructs@1.2.0
  - @beesolve/sqs-handler@1.1.0
  - @beesolve/dmarc-reports@1.1.0

## 1.0.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/cdk-constructs@1.1.1
  - @beesolve/dmarc-parser@1.0.2
  - @beesolve/dmarc-reports@1.0.1
  - @beesolve/helpers@1.0.1
  - @beesolve/ip-info@1.0.1
  - @beesolve/sqs-handler@1.0.2

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/cdk-constructs@1.0.0
  - @beesolve/dmarc-parser@1.0.0
  - @beesolve/dmarc-reports@1.0.0
  - @beesolve/helpers@1.0.0
  - @beesolve/ip-info@1.0.0
  - @beesolve/sqs-handler@1.0.0

## 0.4.6

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.
- Updated dependencies [010a478]
- Updated dependencies [0937ad2]
  - @beesolve/dmarc-parser@0.1.5
  - @beesolve/dmarc-reports@0.1.8
  - @beesolve/helpers@0.2.2
  - @beesolve/ip-info@0.3.1
  - @beesolve/sqs-handler@0.2.12
  - @beesolve/cdk-constructs@0.9.0

## 0.4.5

### Patch Changes

- Updated dependencies [25b3bcf]
  - @beesolve/ip-info@0.3.0

## 0.4.4

### Patch Changes

- Updated dependencies [a185bd5]
  - @beesolve/cdk-constructs@0.8.0
  - @beesolve/dmarc-reports@0.1.7
  - @beesolve/sqs-handler@0.2.11

## 0.4.3

### Patch Changes

- Updated dependencies [b34d2a6]
  - @beesolve/cdk-constructs@0.7.0
  - @beesolve/dmarc-reports@0.1.6
  - @beesolve/sqs-handler@0.2.10

## 0.4.2

### Patch Changes

- Updated dependencies [09efb63]
  - @beesolve/cdk-constructs@0.6.0
  - @beesolve/dmarc-reports@0.1.5
  - @beesolve/sqs-handler@0.2.9

## 0.4.1

### Patch Changes

- Updated dependencies [b868372]
  - @beesolve/cdk-constructs@0.5.0
  - @beesolve/dmarc-reports@0.1.4
  - @beesolve/sqs-handler@0.2.8

## 0.4.0

### Minor Changes

- dfc3824: Move the IP enrichment cache to the new shared `@beesolve/ip-info` package.

  The `IpInfoCache` implementation (plus `lookupIpInfo`, `IpInfo`, `IpInfoCacheItem`,
  and `ipInfoCacheSchema`) is no longer defined or exported here — it now lives in
  `@beesolve/ip-info`, which this package depends on. Internally the consumer imports
  these from `@beesolve/ip-info`; behavior is unchanged.

  BREAKING for subpath consumers: the `@beesolve/dmarc-consumer/ip-info` export has been
  removed. Import `IpInfoCache` and friends from `@beesolve/ip-info` instead. All other
  exports (`./report`, `./domain`, `./processing-stats`, `./dns`, `./dns-record`, `./sdk`,
  `./cdk`) are unchanged.

### Patch Changes

- Updated dependencies [029b8eb]
- Updated dependencies [dfc3824]
  - @beesolve/cdk-constructs@0.4.0
  - @beesolve/ip-info@0.2.0
  - @beesolve/dmarc-reports@0.1.3
  - @beesolve/sqs-handler@0.2.7

## 0.3.2

### Patch Changes

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

- Updated dependencies [58111f6]
- Updated dependencies [b9e6f26]
  - @beesolve/dmarc-parser@0.1.3
  - @beesolve/cdk-constructs@0.3.2
  - @beesolve/dmarc-reports@0.1.2
  - @beesolve/helpers@0.2.1
  - @beesolve/sqs-handler@0.2.6

## 0.3.1

### Patch Changes

- 1187a26: Internal refactor after the DNS advisory feature; no public API or behaviour change.

  - `dmarc-consumer`: extracted shared internals — `beginRun` (guarded run-start) now used by both `AdminSdk` start methods and the DNS cron, a `withJobFailure` wrapper shared by the backfill and DNS-refresh workers, and a shared `errorMessage` helper. Removed dead re-exports from the consumer handler module.
  - `dmarc-dashboard`: extracted a shared `LastRunStatus` component, an `ipOrigin` helper, an `encodeReportKey`/`decodeReportKey` pair, and a `requireUser`/`requireDomainAccess` server access guard, deduplicating logic across routes.

- 2572ed0: Fix: `DmarcConsumer.grantTasks` now also sets `REVERSE_INDEX_NAME` on the grantee. The tasks module reads `REVERSE_INDEX_NAME` at load (it instantiates `Domains` for the DNS-refresh worker), so any Lambda enqueuing tasks — notably the dashboard SSR handler, which imports `AdminSdk` — would otherwise crash on cold start with a Valibot "Expected REVERSE_INDEX_NAME but received undefined" error.

## 0.3.0

### Minor Changes

- 4dd7cfe: Add DNS setup data and DNS-refresh tooling; generalize the job-run tracker and rename the SDK.

  **New**

  - DNS record parsing and schema (`./dns-record` export): `parseSpfRecord`, `parseDmarcRecord`, and the `DomainDns`/`SpfMechanism`/`DmarcRecordDns`/`DkimSelector` types.
  - Pure DNS resolver (`./dns` export): `resolveDomainDns` (SPF, `_dmarc`, and observed-DKIM-selector lookups via `node:dns/promises`) and `isDnsStale`.
  - An optional `dns` field and a self-updating `selectors` String Set on the domain record. Selectors are unioned from each ingested report's DKIM auth results, so the DNS worker reads them directly instead of scanning report history. Both fields are optional and backward compatible.
  - `Domains` accessors: `getByDomain`, `putDns`, `clearDns`, and `addSelectors`.
  - A `refreshDomainDns` SQS task, a daily EventBridge cron that enqueues refreshes for stale domains, and a first-time bootstrap enqueue when a new domain is ingested. All three enqueue through the same guarded run-start so a domain cannot be double-started.

  **Breaking (minor while 0.x)**

  - `BackfillSdk` is renamed to `AdminSdk` with no deprecated alias. `start` → `startIpBackfill`, `getStatuses` → `getIpBackfillStatuses`, plus new `startDnsRefresh` / `getDnsRefreshStatuses`.
  - The `DmarcConsumer` CDK method `grantBackfill` is renamed to `grantTasks`, and the internal SQS handler construct id changed from `Backfill` to `Tasks` (the worker now handles both IP-enrichment backfill and DNS refresh). The construct-id change replaces the tasks queues and worker Lambda on deploy.
  - `Domains.upsert` now returns `{ created: boolean }`.

## 0.2.2

### Patch Changes

- Updated dependencies [f02c1a4]
  - @beesolve/helpers@0.2.0
  - @beesolve/cdk-constructs@0.3.1
  - @beesolve/sqs-handler@0.2.5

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

## 0.1.2

### Patch Changes

- 211293f: Fix `grantReadWrite` to inject correct env var names (`DMARC_TABLE_NAME`, `DMARC_REVERSE_INDEX`) expected by the dashboard

## 0.1.1

### Patch Changes

- 132cb8b: Add `grantReadWrite` method to `DmarcConsumer` CDK construct for granting Lambda handlers read/write access to the consumer table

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
  - @beesolve/dmarc-reports@0.1.0

## 0.0.4

### Patch Changes

- Updated dependencies [c0d250e]
  - @beesolve/dmarc-reports@0.0.4

## 0.0.3

### Patch Changes

- Updated dependencies [67f4065]
  - @beesolve/dmarc-reports@0.0.3

## 0.0.2

### Patch Changes

- Updated dependencies [d54dca7]
  - @beesolve/cdk-constructs@0.3.0
  - @beesolve/dmarc-reports@0.0.2
