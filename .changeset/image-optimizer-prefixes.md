---
"@beesolve/image-optimizer": minor
---

Serve several path prefixes from one `ImageOptimizer`. The new `prefixes` prop takes `ImageOptimizerPrefix` entries with `pathPrefix`, `trustedKeyGroups` (CloudFront signed URLs or cookies) and `responseHeadersPolicy` per prefix. `assetsPathPrefix` stays as the shorthand for one unrestricted prefix. Equal or overlapping prefixes are rejected. The Lambda environment variable `ASSETS_PREFIX` is now `ASSETS_PREFIXES` (comma separated).
