# How to: Get Started with @beesolve/cdk-constructs

> Full working example: https://github.com/BeeSolve/packages/tree/main/packages/samples/authSpaWithApi

## Prerequisites

- An AWS CDK v2 app (`aws-cdk-lib` + `constructs`)
- Node.js 24+ (`Nodejs24Function`) or 26+ (`Nodejs26Function`) for the Lambda runtime
- Git available in the working directory if you use `tagFunctionsWithRevision`

## Available Constructs

| Export                            | Purpose                                                             |
| --------------------------------- | ------------------------------------------------------------------- |
| `Nodejs24Function`                | Node.js 24 Lambda with ARM64, esbuild ESM bundling, JSON logging    |
| `Nodejs26Function`                | Node.js 26 Lambda with the same defaults as `Nodejs24Function`      |
| `tagFunctionsWithRevision`        | Tags every `Function` in a stack with the current git commit        |
| `SqsWithDlq`                      | SQS queue + dead-letter queue pair with SSL and encryption defaults |
| `StaticWebsite`                   | CloudFront + S3 static site with security headers and optional auth |
| `StagedBucketDeployment`          | Upload first, delete files of older deployments after the update    |
| `CloudFrontAccessLoggingSettings` | S3 access-log bucket with optional Glue + Athena querying           |
| `ownAutoDeleteObjectsLogGroup`    | Stack-owned log group for the `autoDeleteObjects` provider Lambda   |
| `esmBuild` / `esmBuildSync`       | Low-level esbuild wrapper producing Node.js ESM output              |

## Steps

### 1. Install

```sh
bun add @beesolve/cdk-constructs
```

`aws-cdk-lib`, `constructs`, and `typescript` are peer dependencies - install them if your app does not already depend on them. npm works too (`npm i @beesolve/cdk-constructs`).

### 2. Deploy a Lambda with `Nodejs26Function`

Point `entry` at a TypeScript file that exports a `handler`. The construct bundles it with esbuild at synth time - no separate build step.

```ts
import { Nodejs26Function } from "@beesolve/cdk-constructs";

const api = new Nodejs26Function(this, "Api", {
  entry: `${__dirname}/handlers/api.ts`,
});
```

### 3. Use prebuilt code (skip bundling)

When `entry` ends with `/` or `.zip`, bundling is skipped and `handler` is required.

```ts
new Nodejs26Function(this, "Api", {
  entry: "dist/api.zip",
  handler: "api.handler",
});
```

### 4. Tag functions with the git revision

```ts
import { tagFunctionsWithRevision } from "@beesolve/cdk-constructs";

tagFunctionsWithRevision(this, {});
```

### 5. Dependency manifest

Whenever code is bundled (`Nodejs24Function`, `Nodejs26Function`, `esmBuild`, `esmBuildSync`), a `package-lock.json` listing the bundled packages (names and versions only) is written to the root of the output. Dependency scanners such as Amazon Inspector and Datadog read it to see dependencies that are bundled into the artifact. Do not use it with `npm ci` or `npm audit`. The idea comes from the [`bundledManifest` option of serverless-esbuild](https://github.com/floydspace/serverless-esbuild#dependency-manifest).

## Common Pitfalls

- `Nodejs24Function` and `Nodejs26Function` throw if you pass prebuilt code (`entry` ending in `/` or `.zip`) without a `handler` in `filename.functionName` form.
- `tagFunctionsWithRevision` throws `NotAGitRepositoryError` when run outside a git repo. Pass `{ enforceGit: false }` to fall back to a placeholder revision.
- The runtime is pinned to Node.js 24 or 26 (by construct) and the architecture to ARM64 - build native dependencies accordingly.

## See Also

- [Set up a static website](./static-website.md)
- [Full example on GitHub](https://github.com/BeeSolve/packages/tree/main/packages/samples/authSpaWithApi)
