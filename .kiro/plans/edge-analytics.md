# Edge Analytics (`cf.beacon()` as an alternative to log parsing)

## Status: In Progress (Task 1 spike done, Tasks 2-9 not started)

## Handoff Notes (read first)

- **Decisions already made with the user:** standalone package; npm name `@beesolve/edge-analytics`, directory `packages/edge-analytics`, construct `EdgeAnalytics` (the user asked for a name other than "cf-beacon"; do not rename again). Integration with `@beesolve/cdk-constructs` is via `attachTo`/`functionAssociation()` with no change to cdk-constructs in this plan. The `beacon` tier is added to `@beesolve/analytics-processor` (Option A), so the dashboard can read beacon data with a tier switch.
- **Scope rules from the user:** no code changes were made during planning. This file is the only artifact (`.kiro/plans/edge-analytics.md`). `bun.lock` was already modified before planning started and is unrelated.
- **Repo rules that apply:** every package needs a motivation ADR; `0.x` packages need the stability banner in the README; changesets use real package names; Valibot `v.picklist` for string literal sets; no `Scan`; no narrating comments; no em dashes in prose; never push without approval; never bypass commit signing; no time estimates.
- **Next step:** Task 2 (scaffold with `bun run add-package edge-analytics`).
- **Spike state:** all spike AWS resources were deleted (distribution, Lambda `edge-spike`, role `edge-spike-role`, OAC, custom cache and origin request policies, CloudFront function `edge-spike-fn`, log group). Verified empty via CLI afterwards. Scratch files are in `/tmp/edge-spike` (may be gone); everything needed to redo the spike is in the appendix.

## Problem Statement

Today analytics for a CloudFront site come from standard logging v2, Athena, and the hourly `@beesolve/analytics-processor` Lambdas that write totals and breakdowns into DynamoDB. That pipeline has a 2+ hour lag, costs Athena scans, and cannot see country (the processor resolves it from top-N IPs through ipinfo.io, see analytics-processor ADR-003).

AWS CloudFront Functions now support `cf.fetch()` and `cf.beacon()`. A function can send a small HTTP request to an origin on the same distribution, and `cf.beacon()` does so in the background without delaying the viewer. Because viewer functions run before the cache lookup, cache hits are counted too. Country is available straight from the `CloudFront-Viewer-Country` header, so no IP lookup is needed.

This plan creates a standalone package, `@beesolve/edge-analytics`, that provides: (1) a CloudFront Function that emits a beacon per page view, (2) a collector Lambda behind OAC that validates the beacon and aggregates it into DynamoDB in near real time, and (3) a CDK construct that wires both into any distribution, with a clear integration path for `@beesolve/cdk-constructs` (`StaticWebsite`) and for the existing `@beesolve/analytics-dashboard`.

## Exploration Results

Sources: [blog post](https://aws.amazon.com/blogs/networking-and-content-delivery/introducing-network-calls-in-amazon-cloudfront-functions/), [Helper methods for network calls](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/helper-functions-network-calls.html), [Restrictions on CloudFront Functions](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-function-restrictions.html), [Quotas](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html#limits-functions-network-calls), [CloudFront request headers](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-cloudfront-headers.html), [Function event structure](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/functions-event-structure.html).

### `cf.beacon()` API (confirmed)

```js
import cf from "cloudfront";

function handler(event) {
  cf.beacon("/events", {
    originId: "analytics-service",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uri: event.request.uri }),
    logDeliveryErrors: true,
  });
  return event.request;
}
```

- Signature: `cf.beacon(path, options)`. Returns `undefined` immediately. Handler need not be `async`. Must be called inside the handler, not in global scope.
- Options: `originId` (required, must match the origin `Id` on the same distribution), `method` (upper case, default `GET`), `headers` (plain object of strings, NOT the `{ value }` event shape), `body` (string or `ArrayBuffer`/view; not allowed with GET/HEAD), `logDeliveryErrors` (default `false`). `includeBody` throws.
- Runs on **viewer request and viewer response** functions, JavaScript runtime 2.0 only.
- Best effort. Argument errors throw synchronously. Delivery failures after the function returned are visible only with `logDeliveryErrors: true` (written to the function's CloudWatch log group). A beacon is "delivered" on origin 2xx/3xx.
- The call goes through the origin config, so OAC (SigV4, incl. Lambda function URL), VPC origins, custom origin headers (shared secrets) and origin mTLS apply. The origin's response timeout does not.
- CloudFront builds the request from scratch. It copies only `X-Forwarded-For`, `Via`, `CDN-Loop` from the viewer. Everything else must be passed explicitly. `Accept-Encoding`, `Content-Length`, `TE`, `Transfer-Encoding` are disallowed.
- OAC + Lambda function URL + POST/PUT with a body: the function must add `x-amz-content-sha256` (SHA-256 hex of the body). GET (no body) needs nothing. **Consequence: a GET beacon with the payload in the query string avoids the hashing requirement.**
- Not supported in `TestFunction` / console Test tab (throws `TypeError`). Wrap the call in try/catch so the rest of the function stays testable.
- Not supported on: free flat-rate plan (Pro tier and above needed), Connection Functions, distributions using continuous deployment. WAF does not inspect beacons. No caching of network call responses.
- Pricing: $0.10 per million network calls on top of normal function invocation charges.

### Hard limits (not adjustable)

| Limit                                                      | Value           |
| ---------------------------------------------------------- | --------------- |
| Network calls per invocation (`fetch` + `beacon` combined) | **1**           |
| Timeout (whole call)                                       | 1 s             |
| Request body                                               | 10 KB           |
| Header name / value                                        | 256 B / 1,783 B |
| Total headers                                              | 10 KB           |
| Path + query string                                        | 8 KB            |
| Function size / memory                                     | 10 KB / 2 MB    |

The one-call-per-invocation limit matters: the viewer-request and viewer-response events are separate invocations, so a distribution can send one beacon from each, but a single function cannot send two. We use exactly one beacon per page view.

### What the function can read (event object)

- `event.viewer.ip` (viewer IP, or the proxy IP if one is in front).
- `event.request`: `method`, `uri`, `querystring`, `headers` (lowercase, `{ value }` shape), `cookies`.
- `event.context`: `distributionId`, `distributionDomainName`, `eventType`, `requestId`.
- **Viewer-response only**: `event.response` with `statusCode`, `headers` (e.g. `content-type`, `cache-control`), and `event.request` is also present.
- Country and other geo/device data are NOT separate fields. They are `cloudfront-viewer-*` headers in `event.request.headers`. The docs' own example event shows `cloudfront-viewer-country`. Available headers: `-country` (cache or origin request policy), `-city`, `-country-name`, `-country-region`, `-country-region-name`, `-latitude`, `-longitude`, `-metro-code`, `-postal-code`, `-time-zone`, `-asn` and `-address` (origin request policy only), `-isp` (origin request policy only), `cloudfront-is-mobile/desktop/tablet/smarttv/android/ios-viewer`, `-viewer-ja3/ja4-fingerprint`, `-viewer-tls`, `-viewer-header-count/order`.
- **Measured in the live spike (account `shared-dev`, throwaway distribution, since deleted):**
  - Header visibility. Headers added through an **origin request policy** are visible to the viewer-response function, on cache misses and cache hits, and do NOT fragment the cache. Headers added through a cache policy are visible in both viewer-request and viewer-response but enter the cache key. With neither policy, no `cloudfront-*` header is visible. The origin request policy case was only tested on viewer-response.
  - Always visible without any policy (viewer-response): `accept`, `host`, `referer`, `user-agent`. Cookies and other headers are not present unless forwarded.
  - With an origin request policy listing country, city, ASN, address, `is-mobile`, `is-desktop`: all six arrived (for example `cloudfront-viewer-country: SK`, `cloudfront-viewer-city`, `cloudfront-viewer-asn`, `cloudfront-viewer-address: ip:port`, `cloudfront-is-mobile-viewer: true|false`).
  - Viewer-response `event.response.headers` contained `cache-control`, `content-length`, `content-type`, `date`, `via`, `x-amzn-trace-id`, and **`age` only on cache hits**. This gives a cache hit signal. `x-cache` and `x-amz-cf-pop` are NOT visible to the function.
  - Event top-level keys: `version`, `context`, `viewer`, `request`, `response` (response absent in viewer-request).
  - `Object.keys(cf)` is `updateRequestOrigin, logCustomData, mtls, kvs, createRequestOriginGroup, distributionTenant, selectRequestOriginById` (plus `fetch` and `beacon`, which are not enumerable). There is no edge-location accessor. The blog's "edge location" signal is NOT available.
  - A GET beacon with an 1.9 KB query string reached a Lambda function URL through OAC and was delivered on both cache misses and cache hits. CloudFront added `x-amz-content-sha256` itself for the GET. The Lambda also received **`x-forwarded-for` with the real viewer IP**, `x-amz-cf-id`, `x-amzn-tls-version`, `x-amzn-tls-cipher-suite`. So the beacon does NOT need to carry the IP.
  - Distributions created via CLI are pay-as-you-go and network calls worked there.
  - Not measured: function compute utilization, behaviour of a distribution on a flat-rate plan.

### Capability comparison with the current log pipeline

| Signal                            | Logs v2 + Athena        | Beacon (viewer-response)         | Beacon (viewer-request) |
| --------------------------------- | ----------------------- | -------------------------------- | ----------------------- |
| Hits incl. cache hits             | yes                     | yes                              | yes                     |
| Status code                       | yes                     | yes                              | no                      |
| Content-type (real page views)    | yes (`sc_content_type`) | yes                              | no                      |
| Country                           | via ipinfo lookup       | native header                    | native header           |
| City/region/timezone/ASN          | no                      | native headers                   | native headers          |
| Device                            | UA classification       | native `cloudfront-is-*` headers | same                    |
| Path, referrer, UA, query (utm_*) | yes                     | yes                              | yes                     |
| Bytes, time-taken, cache result   | yes                     | no (maybe `content-length`)      | no                      |
| Latency to dashboard              | 2+ hours                | seconds                          | seconds                 |
| Cost                              | Athena scans + Lambdas  | $0.10/M + collector Lambda       | same                    |
| Delivery guarantee                | complete                | best effort, can drop            | best effort             |

Conclusion: beacons are good for page view counts, countries, devices, referrers, campaigns, and "real" (HTML 2xx) traffic. They are not a replacement for byte counts, cache-hit ratio, or a complete audit trail. Keep logs for those and for validation.

### Existing repo facts that shape the design

- `@beesolve/analytics-processor` (v1.1.0) owns the single-table DynamoDB schema: `totals#<grain>` items (`hits`, `success`, `errors`, ..., `uniqueVisitors`), `breakdown#<dimension>#<grain>#<periodKey>` items (`status`, `country`, `device`), tiers `all|real|watch` via `src/keys.ts`, and `applied#...` markers for exactly-once Athena writes. The `Totals` and `Breakdowns` model classes and `hourKey/dayKey/monthKey` helpers exist. `analytics-dashboard` reads this schema.
- Beacons have no exactly-once story (best effort, retried by nothing), so the applied-marker model does not apply. Writes are plain atomic `ADD`.
- `StaticWebsite` (`@beesolve/cdk-constructs`) exposes `distribution` but builds `functionAssociations` internally and has no prop for extra origins or associations. The default behavior of an existing `Distribution` cannot get a function association after construction without an L1 override.
- `Nodejs24Function` is the Lambda construct to use. `@beesolve/lambda-fetch-api` is the handler pattern. Repo rules: pre-1.0 README banner, motivation ADR, changeset using the real package name, Valibot at trust boundaries, no `Scan`, `toDynamoClient()` marshall options.

## Architecture / Approach

```
viewer -> CloudFront (viewer-response function)
            |  cf.beacon('/b?...', { originId: 'beacon-collector' })   (GET, payload in query string)
            v
        Lambda function URL (OAC, IAM auth)  <- collector Lambda
            |  validate (Valibot) -> drop bots/assets -> derive keys
            v
        DynamoDB (analytics table schema, atomic ADD)  -> analytics-dashboard
```

### Transport decision: GET with query string

- Avoids the `x-amz-content-sha256` requirement for OAC-signed Lambda function URL POSTs.
- Payload is small (path, status, country, device flags, referrer host, campaign params, truncated UA). Stays well under 1,783 B per header and the 8 KB path limit. Function logic stays far below the 10 KB function size cap.
- Field values truncated and `encodeURIComponent`-ed in the function. Collector Valibot schema is the contract.
- If the payload ever outgrows this, switch to POST + `crypto.createHash('sha256')` in the function. Recorded in the ADR as the fallback.

### Types and Schemas (`packages/edge-analytics/src/schema.ts`)

```ts
export const beaconDeviceTypes = ["mobile", "tablet", "desktop", "smarttv", "other"] as const;
export type BeaconDeviceType = (typeof beaconDeviceTypes)[number];

export const beaconSchema = v.object({
  v: v.literal(1),
  p: v.pipe(v.string(), v.maxLength(512)),
  s: v.optional(v.pipe(v.string(), v.regex(/^[1-5]\d\d$/))),
  c: v.optional(v.pipe(v.string(), v.length(2))),
  d: v.optional(v.picklist(beaconDeviceTypes)),
  r: v.optional(v.pipe(v.string(), v.maxLength(255))),
  ua: v.optional(v.pipe(v.string(), v.maxLength(255))),
  ct: v.optional(v.pipe(v.string(), v.maxLength(64))),
  h: v.optional(v.picklist(["hit", "miss"])),
  q: v.optional(v.pipe(v.string(), v.maxLength(512))),
});
export type Beacon = v.InferOutput<typeof beaconSchema>;
```

Field names are short because they are sent on every page view. The field set below reflects the spike results (no IP field, `h` hit/miss flag from the `age` response header). Task 2's ADR-002 is the record of the final set.

### Public API surface

- `@beesolve/edge-analytics` (root, no AWS SDK, safe to import anywhere): `beaconSchema`, `Beacon`, `parseBeacon`, `renderFunctionCode(props): string` (returns the CloudFront Function source with `originId`, `path`, field options baked in), `classifyBeacon` (bot/asset filter + device mapping).
- `@beesolve/edge-analytics/cdk`: `EdgeAnalytics` construct.
- `@beesolve/edge-analytics/collector` is NOT public. The handler is bundled by the construct only (same pattern as analytics-processor handlers).

### CDK construct (`EdgeAnalytics`)

```ts
interface EdgeAnalyticsProps {
  readonly eventType?: "viewer-response";
  readonly table?: ITableV2;
  readonly ignorePathPrefixes?: Array<string>;
  readonly ignoreExtensions?: Array<string>;
  readonly visitorSaltParameter?: IStringParameter;
  readonly removalPolicy?: RemovalPolicy;
}
```

Members: `function: cloudfront.Function`, `originId: string`, `origin: IOrigin` (Lambda function URL with OAC), `table`, and two integration methods:

- `functionAssociation(): FunctionAssociation` for use in any behavior's `functionAssociations` (the clean path when the consumer builds the distribution).
- `attachTo({ distribution, behaviors })`: adds the origin to the distribution and sets the function association on the listed behaviors via the L1 `CfnDistribution` (required for the default behavior). The collector origin gets NO cache behavior.

### Integration with `@beesolve/cdk-constructs`

Two levels, in order of preference:

1. **No change needed in cdk-constructs.** `new EdgeAnalytics(...)` then `beacon.attachTo({ distribution: website.distribution, behaviors: ["default"] })`. Works with the existing `StaticWebsite.distribution`.
2. **Optional follow-up (separate PR, not in this plan):** add `functionAssociations` and `additionalOrigins` props to `StaticWebsite` so no L1 override is needed. The `EdgeAnalytics.functionAssociation()` and `.origin` members are shaped so this is a drop-in.

`@beesolve/cdk-constructs` is a runtime dependency of the new package (for `Nodejs24Function`). It is NOT the other way around, so there is no cycle.

### Data model

Reuse the analytics-processor key shapes so `analytics-dashboard` can read beacon data with a new tier, without schema forks:

- Same `pk/sk`, `totals#<grain>` and `breakdown#<dimension>#<grain>#<periodKey>` layout under tier segment `#beacon` (i.e. `totals#beacon#hour`, `breakdown#beacon#country#hour#2026-02-14-09`).
- Per beacon, one `TransactWriteCommand` (<= 100 items): totals `ADD` for hour, day and month (3 items) and `status`, `country`, `device` breakdowns for each grain (up to 9 items). Writing all grains directly removes the need for rollup Lambdas for this tier. No applied markers.
- `hits` always `+1`. `cacheHits`/`cacheMisses` `+1` from the beacon `h` flag. `success`/`errors*` from `s`. `uniqueVisitors` from the visitor-hash conditional put (see below).
- Hourly items carry `ttl` (same `hourlyTtlDays` default as the processor). Day/month do not.
- `path` breakdown: out of scope for v1 (needs top-N semantics, the processor's own caveat).

**Unique visitors without cookies:** collector computes `hash = HMAC-SHA256(dailySecret, ip + ua)` where `ip` is the first `x-forwarded-for` value the collector receives (CloudFront copies it onto the beacon, so the beacon payload carries no IP) and `ua` is the beacon `ua` field`` and `dailySecret = HMAC(masterSecret, yyyy-MM-dd)`. It does a conditional put of `visitor#<day>#<hash>` (`attribute_not_exists(pk) AND attribute_not_exists(sk)`, `ttl` 48 h). Only when the put succeeds does the same transaction add `uniqueVisitors: 1`. Raw IP is never stored. The master secret lives in SSM Parameter Store (SecureString), read once per cold start.

### Cross-package dependencies

- `@beesolve/cdk-constructs` (`workspace:^`): `Nodejs24Function`.
- `@beesolve/analytics-processor` (`workspace:^`): `Totals`, `Breakdowns`, key helpers, `Tier` type. **Decision (made): add `"beacon"` to the processor's `tiers` in `src/keys.ts`** (small additive change with its own test and changeset). Task 5 verifies the model classes are exported and usable with the new tier.
- **Own DynamoDB writes, no Kinesis/Firehose.** Per-page-view Lambda invocation is fine for the target traffic. Batching sinks are future work.
- **Fail open everywhere.** The function wraps the beacon in try/catch and always returns the request/response untouched. The collector always returns 204 after validating, never makes the viewer wait (beacon is fire-and-forget).
- **Privacy by default.** No raw IP stored, no cookies, daily-rotating salt, referrer reduced to host, query reduced to an allowlist of `utm_*` keys.
- **Best-effort semantics are documented, not hidden.** README and DOCS state that counts can undercount and are validated against logs.
- **Coexists with the log pipeline.** The `beacon` tier is separate from `all/real/watch`, so both can run side by side for validation.

## Execution Instructions

This plan is executed by a main session that spawns one subagent per task.
After each task, the user reviews changes and signals "continue" to proceed.

**Check gates** (run after every task):

1. `bun run check` (oxfmt + oxlint)
2. `bun run type-check` (tsc per workspace package)
3. `bun test` (tests across all packages)

**Rules for subagents:**

- Each task must be self-contained
- No commits - leave changes uncommitted for review
- Start the whole effort with `git pull --rebase origin main`
- Follow the project's code style (see `.kiro/steering/`), no narrating comments
- If check gates fail on unrelated existing issues, note them but don't fix
- Use `workspace:^` for intra-monorepo dependencies
- Use `catalog:` for shared external dependencies
- Run `bun install` after adding dependencies
- Run `bun run recalculate-dependencies` after changing intra-monorepo deps

**Operational notes:**

- Scaffold with `bun run add-package edge-analytics` (see `docs/adding-a-package.md`)
- Build tool is bunup. `bun run build` builds all packages
- Barrel exports (`index.ts`) are used for package public APIs
- ADRs live in `packages/edge-analytics/docs/` (motivation ADR is mandatory, `adr-001-motivation.md`)
- Package directory is `edge-analytics`, npm name `@beesolve/edge-analytics`. Add this mapping to the changesets note in `.kiro/steering/` only if the user asks
- New package starts at `0.x`: README needs the pre-1.0 stability banner (see versioning rule). Breaking changes are `minor` bumps
- Any task that deploys to AWS requires explicit user confirmation of account and region first, and must tear down what it created. Research account used so far: AWS profile `shared-dev` (account 252955337360, default region eu-central-1). The CLI session needs `export AWS_PROFILE=shared-dev`

## Tasks

### Task 1: Live spike on a throwaway distribution (DONE)

Completed during planning. Results are in "Measured in the live spike" above. All spike resources (distribution, Lambda, role, OAC, policies, CloudFront function, log group) were deleted. Task 2's `adr-002-edge-signals.md` records the results.

Still unmeasured, to check once during Task 6 or 7 on a real deploy: function compute utilization with the beacon, viewer-request visibility of origin-request-policy headers, flat-rate plan behaviour.

---

### Task 2: Scaffold package + ADRs

- [ ] `bun run add-package edge-analytics` and `bun install`, `bun run recalculate-dependencies`.
- [ ] `docs/adr-001-motivation.md`: why this package exists (near-real-time, native geo, counts cache hits, no Athena), why standalone (CloudFront function + collector + CDK wiring is a deployable unit independent of the log pipeline and of `cdk-constructs`), boundaries (page-view counting, not bytes/cache ratio, not an audit log, best effort).
- [ ] `docs/adr-002-edge-signals.md`: results of Task 1 and the final beacon field set.
- [ ] `docs/adr-003-transport-and-privacy.md`: GET + query string vs POST + sha256, one-beacon-per-invocation, viewer-response default, hashing/salt design, fail-open rule.
- [ ] `README.md` with H1, one-line description, the `0.x` stability banner, install, minimal usage. `DOCS.md` index per `skill::sync-package-docs` conventions.
- [ ] Changeset (minor, name `@beesolve/edge-analytics`).

**Files:** `packages/edge-analytics/{package.json,tsconfig.json,index.ts,README.md,DOCS.md,docs/adr-00[1-3]-*.md}`, `.changeset/*.md`

**Acceptance criteria:** `bun run check`, `bun run type-check` pass. Package builds with `bun run build`.

---

### Task 3: Beacon schema and parsing

- [ ] `src/schema.ts` with `beaconSchema`, `beaconDeviceTypes` (`v.picklist` with `as const`), `Beacon`.
- [ ] `src/parse.ts`: `parseBeacon(searchParams: URLSearchParams): Beacon` (Valibot parse, throw plain `Error` with flattened issues).
- [ ] `src/classify.ts`: `shouldCount(beacon, options)` (ignored extensions default list: js css png jpg jpeg gif svg webp avif ico woff woff2 ttf map json xml txt), ignored prefixes, bot UA regex, status filter (count only 2xx/3xx/4xx/5xx page-like content types when `ct` present).
- [ ] Tests `tests/schema.test.ts`, `tests/parse.test.ts`, `tests/classify.test.ts`: valid, missing optional fields, over-long fields rejected, bad country code, bot UA, asset extension, non-HTML content type.

**Files:** `packages/edge-analytics/src/{schema,parse,classify}.ts`, `tests/*.test.ts`

**Acceptance criteria:** `bun test packages/edge-analytics` green.

---

### Task 4: CloudFront Function source generator

- [ ] `src/functionCode.ts`: `renderFunctionCode({ originId, path, eventType, queryAllowlist })` returns the JS source string for runtime 2.0. Structure: `import cf from "cloudfront"`, `handler` that builds the query string from `event.request` (and `event.response` for viewer-response), reads `cloudfront-viewer-country` and `cloudfront-is-*-viewer` headers, derives the cache hit flag from the presence of the response `age` header, `encodeURIComponent`s and truncates fields to schema limits, calls `cf.beacon` inside try/catch, and returns `event.request` or `event.response` unchanged.
- [ ] Output size must stay well under 10 KB. Test asserts `< 4 KB`.
- [ ] No viewer-visible side effects: never sets headers, never throws.
- [ ] Tests (`tests/functionCode.test.ts`): evaluate the generated source in a `node:vm` sandbox with a stub `cloudfront` module (as `bun test` can execute it) and assert the beacon path/query for viewer-request and viewer-response events, truncation, missing headers, `cf.beacon` throwing is swallowed, returned object identity is unchanged. Also assert the generated query parses with `parseBeacon` (round-trip contract between edge and collector).

**Files:** `packages/edge-analytics/src/functionCode.ts`, `tests/functionCode.test.ts`

**Acceptance criteria:** round-trip test passes for both event types.

---

### Task 5: Collector data model and handler

- [ ] Decision already made: add `"beacon"` to `tiers` in `packages/analytics-processor/src/keys.ts` (additive, with its own test and changeset; bump is `minor` for `@beesolve/analytics-processor` per the versioning rule only if it is `0.x`, otherwise a non-breaking addition is `minor` too). Do this first and confirm the existing `all`/`real`/`watch` keys stay byte-identical (existing tests must stay green). Check `Totals`/`Breakdowns` already accept a `tier` argument and are exported from the barrel; if write helpers needed here are not exported, export them rather than copying.
- [ ] `src/visitor.ts`: `visitorHash({ ip, userAgent, day, masterSecret })` (HMAC-SHA256 daily key), pure and tested (same input same hash, different day different hash, raw IP never in output).
- [ ] `src/record.ts`: `BeaconRecorder` class `{ dynamo, tableName, hourlyTtlDays }` with `record(beacon, { now, visitorHash }): Promise<void>` building one `TransactWriteCommand` (hour/day/month totals `ADD`, status/country/device breakdowns, conditional visitor put with `attribute_not_exists(pk) AND attribute_not_exists(sk)`). If the visitor put condition fails, retry the transaction without the visitor item and without `uniqueVisitors`. Use `toDynamoClient()`.
- [ ] `collector.ts` handler (Fetch API pattern via `@beesolve/lambda-fetch-api`): parse query, `shouldCount`, resolve master secret once from SSM, record, return `204`. Invalid input returns `400` after logging `v.flatten` output. Handler never returns 5xx for expected rejects.
- [ ] Tests (`tests/record.test.ts`, `tests/collector.test.ts`): use a recording fake `dynamo.send` (no mocking of internals beyond the client) and assert the exact keys and `UpdateExpression`s for a sample beacon (hour/day/month, three dimensions), TTL only on hourly, visitor condition expression covers both `pk` and `sk`, retry without visitor on conditional failure, ignored beacons write nothing.

**Files:** `packages/edge-analytics/src/{visitor,record}.ts`, `packages/edge-analytics/collector.ts`, tests, and `packages/analytics-processor/src/keys.ts` + test + changeset.

**Acceptance criteria:** all new tests green. Existing analytics-processor tests unchanged and green.

---

### Task 6: CDK construct `EdgeAnalytics`

- [ ] `cdk.ts` exporting `EdgeAnalytics` (+ props). Creates: the collector `Nodejs24Function` (env: table name, salt parameter name, TTL days, ignore lists), a Lambda function URL with `authType: AWS_IAM`, an origin request policy forwarding `CloudFront-Viewer-Country`, `CloudFront-Is-Mobile-Viewer`, `CloudFront-Is-Tablet-Viewer`, `CloudFront-Is-Desktop-Viewer`, `CloudFront-Is-SmartTV-Viewer` (applied by `attachTo`; if a behavior already has an origin request policy, `attachTo` throws with a clear message instead of silently replacing it, and the policy header list is exported for manual merging), an `FunctionUrlOrigin.withOriginAccessControl` origin with a stable `originId`, the `cloudfront.Function` (runtime `JS_2_0`, code from `renderFunctionCode`), a DynamoDB `TableV2` identical in shape to the analytics-processor table (composite `pk`/`sk`, on-demand, TTL attribute `ttl`, reverse GSI `reverse`) unless `props.table` is passed, an SSM SecureString-backed master secret (or accepted via prop).
- [ ] Least-privilege grants: collector gets `dynamodb:UpdateItem|PutItem|TransactWriteItems` on the table only, read on the secret parameter only.
- [ ] `functionAssociation()` and `attachTo({ distribution, behaviors })` as specified. `attachTo` adds the origin via the L1 `CfnDistribution` and sets `FunctionAssociations` for the `default` behavior and any listed path patterns. It must not create a cache behavior for the collector origin and must be idempotent.
- [ ] Export from `package.json` `./cdk`.
- [ ] Tests (`tests/cdk.test.ts`, CDK `Template` assertions): function URL has IAM auth, OAC exists, function is JS 2.0 and associated to the chosen event type, origin present on the distribution, no behavior routes to the collector origin, table has the reverse index and TTL, IAM policy has no wildcard resource beyond the table/index ARNs.

**Files:** `packages/edge-analytics/cdk.ts`, `packages/edge-analytics/package.json` (exports), `tests/cdk.test.ts`

**Acceptance criteria:** CDK tests green. Synth of the sample in Task 7 succeeds.

---

### Task 7: Sample stack with `StaticWebsite`

- [ ] `packages/samples/edgeAnalytics/stack.ts` (pattern: `packages/samples/analytics/stack.ts`): `StaticWebsite` + `EdgeAnalytics` + `attachTo({ distribution: website.distribution, behaviors: ["default"] })`.
- [ ] Register in `packages/samples/app.ts` following the existing samples. Respect the first-deployment note for `FRONTEND_URI` only if the sample needs it.
- [ ] README section in the package showing the same snippet.

**Files:** `packages/samples/edgeAnalytics/stack.ts`, `packages/samples/app.ts`, `packages/samples/package.json` if needed

**Acceptance criteria:** `bun run type-check` and CDK synth for the sample pass. No deploy without explicit user approval.

---

### Task 8: Dashboard compatibility (read path)

- [ ] Verify `analytics-dashboard` can render the `beacon` tier: if the dashboard selects the tier from the existing `Tier` union, wire the new tier into its tier switcher. If dashboard changes are larger than a tier option, stop and split into a separate plan.
- [ ] No Scan, bounded queries only (existing rules). Use graffiti components for any UI change.
- [ ] Add a how-to guide `packages/analytics-dashboard/docs/how-to/` entry only if the user-facing behaviour changes.

**Files:** `packages/analytics-dashboard/src/**` (minimal), tests next to the touched code, changeset for `@beesolve/analytics-dashboard`.

**Acceptance criteria:** dashboard tests green. Tier switch renders totals and the three breakdowns from fixtures.

---

### Task 9: Agent docs and end-to-end verification

- [ ] `DOCS.md` + `docs/how-to/` guides: `add-edge-analytics-to-a-distribution.md`, `validate-against-cloudfront-logs.md` (side by side comparison procedure and expected undercount), `privacy-and-limits.md` (best effort, one call per invocation, 10 KB/1 s limits, not for bytes/cache ratio, free plan unsupported, continuous deployment unsupported).
- [ ] Run `skill::sync-package-docs` to confirm docs match the code.
- [ ] Full `bun run check`, `bun run type-check`, `bun test`, `bun run build`.
- [ ] Final changeset review: new package `minor`, analytics-processor `minor` (new tier, if done), analytics-dashboard `minor` (if done).

**Files:** `packages/edge-analytics/DOCS.md`, `packages/edge-analytics/docs/how-to/*.md`

**Acceptance criteria:** all gates green, docs reference only exports that exist.

---

## Future Work (out of scope)

- `StaticWebsite` props for `functionAssociations` and `additionalOrigins`, removing the L1 override.
- Firehose/SQS batching sink for very high traffic, to cut per-page-view Lambda invocations.
- `path` and `referrer` breakdowns with top-N semantics (the processor's `watch` tier concept).
- Campaign tracking (`utm_*`) breakdowns, and a per-track-ID counter as in the blog's marketing example.
- Using `cf.fetch()` for edge features (bot verdicts, token checks), unrelated to analytics.
- Automated side-by-side comparison job between the `beacon` and `real` tiers.

## Appendix A: Spike reproduction

Use only if a finding needs re-checking (for example viewer-request with an origin request policy, compute utilization, flat-rate plan). Ask the user before deploying. All commands used `AWS_PROFILE=shared-dev`, region `eu-central-1` (CloudFront itself is global).

**Resources created (all tagged or named `edge-spike*`):** IAM role `edge-spike-role` (+ `AWSLambdaBasicExecutionRole`), Lambda `edge-spike` (nodejs22.x, arm64) with an `AWS_IAM` function URL, CloudFront OAC (`SigningProtocol sigv4`, `SigningBehavior always`, `OriginAccessControlOriginType lambda`), CloudFront function `edge-spike-fn` (runtime `cloudfront-js-2.0`, published), custom cache policy (whitelist header `CloudFront-Viewer-Country`), custom origin request policy (whitelist `CloudFront-Viewer-Country`, `-ASN`, `-City`, `-Is-Mobile-Viewer`, `-Is-Desktop-Viewer`, `-Viewer-Address`), one distribution with a single custom origin `app` (the Lambda URL host, OAC attached, `https-only`) and four behaviors: default (managed CachingOptimized `658327ea-f89d-4fab-a63d-7e88639e58f6`, viewer-response), `/a/*` (CachingOptimized + origin request policy, viewer-response), `/b/*` (country cache policy, viewer-response), `/c/*` (country cache policy, viewer-request).

**Lambda permissions after the distribution exists** (both needed): `lambda add-permission --action lambda:InvokeFunctionUrl --principal cloudfront.amazonaws.com --source-arn <distribution arn> --function-url-auth-type AWS_IAM` and `--action lambda:InvokeFunction` with the same principal and source ARN.

**Lambda handler:** returns `204` for `/__b` after logging `BEACON {query, headers}`; any other path logs `ORIGIN` and returns an HTML page with `cache-control: public, max-age=300`.

**CloudFront function (used on all behaviors):**

```js
import cf from "cloudfront";

function handler(event) {
  var dump = {
    cfKeys: Object.keys(cf),
    context: event.context,
    viewer: event.viewer,
    reqHeaders: event.request.headers,
    uri: event.request.uri,
    resHeaders: event.response ? event.response.headers : null,
    status: event.response ? event.response.statusCode : null,
    keys: Object.keys(event),
  };
  try {
    cf.beacon("/__b?e=" + encodeURIComponent(JSON.stringify(dump)).slice(0, 7000), {
      originId: "app",
      logDeliveryErrors: true,
    });
  } catch (e) {
    console.log("beacon failed " + e.name + " " + e.message);
  }
  return event.response || event.request;
}
```

**Reading results:** curl each path (with a mobile `User-Agent` and a `Referer` to exercise those fields), wait about 20 seconds, then `aws logs filter-log-events --log-group-name /aws/lambda/edge-spike --filter-pattern BEACON`, URL-decode and JSON-parse the `e` query parameter.

**Gotchas hit during the spike:**

- A distribution takes several minutes to deploy and to disable before deletion. Deleting order: disable distribution, wait for deployed, delete distribution, then delete cache policy, origin request policy, OAC, function, Lambda, log group, role.
- `aws cloudfront create-distribution` rejects an origin access control ID that is wrong with `InvalidOriginAccessControl`. Capture each created resource ID by name, not by output order.
- In zsh, do not loop over `"name id"` strings with `set --` and unquoted `aws cloudfront get-$1`. Delete each policy with explicit commands.
- CloudFront function logs are written to a log group in `us-east-1`. The spike avoided relying on them by beaconing the whole event dump to the Lambda.
- Console/`TestFunction` cannot exercise `cf.beacon()` (throws `TypeError`), so end-to-end checks need a real distribution.

## Appendix B: Docs referenced

- Network calls helper methods: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/helper-functions-network-calls.html
- Restrictions: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-function-restrictions.html
- Quotas: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html#limits-functions-network-calls
- CloudFront headers: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-cloudfront-headers.html
- Event structure: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/functions-event-structure.html
- Announcement: https://aws.amazon.com/blogs/networking-and-content-delivery/introducing-network-calls-in-amazon-cloudfront-functions/
- Repo references: `packages/analytics-processor/{cdk.ts,src/keys.ts,src/totals.ts,src/breakdowns.ts,docs/adr-003-country-via-ipinfo.md}`, `packages/cdk-constructs/src/staticWebsite.ts` (exposes `distribution`), `packages/samples/analytics/stack.ts`, `docs/adding-a-package.md`.
