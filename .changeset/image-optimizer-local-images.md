---
"@beesolve/image-optimizer": minor
---

Add the `localImages` prop of `ImageOptimizer` (development only). It adds a dev variant of the image optimizer Lambda, a `/_local/*` behavior and a staging bucket, so a deployed dev stack can resize files from a folder on a developer machine, served by `@beesolve/image-optimizer-local`. `ImageOptimizer.grantClient(grantee)` grants the CLI its AWS permissions, and the new export `@beesolve/image-optimizer/local` holds the shared message protocol.
