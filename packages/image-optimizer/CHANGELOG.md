# @beesolve/image-optimizer

## 0.3.0

### Minor Changes

- c8258e3: Serve several path prefixes from one `ImageOptimizer`. The new `prefixes` prop takes `ImageOptimizerPrefix` entries with `pathPrefix`, `trustedKeyGroups` (CloudFront signed URLs or cookies) and `responseHeadersPolicy` per prefix. `assetsPathPrefix` stays as the shorthand for one unrestricted prefix. Equal or overlapping prefixes are rejected. The Lambda environment variable `ASSETS_PREFIX` is now `ASSETS_PREFIXES` (comma separated).

### Patch Changes

- Updated dependencies [58e032e]
  - @beesolve/lambda-keep-active@2.2.3

## 0.2.0

### Minor Changes

- da7d187: Native module (Rust, linux/arm64, 1.3 MB, shipped in `dist/handler`) for what `Bun.Image` cannot do.

  - Animated GIF and animated WebP are resized frame by frame, with frame delays, loop count and transparency kept. The response is an animated WebP for browsers that accept WebP and the original format otherwise, `fm=jpg`, `fm=png` and `placeholder=1` use the first frame. New props `maxAnimationFrames` and `maxAnimationPixels`. **Breaking:** `.gif` requests are now routed to the image function, GIFs are no longer served from the bucket as stored.
  - New URL parameters `fit=crop` with `crop` (edges), `fit=fill` and `fit=fillmax`, and `bg` (hex colour, alpha first). New `generateUrl` mutations `coverBox`, `padBox` and `background`, and the `positions` export. `crop` is no longer rejected, `fill` and `fill-color` answer 400 and point to `bg`.
  - **Breaking:** JPEG output of transparent PNG and WebP originals is flattened onto white (or `bg`) instead of showing the colour under the transparent pixels.
  - The cache policy forwards all query strings (CloudFront allows 10 in an allow list), the viewer request function still removes everything that is not supported.
  - `X-Image-Optimizer` has a new value `passthrough; reason=not-smaller; format=gif`.
  - Without the native module (no Docker at build time) animations pass through, `fit=crop`, `fit=fill` and `fit=fillmax` answer 501. See the README section Native Module for the build.

- da7d187: `ImageOptimizer` accepts `reservedConcurrentExecutions` to cap concurrent image function instances (off by default). The README documents the trade-off, the error caching behavior and the missing `Access-Control-Expose-Headers`.

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/lambda-keep-active@2.2.2

## 0.1.1

### Patch Changes

- 85d735e: `@beesolve/cdk-constructs`: new `ownAutoDeleteObjectsLogGroup(stack, { retention? })`. It gives the Lambda behind `autoDeleteObjects: true` a log group owned and deleted by the stack, makes every auto-delete custom resource depend on it, and removes `logs:CreateLogGroup` from the provider role so late log delivery cannot recreate the group after the stack is deleted.

  `@beesolve/image-optimizer`: the README and getting-started guide point to `ownAutoDeleteObjectsLogGroup` for the log group the intermediate bucket's `autoDeleteObjects` provider leaves behind.

## 0.1.0

### Minor Changes

- a1e9a5a: First release. `ImageOptimizer` CDK construct and `createImageOptimizerDistribution` (`@beesolve/image-optimizer/cdk`). The construct resizes and re-encodes JPEG, PNG and WebP images from an S3 bucket behind CloudFront with a subset of the imgix Rendering API (`w`, `h`, `dpr`, `fit`, `q`, `fm`, `rot`, `flip`, `placeholder`), WebP negotiation, a canonicalizing CloudFront Function, size-bucket intermediates and the `X-Image-Optimizer` outcome header. Includes `generateUrl` with typed mutations (`@beesolve/image-optimizer`).

### Patch Changes

- Updated dependencies [9a52fba]
  - @beesolve/lambda-keep-active@2.2.0
