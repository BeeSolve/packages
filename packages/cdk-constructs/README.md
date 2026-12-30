# @beesolve/cdk-constructs

Various CDK constructs built at BeeSolve.

## Installation

```bash
npm i @beesolve/cdk-constructs
```

---

## Nodejs24Function / Nodejs26Function

Deploys a Node.js 24 (`Nodejs24Function`) or Node.js 26 (`Nodejs26Function`) Lambda with opinionated defaults: ARM64, esbuild ESM bundling, JSON logging, and a managed log group with 2-week retention.

```typescript
// Build from TypeScript source
new Nodejs26Function(this, "Api", {
  entry: "src/handlers/api.ts",
});

// Pre-built ZIP or directory — handler is required
new Nodejs26Function(this, "Api", {
  entry: "dist/api.zip",
  handler: "api.handler",
});
```

When the code is built, a minimal `package-lock.json` (package names and versions only) listing the bundled dependencies is written to the root of the artifact. Scanners such as Amazon Inspector Lambda standard scanning and Datadog Cloud Security read it, because bundled dependencies are otherwise invisible in the artifact. It is for inventory only, do not use it for `npm ci` or `npm audit`. The same file is written by `esmBuild` / `esmBuildSync`. The idea comes from the [`bundledManifest` option of serverless-esbuild](https://github.com/floydspace/serverless-esbuild#dependency-manifest).

> [!TIP]
> When deploying functions that access DynamoDB, consider placing them in a VPC with a DynamoDB VPC Gateway Endpoint. Gateway endpoints are free and keep traffic off the public internet.

### tagFunctionsWithRevision

Tags every `Function` in the stack with the current git commit hash. Useful alongside external source maps for tracing Lambda errors back to the exact revision.

```typescript
tagFunctionsWithRevision(stack, {});
```

---

## SqsWithDlq

SQS queue + dead-letter queue pair. Defaults: SQS-managed encryption, SSL enforced, 14-day retention, 5 max receive count.

```typescript
const { queue, dlq } = new SqsWithDlq(this, "Jobs");

// FIFO
const fifo = new SqsWithDlq(this, "OrderedJobs", {
  queue: { fifo: true, contentBasedDeduplication: true },
});

// Customer-managed KMS encryption
import { Key } from "aws-cdk-lib/aws-kms";
const key = new Key(this, "QueueKey");
const encrypted = new SqsWithDlq(this, "EncryptedJobs", {
  encryptionKey: key,
});
```

### asLambdaInput

Wires the queue as an SQS event source on a Lambda function. Sets the visibility timeout to 6× the Lambda timeout (capped at 12 hours). Emits a CDK warning if the cap is applied.

```typescript
SqsWithDlq.asLambdaInput({
  lambda: myFunction,
  batching: { batchSize: 10, maxBatchingWindow: Duration.seconds(30) },
});

// Pause consumption during maintenance
SqsWithDlq.asLambdaInput({ lambda: myFunction, disabled: true });
```

---

## StaticWebsite

CloudFront + private S3 bucket (Origin Access Control) with security headers (CSP, HSTS, X-Frame-Options, Permissions-Policy), optional custom domain with SSL, optional basic auth, and SPA/MPA mode.

The bucket is fully private and readable only by the distribution. A single viewer-request CloudFront Function handles the www redirect, basic auth and directory-index rewrite.

Each deploy with changed content uploads a new release to `releases/<releaseId>/` and only then switches the distribution's origin path to it, so every edge serves one complete release. After the switch the distribution is invalidated and releases older than the previous one are deleted ([ADR-004](./docs/adr-004-staged-bucket-deployments.md)). A content change therefore always updates the distribution.

```typescript
new StaticWebsite(this, "Website", {
  mode: "singlePageApplication",
  source: Source.asset("dist"),
  contentSecurityPolicy: {
    connectSrc: ["https://api.example.com"],
    scriptSrc: ["'self'", "https://cdn.example.com"],
  },
  domain: {
    name: "example.com",
    certificate: "arn:aws:acm:us-east-1:...",
    redirect: "enforceNonWww",
  },
  basicHttpAuthentication: {
    username: "admin",
    password: "secret",
  },
});
```

---

## StagedBucketDeployment

Uploads local directories to a bucket in two phases, for assets that are referenced by something else that is updated in the same deploy (for example HTML rendered by a Lambda).

1. `upload` adds and overwrites files and never deletes. Make the resource that serves the new version depend on it.
2. `finalize` runs after the resources passed to `finalizeAfter`. It checks every file of the synth-time manifest (size, and the MD5 when the ETag is one), deletes files that are in neither this nor the previous deployment's manifest, then invalidates the distribution: `/*` by default, or only `invalidationPaths` when the other behaviors serve files that never go stale.

The deployment owns everything under its prefixes (the whole bucket by default). The bucket holds at most two versions of a file set, and a page loaded before a deploy keeps loading its files until the next deploy.

```typescript
const assets = new StagedBucketDeployment(this, "Assets", {
  destinationBucket: bucket,
  sources: [{ directory: "build/client" }],
  distribution,
});
server.node.addDependency(assets.upload);
assets.finalizeAfter(server, distribution);
```

---

## CloudFrontAccessLoggingSettings

Creates an S3 log bucket for CloudFront access logs, with optional AWS Glue + Athena for SQL queries.

```typescript
const logging = new CloudFrontAccessLoggingSettings(this, "Logging", {
  logFilePrefix: "cf-logs/",
  athena: {
    account: this.account,
    glueDbName: "cf_logs_db",
    columns: ["date", "c-ip", "sc-status", "cs-uri-stem"],
  },
});

new StaticWebsite(this, "Website", {
  // ...
  logging: logging.cloudFrontLoggingSettings,
});
```

---

## ownAutoDeleteObjectsLogGroup

`autoDeleteObjects: true` on a bucket adds a stack-wide Lambda provider. Lambda creates that provider's log group itself, it never expires, and it is left behind when the stack is deleted. `ownAutoDeleteObjectsLogGroup` makes the stack own it:

- a log group `/aws/lambda/<provider function>` with a retention (default one week), deleted with the stack
- every auto-delete custom resource in the stack depends on it, so it is deleted after the provider's last run
- the provider role keeps `logs:CreateLogStream` and `logs:PutLogEvents` but loses `logs:CreateLogGroup`, so log lines Lambda delivers after the deletion cannot recreate the group

```typescript
ownAutoDeleteObjectsLogGroup(stack);
ownAutoDeleteObjectsLogGroup(stack, { retention: RetentionDays.ONE_MONTH });
```

Call it once per stack, anywhere in the stack code. It works through an Aspect, so buckets created after the call are covered. Stacks without `autoDeleteObjects` buckets are not changed. The provider's S3 access comes from bucket policies and is not affected.

---

## esmBuild / esmBuildSync

Low-level esbuild wrapper producing ESM output targeting Node.js 24, with CommonJS polyfills, minification, tree-shaking, and external source maps.

```typescript
// Async
await esmBuild({ entryPoints: ["src/index.ts"], outDir: "dist" });

// Sync (for use during CDK synth)
esmBuildSync({ entryPoints: ["src/index.ts"], outDir: "dist" });
```
