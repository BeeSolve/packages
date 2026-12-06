---
"@beesolve/cdk-constructs": minor
---

Add `Nodejs26Function` (Node.js 26 runtime, esbuild target `node26`). Built output of `Nodejs24Function`, `Nodejs26Function`, `esmBuild` and `esmBuildSync` now contains a `package-lock.json` listing the bundled packages (names and versions only) so dependency scanners such as Amazon Inspector and Datadog can see bundled dependencies. Thanks to [serverless-esbuild](https://github.com/floydspace/serverless-esbuild#dependency-manifest) (`bundledManifest`, MIT) for the idea and file format. `esmBuild` and `esmBuildSync` accept an optional `target` (`node24` default, or `node26`).
