# @beesolve/cdk-constructs

## 3.2.0

### Minor Changes

- 0a97c90: `StagedBucketDeployment` accepts `invalidationPaths` to invalidate only some paths of the distribution when it finalizes. The default stays `["/*"]`. Use it when other behaviors serve content-addressed files that the full invalidation would evict on every deploy.

## 3.1.0

### Minor Changes

- 748963b: Add `StagedBucketDeployment`. It uploads files without deleting, lets a server that references them depend on the upload, and after the update checks the files against a synth-time manifest (size and MD5), deletes files that are in neither this nor the previous deployment, and invalidates the distribution.

  `StaticWebsite` now deploys each content change as a release under `releases/<releaseId>/` and switches the distribution's origin path to it after the upload, so a deploy never serves a partly uploaded site. Releases older than the previous one are deleted after the switch. Each deploy with changed content now updates the distribution. Files at the bucket root from earlier versions are deleted by the second deploy with changed content after the upgrade.

## 3.0.0

### Major Changes

- e381d58: `StaticWebsite` now serves a private S3 bucket through CloudFront Origin Access Control instead of the S3 website endpoint with an `aws:Referer` bucket policy (audit finding #11).

  Breaking changes:

  - Removed the `refererId` prop. Delete it from your `StaticWebsite` props.
  - The bucket is no longer a website endpoint and no longer has a public bucket policy. Block Public Access is fully on, SSL is enforced, and the CORS rule (`allowedOrigins: ["*"]`) is removed. CloudFront never forwarded `Origin` to S3, so the rule had no effect through the distribution.
  - Multi-page mode: `/about` no longer returns a 302 to `/about/`. A viewer-request function rewrites both `/about` and `/about/` to `/about/index.html` and serves 200. Relative links on `/about` now resolve against `/`.
  - Missing keys return 404 in every mode (the distribution is granted `s3:ListBucket`), including `customErrorPage: false`, where the raw S3 404 XML is passed through.
  - The `permissions-policy` header moved from a viewer-response function into the response headers policy (same value, `override: false`). It now also appears on the custom 404 page. The `SecurityHeaders` function is removed.
  - The `Redirect` and `BasicAuth` functions are replaced by one `ViewerRequest` function that runs the www redirect, then basic auth, then the rewrite. Previously setting both `domain` and `basicHttpAuthentication` synthesized two viewer-request associations on one behavior, which CloudFront does not allow.

  Migration: the change updates the bucket, distribution and functions in place (no bucket replacement is expected). The CloudFront Functions are replaced, and the distribution update takes a few minutes. Review `cdk diff` before deploying.

## 2.0.0

### Major Changes

- ae54dad: `StaticWebsite` now serves a private S3 bucket through CloudFront Origin Access Control instead of the S3 website endpoint with an `aws:Referer` bucket policy (audit finding #11).

  Breaking changes:

  - Removed the `refererId` prop. Delete it from your `StaticWebsite` props.
  - The bucket is no longer a website endpoint and no longer has a public bucket policy. Block Public Access is fully on, SSL is enforced, and the CORS rule (`allowedOrigins: ["*"]`) is removed. CloudFront never forwarded `Origin` to S3, so the rule had no effect through the distribution.
  - Multi-page mode: `/about` no longer returns a 302 to `/about/`. A viewer-request function rewrites both `/about` and `/about/` to `/about/index.html` and serves 200. Relative links on `/about` now resolve against `/`.
  - Missing keys return 404 in every mode (the distribution is granted `s3:ListBucket`), including `customErrorPage: false`, where the raw S3 404 XML is passed through.
  - The `permissions-policy` header moved from a viewer-response function into the response headers policy (same value, `override: false`). It now also appears on the custom 404 page. The `SecurityHeaders` function is removed.
  - The `Redirect` and `BasicAuth` functions are replaced by one `ViewerRequest` function that runs the www redirect, then basic auth, then the rewrite. Previously setting both `domain` and `basicHttpAuthentication` synthesized two viewer-request associations on one behavior, which CloudFront does not allow.

  Migration: the change updates the bucket, distribution and functions in place (no bucket replacement is expected). The CloudFront Functions are replaced, and the distribution update takes a few minutes. Review `cdk diff` before deploying.

## 1.2.0

### Minor Changes

- 994213c: Add `Nodejs26Function` (Node.js 26 runtime, esbuild target `node26`). Built output of `Nodejs24Function`, `Nodejs26Function`, `esmBuild` and `esmBuildSync` now contains a `package-lock.json` listing the bundled packages (names and versions only) so dependency scanners such as Amazon Inspector and Datadog can see bundled dependencies. Thanks to [serverless-esbuild](https://github.com/floydspace/serverless-esbuild#dependency-manifest) (`bundledManifest`, MIT) for the idea and file format. `esmBuild` and `esmBuildSync` accept an optional `target` (`node24` default, or `node26`).

## 1.1.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/helpers@1.0.1

## 1.1.0

### Minor Changes

- 85d735e: `@beesolve/cdk-constructs`: new `ownAutoDeleteObjectsLogGroup(stack, { retention? })`. It gives the Lambda behind `autoDeleteObjects: true` a log group owned and deleted by the stack, makes every auto-delete custom resource depend on it, and removes `logs:CreateLogGroup` from the provider role so late log delivery cannot recreate the group after the stack is deleted.

  `@beesolve/image-optimizer`: the README and getting-started guide point to `ownAutoDeleteObjectsLogGroup` for the log group the intermediate bucket's `autoDeleteObjects` provider leaves behind.

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/helpers@1.0.0

## 0.9.0

### Minor Changes

- 0937ad2: `StaticWebsite` now serves real 404 error pages for multi-page applications.

  The `mode` prop changed from a string union to a discriminated union:

  ```ts
  // Before
  mode: "singlePageApplication"
  mode: "multiPageApplication"

  // After
  mode: { type: "singlePageApplication" }
  mode: { type: "multiPageApplication" } // defaults to /404.html with a 404 status
  mode: { type: "multiPageApplication", notFoundPath: "/not-found.html" }
  mode: { type: "multiPageApplication", customErrorPage: false } // pass S3's native 404 through
  ```

  Previously `mode` was accepted but ignored, and every 404 was rewritten to
  `/index.html` with status `200`. That SPA behavior is now applied only for
  `singlePageApplication`. For `multiPageApplication` CloudFront returns a real
  `404` status (serving `/404.html` by default) so missing-page traffic can be
  filtered in analytics.

  This is a breaking change to the `mode` prop shape. As a `0.x` package this is
  released as a minor bump.

### Patch Changes

- Updated dependencies [010a478]
  - @beesolve/helpers@0.2.2

## 0.8.1

### Patch Changes

- 0e4eb80: Declare every CloudFront v2 Glue table column as `string`. CloudFront
  standard-logging-v2 writes Parquet where every field is stored as BINARY/string,
  so the previously declared numeric types (`sc_status` int; `sc_bytes`, `cs_bytes`,
  `sc_content_len`, `sc_range_start`, `sc_range_end` bigint; `time_taken`,
  `time_to_first_byte` double) were incompatible with the real data and caused
  `HIVE_BAD_DATA: Malformed Parquet file ... type BINARY ... is incompatible with
  type integer` at query time. All columns are now `string`; downstream consumers
  cast as needed.

## 0.8.0

### Minor Changes

- a185bd5: The v2 Parquet Glue table for CloudFront standard logging v2 no longer declares
  `distributionid` as a partition column. In 0.7.0 it was declared as a partition
  projected as a single-value `enum`, but the `storage.location.template` embedded
  a literal `DistributionId=<dist>` path segment instead of a `${distributionid}`
  placeholder. Athena requires the location template to contain a template for
  every partition column, so it rejected queries against the table with:
  `INVALID_TABLE_PROPERTY: The 'storage.location.template' table property must
  contain templates for all partition columns!`.

  Because each log bucket/prefix holds the access logs for exactly one
  distribution, the distribution id is now baked into the table
  `StorageDescriptor.Location` and `storage.location.template` as a literal
  `DistributionId=<dist>/` path segment rather than being a partition. That leaves
  only `year/month/day/hour` as the projected partition columns, which Athena
  accepts and which lets the analytics processor's year/month/day/hour-only
  queries resolve against the table.

## 0.7.0

### Minor Changes

- b34d2a6: Fix the CloudFront standard logging v2 Parquet Glue table so Athena queries return rows.

  The Glue table's `location` and partition projection no longer point at `s3://<bucket>/v2/`
  with `year/month/day/hour` partitions. CloudWatch Logs vended delivery automatically prepends
  `AWSLogs/aws-account-id=<account>/CloudFront/` to the configured suffix and, in
  Hive-compatible mode, writes `key=value` partition segments. The table now matches the real
  delivered layout:

  ```
  s3://<bucket>/AWSLogs/aws-account-id=<account>/CloudFront/<outputPrefix>/DistributionId=<dist>/year=YYYY/month=MM/day=DD/hour=HH/<file>.parquet
  ```

  A `distributionid` partition is added ahead of `year/month/day/hour` and projected as a
  single-value `enum`, so queries that filter only by `year/month/day/hour` (as the analytics
  processor does) resolve without needing a `DistributionId` predicate. Because the distribution
  id is only known once `enableV2Logging({ distributionArn })` is called, the
  distribution-id-dependent partitioning (the `distributionid` enum values and the
  `storage.location.template`) is finalized there rather than in the constructor.

  The delivery `s3SuffixPath` is unchanged: `v2/{DistributionId}/{yyyy}/{MM}/{dd}/{HH}` already
  resolves to the correct keys once CloudWatch Logs prepends the fixed prefix and Hive mode adds
  the `key=` segments. Only the Glue table was wrong.

## 0.6.0

### Minor Changes

- 09efb63: `CloudFrontAccessLoggingSettings.enableV2Logging` now accepts an optional `logBucketArn`
  string, and the log bucket no longer forces a physical name by default.

  In 0.5.0 the log bucket was given `PhysicalName.GENERATE_IF_NEEDED` so the v2 delivery
  destination could reference it from a cross-region `deliveryScope`. That broke brownfield
  upgrades: a log bucket deployed by an earlier version without an explicit `BucketName` has a
  CloudFormation auto-assigned name, and emitting any `BucketName` (generated or pinned via
  `logBucketName`) onto an existing unnamed bucket forces a replacement — which fails outright on
  a retained bucket (`CloudFormation cannot update a stack when a custom-named resource requires
  replacing`).

  The fix decouples the delivery destination from the construct's bucket object:

  - The log bucket now sets `BucketName` **only** when `logBucketName` is explicitly provided
    (a greenfield opt-in). When omitted, no `BucketName` is emitted, so an existing unnamed
    bucket is reused in place and never replaced. The `PhysicalName.GENERATE_IF_NEEDED` default
    from 0.5.0 is reverted.
  - `enableV2Logging` accepts `logBucketArn?: string`. When set, the `CfnDeliveryDestination`
    uses that literal ARN instead of `this.logBucket.bucketArn`, so no cross-stack reference to
    the bucket object is created (that reference is what previously forced a bucket name). Pass a
    deterministic ARN (e.g. `arn:aws:s3:::my-existing-bucket`) when the log bucket lives in a
    different stack/region than `deliveryScope`.

  Brownfield recipe: leave `logBucketName` unset and pass
  `enableV2Logging({ distributionArn, deliveryScope, logBucketArn: 'arn:aws:s3:::<bucket>' })`.

## 0.5.0

### Minor Changes

- b868372: `CloudFrontAccessLoggingSettings.enableV2Logging` now accepts an optional `deliveryScope`
  construct. CloudFront standard logging v2 requires the CloudWatch Logs vended-delivery
  resources (`CfnDeliverySource`, `CfnDeliveryDestination`, `CfnDelivery`) to be created in
  `us-east-1` — the CloudWatch API rejects `PutDeliverySource` for this log type in any other
  region. Previously these resources were always scoped to the construct, so a consumer
  deploying in a non-us-east-1 region (e.g. `eu-central-1`) hit a deploy failure:
  `PutDeliverySource action is not supported for this LogType in region eu-central-1`.

  Pass a us-east-1 stack as `deliveryScope` to create the delivery trio there while keeping the
  log bucket and everything else in the home region. The delivery destination references the
  (possibly cross-region) log bucket ARN as a plain string, so cross-region delivery works.

  This is backward compatible: `deliveryScope` defaults to `this`, so existing callers in
  us-east-1 are unaffected.

  Also adds an optional `logBucketName` prop to `CloudFrontAccessLoggingSettingsProps` that
  sets the access-log bucket's physical name explicitly. The log bucket now uses
  `PhysicalName.GENERATE_IF_NEEDED`, which materializes a CDK-generated name once the bucket
  is referenced cross-stack. For a brownfield consumer whose already-deployed log bucket has a
  CloudFormation auto-assigned name (no explicit `BucketName`), emitting a different generated
  name would force a replacement of the bucket — and a bucket name is immutable. Pass the
  existing physical bucket name via `logBucketName` to pin it so the upgrade is a no-op on the
  bucket (no replacement, no loss of retained v1 data). It is also usable to control the bucket
  name for cross-region v2 delivery. When omitted it defaults to
  `PhysicalName.GENERATE_IF_NEEDED`, preserving existing greenfield behavior.

## 0.4.0

### Minor Changes

- 029b8eb: Make `CloudFrontAccessLoggingSettings` CloudFront standard logging v2 (Parquet) only.

  The construct now delivers access logs exclusively in Apache Parquet with Hive-compatible
  partitioning and a selectable set of record fields, which makes Athena scans cheaper and
  faster than the legacy tab-delimited format. All legacy (v1) code is removed: there is no
  LazySimpleSerDe text table, no v1 sample query, and no `glueV1TableName`.

  Breaking changes (acceptable: 0.x, internal-only, no compatibility shim):

  - The `athena` prop is flat — providing it provisions the v2 Parquet pipeline. The nested
    `v2: { enabled; glueV2TableName?; outputPrefix? }` object and the `enabled` flag are
    gone. New shape:
    `{ account; glueDbName?; glueTableName? (default cf_logs_table); workGroupName?; outputPrefix? (default "v2"); recordFields?; createSampleQuery? }`.
  - The single Parquet Glue table defaults to `cf_logs_table` (was `cf_logs_v2_table`).
  - Glue column names are normalized (lowercase, hyphens→underscores, parentheses stripped,
    e.g. `sc_status`, `cs_user_agent`) so downstream Athena queries resolve — the previous
    hyphenated names were a bug.
  - The read-only getters are replaced by public readonly members: `logBucket`,
    `athenaResultsBucket`, `glueDatabaseName`, `glueTableName` (replaces `glueV2TableName`),
    `workgroupName`. `glueV1TableName` is removed.

  A single field array drives both the Glue table columns (normalized names) and the
  delivery `recordFields` (CloudFront field tokens). `recordFields` selects a subset of
  normalized field names (default: all); `enableV2Logging({ distributionArn })` is unchanged
  in shape but its delivery fields now follow the selection. A one-time, operator-run
  migration guide (`docs/how-to/migrate-v1-to-v2-logging.md`) covers retaining historic v1
  data for backfill.

## 0.3.3

### Patch Changes

- 28c8608: Stop `tagFunctionsWithRevision` from propagating the `revision` tag to child constructs.

  `Tags.of(fn).add("revision", ...)` propagated the tag to every taggable construct nested under each Lambda function (SQS queues, DLQs, SNS topics, CloudWatch alarms, IAM roles). Because `revision` changes on every commit, CloudFormation issued an in-place `UPDATE` on all of those resources on every deploy, making deploys slow and noisy even when nothing functional changed.

  The aspect now restricts the tag to `AWS::Lambda::Function` resources via `includeResourceTypes`, so only the functions carry the changing `revision` tag. No public API change.

## 0.3.2

### Patch Changes

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

- Updated dependencies [b9e6f26]
  - @beesolve/helpers@0.2.1

## 0.3.1

### Patch Changes

- Updated dependencies [f02c1a4]
  - @beesolve/helpers@0.2.0

## 0.3.0

### Minor Changes

- d54dca7: Add `CfnOutput` with the CloudFront distribution URL to `StaticWebsite` construct. The URL is output as `DistributionUrl` after deployment.

## 0.2.2

### Patch Changes

- f9b9ddb: fix cdk deprecation notice

## 0.2.1

### Patch Changes

- 0615a63: Move aws-cdk-lib and constructs from dependencies to peerDependencies to prevent duplicate package instances in consuming projects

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

## 0.1.30

### Patch Changes

- 9ac7256: Fix handler name parsing in `Nodejs24Function` to use `path.basename`/`path.extname` instead of fragile string splitting. Export `parseHandlerName` for standalone use.

  Add `refererId` validation in `StaticWebsite` — throws on empty strings or wildcards to prevent unintended S3 access.

  Emit a CDK warning in `SqsWithDlq.asLambdaInput` when the visibility timeout is silently capped at 12 hours.

  Add tests for all four constructs (33 tests). Add `bun test` script. Expand README with usage examples for all exports.

## 0.1.29

### Patch Changes

- 63dac16: fix credential injection in StaticWebsite basic auth CloudFront function
- Updated dependencies [5abe822]
  - @beesolve/helpers@0.1.5
