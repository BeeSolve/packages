# How to: Deploy Assets Before the Server That References Them

`StagedBucketDeployment` uploads files before a resource that references them is updated, and deletes files of older deployments only after that update. Use it when HTML that is rendered elsewhere (for example by a Lambda behind the same distribution) references hashed asset files in a bucket.

## Prerequisites

- An AWS CDK v2 app
- The asset files in local directories at synth time (the manifest is computed from them)
- A bucket used only by this deployment, or a prefix used only by it

## Steps

### 1. Install

```sh
bun add @beesolve/cdk-constructs
```

### 2. Upload before the server, finalize after it

```ts
import { StagedBucketDeployment } from "@beesolve/cdk-constructs";

const assets = new StagedBucketDeployment(this, "Assets", {
  destinationBucket: bucket,
  sources: [{ directory: "build/client" }, { directory: "build/prerendered" }],
  distribution,
});

// The new server code goes live only after all new files are in the bucket.
server.node.addDependency(assets.upload);

// Old files are deleted and the cache is invalidated only after the server and
// the distribution are updated.
assets.finalizeAfter(server, distribution);
```

### 3. Deploy

`cdk deploy` runs the phases in this order:

1. `upload`: every file is uploaded, nothing is deleted.
2. Resources that depend on `upload` (the server) are updated.
3. `finalize`: checks that every manifest file is in the bucket with the right size (and MD5 when the ETag is one), deletes files that are in neither this nor the previous deployment's manifest, and invalidates `invalidationPaths` (`/*` by default).

If the check fails, the deploy fails before anything is deleted.

## Common Pitfalls

- When other behaviors of the distribution serve content-addressed files (for example fingerprinted modules from a Lambda asset server), the default `/*` invalidation also evicts them on every deploy. Pass `invalidationPaths` with only the paths served from the bucket, such as `["/favicon.png", "/_app/*"]`.
- The deployment owns everything under its `destinationKeyPrefix` (the whole bucket by default) and deletes objects there that it did not upload in this or the previous deployment.
- Do not depend on `finalize` from a resource that `finalizeAfter` lists, or the stack has a cycle.
- Two deploys in a row remove the files of the version from before the first one. Pages that were loaded before both deploys may fail to load a lazy chunk and reload.
- The previous manifest is read from the CDK assets bucket. If it was removed (for example by `cdk gc`), nothing is deleted in that deploy and a warning is logged.

## See Also

- [Static website](./static-website.md)
- [ADR-004](../adr-004-staged-bucket-deployments.md)
