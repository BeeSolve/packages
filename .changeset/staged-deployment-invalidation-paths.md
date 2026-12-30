---
"@beesolve/cdk-constructs": minor
---

`StagedBucketDeployment` accepts `invalidationPaths` to invalidate only some paths of the distribution when it finalizes. The default stays `["/*"]`. Use it when other behaviors serve content-addressed files that the full invalidation would evict on every deploy.
