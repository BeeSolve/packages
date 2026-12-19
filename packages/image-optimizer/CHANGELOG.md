# @beesolve/image-optimizer

## 0.6.0

### Minor Changes

- 5bd4502: Add the `localImages` prop of `ImageOptimizer` (development only). It adds a dev variant of the image optimizer Lambda, a `/_local/*` behavior and a staging bucket, so a deployed dev stack can resize files from a folder on a developer machine, served by `@beesolve/image-optimizer-local`. `ImageOptimizer.grantClient(grantee)` grants the CLI its AWS permissions, and the new export `@beesolve/image-optimizer/local` holds the shared message protocol.

## 0.5.1

### Patch Changes

- 53a38af: New optional `pendingScanKeyPrefix` on `ImageOptimizerPrefix`. When an image key is missing and its unscanned copy exists under that key prefix, the function answers `202` with `X-Image-Optimizer: pending-scan`, `Retry-After: 2` and `Cache-Control: no-store` instead of 404. The function receives the mapping as `PENDING_SCAN_PREFIXES` (only set when a prefix uses it) and needs no new permission. Without the option nothing changes.

  See ADR-027.

## 0.5.0

### Minor Changes

- b85b11d: Requests for very large outputs are limited by the new `maxOutputPixels` prop, and WebP stills of 40 million pixels and more are encoded by the native module.

  - **Behavior change:** `maxOutputPixels` (default `25000000`, 5000x5000) limits `width * height` of the response after `dpr`, `fit`, `crop` and `pad`. A request over the limit answers 400 before any pixel work, with the body `Output would have 33177600 pixels, more than the limit of 25000000 set by maxOutputPixels`. It applies to stills and to every frame of animations, not to `placeholder=1` and `original=1`. With the default, `w=8192` of a 3:2 photo (8192x5461, 44.7 million pixels) is no longer served. Raise the prop to keep serving such outputs, and `timeout` with it.
  - libwebp restarts its encoder pass until the 512 KB mode partition fits, which makes WebP outputs above about 38 million pixels (and above about 25 million at quality 90) 3 to 4 times slower per pixel on Lambda (`w=8000` took 17 to 20 seconds). WebP stills of 40 million pixels and more now go through the native module, which sets libwebp's `partition_limit` from the pixel count so that the encoder runs once: 48 million pixels take 6 to 7 seconds and 67 million pixels 8 to 9 seconds on a 2048 MB function, at the same PSNR and 1 to 8 percent larger files. Outputs below 40 million pixels, which includes everything the default `maxOutputPixels` allows, are encoded as before.
  - The native module exports a new `encodeWebp`. Without the native module, large WebP stills are encoded by `Bun.Image` as before.
  - The construct validates `maxOutputPixels` as a positive integer. `generateUrl` does not know the construct configuration and does not enforce the limit.

  See ADR-026.

- b98f9f2: `rect` now uses size buckets and the native transport is uncompressed PNG.

  - `rect` selects the smallest size bucket that covers the scale of the region (output size divided by region size), maps the region onto the intermediate and resizes to the same output size as before. Regions that need about the density of the original are still cut from the original, never upscaled from a bucket. `rect` requests now read and create intermediates.
  - Stills travel to and from the native module as stored PNG instead of zlib-compressed PNG. On the sample stack a `rect` miss with an output up to 800x600 went from 2.7 to 10.7 seconds to 104 to 900 ms, a 5000x4000 region from 7.5 to 2.6 seconds, a `rect` over a whole 48 megapixel original from a timeout to 18 seconds, and `fit=crop`, `fit=fill`, `fit=fillmax` and the alpha flatten became 30 to 40 percent faster. Peak memory of very large crops is higher (192 MB transport buffer for 48 megapixels).
  - Pixels of `rect` responses can differ slightly from earlier versions (the bucket path, edges move by less than half an output pixel). Dimensions are unchanged.
  - The 422 bodies name the limit and the setting: `Image has more than 50000000 pixels, the limit set by maxPixels` and `Image is larger than 52428800 bytes, the limit set by maxSourceBytes`.
  - Defaults are unchanged (`maxPixels`, `maxSourceBytes`, `sizeBuckets`). See ADR-025.

## 0.4.0

### Minor Changes

- c838917: Cache only what is meant to be cached, and negative-cache platform errors briefly. A function timeout is answered by the Function URL as HTTP 200 with the body `Sandbox.Timedout` and no `Cache-Control`, which CloudFront used to cache for `cacheTtl` (a year by default). Every handler response sets `Cache-Control` (`public, max-age={cacheTtl}` or `no-store`), so the cache policy `DefaultTTL` now only applies to responses the Lambda platform produces itself (timeouts, runtime errors, out-of-memory kills). New prop `failureCacheTtl` (default `Duration.minutes(5)`, `Duration.seconds(0)` disables, whole seconds, at most `cacheTtl`) is that `DefaultTTL`; `MinTTL` is 0 and `MaxTTL` is `cacheTtl`. A repeat of a failing URL is a cache hit for 5 minutes instead of running the full timeout again. Trade-offs: a transient failure sticks for the TTL per edge location, and it throttles repeats of the same URL only, not distinct URLs (use `reservedConcurrentExecutions` and WAF rate limiting for that). 4xx and 5xx statuses are governed by CloudFront error caching, not by this TTL. Handler errors (`no-store`) are not cached, measured for 404 and 422. The bucket behavior for other files is unchanged. Behavior change: deploying updates the cache policy, responses cached earlier stay until they expire or are invalidated. See ADR-023 and ADR-024.
- c838917: Add the `rect=x,y,w,h` parameter. Integers are pixels of the oriented original, a value with a decimal point is a fraction of the width or height (`0.5` puts the edge at the centre, `1.0` is the whole size), `full` is the whole width or height for `w` and `h`. `1` is one pixel, `1.0` is 100 percent. Fractions are rounded to 4 decimals and keep their decimal point in the cache key, they are resolved against the oriented original (`Math.round(fraction * size)`). The position keywords work like in imgix: `x` accepts `left`, `center` and `right`, `y` accepts `top`, `middle` and `bottom` (`center` is half of the free space, `(size - region size) / 2`, rounded). Keywords stay in the cache key as written in lowercase, on the wrong axis or for `w` and `h` they answer 400. The region is cut first and the other parameters work on it. Out-of-range values are clamped, a region without pixels answers 400. Needs the native module and skips size buckets.

  Add the `original=1` parameter and the `original` mutation. The optimizer streams the stored bytes with the stored content type and cache headers (`X-Image-Optimizer: original`, no `Vary`), without sniffing or decoding, so `maxSourceBytes` does not apply. Combined with any other supported parameter it answers 400, at the edge as well. `generateUrl` and `imageUrl(...).original()` throw when `original` is combined with another mutation. Large files stream through the Lambda (200 MB limit, 2 MBps after 6 MB), raise `timeout` for them. New export: `Original`. The `Outcome` type has a new `original` kind.

  Add the `rect` mutation, order-aware chains and the `imageUrl` builder to the SDK. `generateUrl` applies an array that contains a `rect` in array order, maps the rect back to pixels of the original (new optional `source: { width, height }`, required when a size mutation comes before a `rect`) and collapses the chain into one URL. Size mutations may repeat when a `rect` separates them. Arrays without `rect` produce the same URLs as before. Mapped coordinates are rounded, so the cut can differ by one pixel from a step-by-step edit. `rotate`, `flip`, `pixelRatio`, `coverBox` and `padBox` in positions that the optimizer can not honor throw an error that names the mutations. New exports: `imageUrl`, `ImageUrlBuilder`, `ImageUrlProps`, `MutationProps`, `Rect`, `SourceSize`.

  Add the `rectFraction` mutation (and `imageUrl(...).rectFraction`) with fractions and `"full"`, and the keywords `"left"`, `"center"`, `"right"` for `x` and `"top"`, `"middle"`, `"bottom"` for `y`. A single `rectFraction` stays in the URL as fractions, needs no `source` even after `fitBox`, `fitWidth`, `fitHeight` or `stretch` (a resize keeps fractions) and throws after `coverBox` or `padBox`. It needs `source` when the result size depends on the canvas (a size mutation before it and none or `enlarge: false` after it) and next to any other `rect`. New export: `RectFraction`. The viewer request function is now fully minified (identifiers and syntax, ADR-021) and is 6767 bytes, far below the 10240 byte limit. Behavior is unchanged.

  Add focal point cropping: `fit=crop&crop=focalpoint&fp-x=..&fp-y=..&fp-z=..`. `fp-x` and `fp-y` are fractions (0 to 1, default 0.5) and the box is centred on the point and clamped to stay inside the image. `fp-z` (1 to 100, default 1, imgix semantics: 2 is 200 percent) zooms around the point. Values are rounded to at most 4 decimals, defaults are dropped, and `crop=focalpoint` without a non-default value canonicalizes to plain `fit=crop`. `fp-*` without `crop=focalpoint`, `crop=focalpoint` without `fit=crop`, and out-of-range values answer 400, at the edge as well. A zoomed image above `maxPixels` answers 400. Size buckets use the zoomed cover scale. Needs the native module like `fit=crop`. `coverBox.position` accepts a focal point `{ x, y, zoom? }`. New export: `FocalPoint`. `faces`, `edges` and `facearea` stay unsupported.

  Add `crop=entropy` with `fit=crop`. The native module scores a 16x16 grid of the scaled image by edge density and anchors the box at the weighted centroid (the focal point geometry at `fp-z=1`). It needs the native module (501 without), answers 400 for animated images, without `fit=crop`, and combined with `fp-*` or edge values, also at the edge. `coverBox.position` accepts `"entropy"`. New export: `EntropyPosition`. Native module: new optional `entropy` step flag. `crop=faces` and `crop=edges` stay unsupported.

### Patch Changes

- c838917: Document the cost of each operation measured on a deployed stack: new how-to `docs/how-to/performance.md` and a README section. Only the first request for a URL (per edge location) pays, a function timeout is not cached but repeats on every request (see the cache policy changeset), `rect` decodes the whole original on every miss. The documented cost of a 30 frame 2000x2000 animation is corrected to the measured 1.7 seconds and 156 MB. No behavior change.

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
