# Image Optimizer

Resize and re-encode images stored in S3 by changing URL parameters, served and cached by CloudFront, for example `https://cdn.example.com/assets/photos/cat.jpg?w=400&fit=max`.

> [!WARNING]
> **Pre-1.0 - unstable API.** This package is `0.x` and under active
> development. Breaking changes can land in any `0.x` release without a major
> version bump. Pin an exact version and review the changelog before upgrading.
> Once the API stabilizes and the package reaches `1.0.0`, it follows semantic
> versioning and this notice is removed.

The package contains a CDK construct (`@beesolve/image-optimizer/cdk`) and a URL builder for application code (`@beesolve/image-optimizer`). Images are processed by `Bun.Image` and a small native module (Rust, 1.3 MB) on a [Bun Lambda](https://github.com/BeeSolve/lambda-bun-runtime). The native module resizes animated GIF and WebP and does crop, padding and background colours. The URL parameters are a subset of the [imgix Rendering API](https://docs.imgix.com/en-US/apis/rendering).

## Installation

```bash
bun add @beesolve/image-optimizer
```

(or `npm install @beesolve/image-optimizer`)

`aws-cdk-lib` (2.278.0 or newer) and `constructs` are peer dependencies. The stack needs a concrete region in which the Bun runtime is published: `eu-north-1`, `eu-central-1`, `eu-west-1`, `us-east-1` or `us-west-2`.

## Quick Start

```ts
import { createImageOptimizerDistribution, ImageOptimizer } from "@beesolve/image-optimizer/cdk";
import { LambdaKeepActive } from "@beesolve/lambda-keep-active";
import { Bucket } from "aws-cdk-lib/aws-s3";

const bucket = new Bucket(this, "Images");
const distribution = createImageOptimizerDistribution({ scope: this, id: "Distribution", bucket });

new ImageOptimizer(this, "ImageOptimizer", {
  bucket,
  distribution,
  keepActive: new LambdaKeepActive(this, "KeepActive"),
});
```

Upload `assets/photos/cat.jpg` to the bucket and request `https://{distribution.distributionDomainName}/assets/photos/cat.jpg?w=400`.

The distribution always comes from the caller. `createImageOptimizerDistribution` creates one whose default behavior answers 404 from a CloudFront Function, so only the configured prefixes are served. Pass `distributionProps` for `domainNames`, `certificate`, `priceClass` and other settings. To use a distribution you already have, pass it instead: the construct only adds its behaviors and does not change the default behavior. The behaviors are appended, so behaviors you added earlier take precedence for overlapping path patterns.

## What Gets Created

- One behavior per image extension, in lowercase and uppercase (`jpg`, `jpeg`, `png`, `webp`, `gif`), routed to the image function through a viewer-request CloudFront Function that canonicalizes the query string and normalizes `Accept`.
- A `/{prefix}/*` behavior per prefix that serves everything else under the prefix (PDF, SVG, ...) straight from the bucket.
- A Bun Lambda behind a Function URL (`AWS_IAM`, response streaming) protected by origin access control. It has read access to the source bucket only.
- A private bucket for intermediate copies with an expiration lifecycle rule. It uses `autoDeleteObjects`, so CDK adds its stack-wide provider Lambda. Lambda creates that provider's log group itself and it outlives the stack. Call `ownAutoDeleteObjectsLogGroup(stack)` from `@beesolve/cdk-constructs` to have the stack own and delete it.

## Construct Props

| Prop                           | Default                               | Description                                                                                       |
| ------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `bucket`                       | required                              | Bucket with the originals. The S3 key of `/assets/photos/cat.jpg` is `assets/photos/cat.jpg`      |
| `distribution`                 | required                              | Distribution to add the behaviors to. Its default behavior is not changed                         |
| `assetsPathPrefix`             | `"assets"`                            | Shorthand for one unrestricted prefix. Cannot be combined with `prefixes`                         |
| `prefixes`                     | `[{ pathPrefix: "assets" }]`          | Several `ImageOptimizerPrefix` entries, see below. Cannot be combined with `assetsPathPrefix`     |
| `cacheTtl`                     | `Duration.days(365)`                  | `Cache-Control` max-age and the CloudFront TTLs of processed images                               |
| `sizeBuckets`                  | `[500, 1000, 1500, 2000, 2500, 3000]` | Longest edge of the intermediate copies, ascending and unique                                     |
| `intermediateRetentionDays`    | `180`                                 | Days until intermediate copies expire                                                             |
| `maxSourceBytes`               | `52428800`                            | Larger originals are not processed (422)                                                          |
| `maxPixels`                    | `50000000`                            | Originals with more pixels are not processed (422)                                                |
| `minSourceToBucketRatio`       | `1.5`                                 | An intermediate is only created when the original is at least this many times larger              |
| `maxAnimationFrames`           | `300`                                 | Animated images with more frames are not processed (422)                                          |
| `maxAnimationPixels`           | `300000000`                           | Animated images with more frames times pixels per frame are not processed (422)                   |
| `memorySize`                   | `2048`                                | Lambda memory in MB                                                                               |
| `timeout`                      | `Duration.seconds(30)`                | Lambda timeout                                                                                    |
| `reservedConcurrentExecutions` | none (off)                            | Caps concurrent image function instances, see below                                               |
| `keepActive`                   | none                                  | `LambdaKeepActive` from `@beesolve/lambda-keep-active`, keeps the function from becoming inactive |

`reservedConcurrentExecutions` is off by default, so the account concurrency limit applies. Size buckets bound the cost of each invocation, not how many run at once, so a flood of requests for distinct sizes can use all account concurrency and throttle other functions. Set a cap in production. While the cap is reached, cache misses fail with a throttling error (cache hits are unaffected). The reserved value is subtracted from the account's unreserved concurrency, which must stay at 100 or more.

CloudFront caches error responses (400, 404, 422) from the function for its error caching minimum TTL (10 seconds by default), and the function sends `Cache-Control: no-store` on them. The function does not set `Access-Control-Expose-Headers`, so scripts on another origin cannot read `X-Image-Optimizer`.

The native module is built when the package is built (see [Native Module](#native-module)). Without it the function still starts and everything except animated images, crop and padding works.

## Multiple Prefixes and Restricted Viewers

One optimizer can serve several path prefixes. Each `ImageOptimizerPrefix` has its own viewer restriction:

| Field                   | Description                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pathPrefix`            | Path prefix, for example `public` or `private/users`. Must not be empty, contain wildcards or commas        |
| `trustedKeyGroups`      | CloudFront key groups. Viewers need a signed URL or signed cookies for one of them. Default: no restriction |
| `responseHeadersPolicy` | Response headers policy of the behaviors of this prefix                                                     |

```ts
new ImageOptimizer(this, "ImageOptimizer", {
  bucket,
  distribution,
  prefixes: [{ pathPrefix: "public" }, { pathPrefix: "private", trustedKeyGroups: [keyGroup] }],
});
```

Both the image behaviors and the bucket behavior of a restricted prefix require the signature. CloudFront validates it before the viewer-request function runs, and the function drops `Policy`, `Signature`, `Key-Pair-Id` and `Expires` from the cache key, so signed requests share cached images. Equal prefixes and prefixes that are a path prefix of another (`a` and `a/b`) are rejected. The Lambda receives the prefixes as `ASSETS_PREFIXES` (comma separated) and returns 404 for paths outside all of them.

The construct exposes `handler`, `intermediateBucket` and `edgeFunction`.

`createImageOptimizerDistribution({ scope, id, bucket, distributionProps? })` returns the `Distribution`. `distributionProps` takes every `DistributionProps` setting except `defaultBehavior`.

## URL Parameters

| Parameter     | Values                                                   | Default     | imgix reference                                                                                                                       |
| ------------- | -------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `w`, `h`      | 1 to 8192                                                | source size | [w](https://docs.imgix.com/en-US/apis/rendering/size/image-width), [h](https://docs.imgix.com/en-US/apis/rendering/size/image-height) |
| `fit`         | `clip`, `max`, `scale`, `crop`, `fill`, `fillmax`        | `clip`      | [fit](https://docs.imgix.com/en-US/apis/rendering/size/fit)                                                                           |
| `crop`        | `top`, `bottom`, `left`, `right`, `center`, one per axis | `center`    | [crop](https://docs.imgix.com/en-US/apis/rendering/size/crop)                                                                         |
| `bg`          | hex colour, 3, 4, 6 or 8 digits (alpha first)            | none        | [bg](https://docs.imgix.com/apis/rendering/fill/background-color)                                                                     |
| `dpr`         | 1 to 3                                                   | 1           | [dpr](https://docs.imgix.com/en-US/apis/rendering/device-pixel-ratio)                                                                 |
| `q`           | 1 to 100                                                 | 75          | [q](https://docs.imgix.com/en-US/apis/rendering/format/output-quality)                                                                |
| `fm`          | `webp`, `jpg`, `png`                                     | negotiated  | [fm](https://docs.imgix.com/en-US/apis/rendering/format/output-format)                                                                |
| `rot`         | 0, 90, 180, 270                                          | 0           | [rot](https://docs.imgix.com/en-US/apis/rendering/rotation/rotation)                                                                  |
| `flip`        | `h`, `v`, `hv`                                           | none        | [flip](https://docs.imgix.com/en-US/apis/rendering/rotation/flip-axis)                                                                |
| `placeholder` | `1`                                                      | none        | own parameter, see below                                                                                                              |

When only `w` or `h` is given, the other side follows the aspect ratio. `dpr` multiplies both. `fit=crop`, `fit=fill` and `fit=fillmax` need both `w` and `h`.

For a 100x200 original requested with `w=300&h=300`:

| `fit`     | Result  | Meaning                                                                          |
| --------- | ------- | -------------------------------------------------------------------------------- |
| `clip`    | 150x300 | fits inside the box, keeps the aspect ratio, may enlarge                         |
| `max`     | 100x200 | like `clip`, never enlarges                                                      |
| `scale`   | 300x300 | stretches to the box                                                             |
| `crop`    | 300x300 | scales to cover the box and cuts off the overflow around `crop` (center)         |
| `fill`    | 300x300 | like `clip`, the rest of the box is filled with `bg` (150x300 image, 75 px bars) |
| `fillmax` | 300x300 | like `fill`, never enlarges (100x200 image, 100 px bars left and right)          |

`crop` chooses which part of the image is kept (`fit=crop`) or where the image sits in the box (`fit=fill`, `fit=fillmax`). `crop=top,left` keeps the top left corner, `crop=right` the right edge at the vertical centre. The order of the two values does not matter.

`bg` is the colour of the padding and of transparent areas. `bg=ff0000` is red, `bg=80ff0000` is half transparent red (the alpha comes first, as in imgix), `bg=f00` and `bg=8f00` are the short forms. Without `bg`, padding is transparent for WebP and PNG and white for JPEG. A JPEG always has no transparency, so transparent pixels of PNG and WebP originals turn white (or the `bg` colour) when the output is JPEG.

## Differences From imgix

- Only the parameters above are supported. Known imgix parameters that are not supported (`blur`, `fill`, `fill-color`) and `fit` values `min`, `clamp`, `facearea` return 400 instead of a different image. `crop` supports edges only, not `faces`, `entropy`, `edges` or `focalpoint`. Use `bg` instead of `fill-color`, padding is always solid.
- Unknown parameters, for example tracking parameters, are ignored and are not part of the cache key.
- `rot` accepts quarter turns only, clockwise.
- `fm` supports `webp`, `jpg` and `png`. AVIF and HEIC are not available on the Lambda.
- `placeholder=1` returns a tiny ThumbHash placeholder of the (resized, rotated) image as a `data:image/png;base64,...` URL with `Content-Type: text/plain`.
- `fit=fill` and `fit=fillmax` place the image at the centre like imgix. `crop` positions the image in the box for them as well, which imgix does not do.
- JPEG, PNG, WebP and GIF originals are processed, see [Animated Images](#animated-images). Other content under an image extension (for example an SVG stored as `.jpg`) is returned unchanged with `X-Image-Optimizer: passthrough; ...`.
- Transparency is kept for WebP and PNG output.
- EXIF metadata is removed. EXIF orientation is applied before any other operation.

## Animated Images

GIF and animated WebP originals are decoded frame by frame, every frame goes through the same steps as a still (`rot`, `flip`, resize, `crop`, padding, `bg`), and the animation is written again with its frame delays and loop count.

- Without `fm`, the response is an animated WebP when the request accepts WebP, and the original format otherwise. An animated WebP is typically 3 to 10 times smaller than the GIF it replaces.
- `fm=jpg` and `fm=png` return the first frame. `placeholder=1` uses the first frame too. A GIF with one frame is written as a regular still.
- Size buckets do not apply, the original is always decoded. `maxAnimationFrames` and `maxAnimationPixels` (frames times pixels per frame, checked from the file header before decoding) bound the memory and time. Roughly, 30 frames of 2000x2000 take 3 seconds and 700 MB, a 24 frame 800x450 animation takes half a second and 150 MB.
- GIF output of an opaque animation stores only the changed area of each frame. A GIF with transparency is written as full frames, which can be larger than the input. When nothing is requested that changes the image and re-encoding would make the file larger, the original is returned with `X-Image-Optimizer: passthrough; reason=not-smaller; format=gif`.
- Without the native module, animated images are returned unchanged with `passthrough; reason=unsupported-format`, as before.

## Output Format

Without `fm`, the response is WebP when the request's `Accept` header lists `image/webp`, and the original format otherwise. Browsers list it for `<img>`, `<picture>` and CSS requests. Opening an image URL in the address bar is a document request whose `Accept` does not list `image/webp`, so the original format is returned there. `*/*` alone does not select WebP.

## Response Headers

| Header                   | Value                                                                           |
| ------------------------ | ------------------------------------------------------------------------------- |
| `Cache-Control`          | `public, max-age={cacheTtl}` on images, `no-store` on errors                    |
| `Vary`                   | `Accept`                                                                        |
| `X-Content-Type-Options` | `nosniff`                                                                       |
| `X-Image-Optimizer`      | `optimized`, `placeholder`, or `passthrough; reason={reason}; format={sniffed}` |

`reason` is `unsupported-format` (SVG and other formats, or an animation without the native module) or `not-smaller` (see [Animated Images](#animated-images)). `X-Image-Optimizer` is cached with the response. It is absent on errors and on files served from the bucket by the `/{prefix}/*` behavior, so its absence means the optimizer did not process the request.

## Status Codes

| Status | When                                                                                       |
| ------ | ------------------------------------------------------------------------------------------ |
| 400    | Unsupported or invalid parameter, value out of range, path traversal                       |
| 404    | Missing object, path outside the assets prefix                                             |
| 422    | Original over `maxSourceBytes` or `maxPixels`, animation over its limits, or not decodable |
| 501    | `fit=crop`, `fit=fill` or `fit=fillmax` without the native module                          |

## Caching

The CloudFront Function lowercases parameter names, drops unknown parameters and default values, keeps the last value of a duplicated parameter, normalizes numbers and sorts the parameters. `?h=200&w=100`, `?w=100&h=200` and `?W=0100&H=200&utm_source=x&fit=clip` share one cache entry. `Accept` is reduced to `image/webp` or `*/*`, so all browsers that accept WebP share one entry per URL.

## Size Buckets

Requesting many different widths of one large original (`w=201`, `w=202`, ...) would decode the full original for every request. To bound that cost the function first creates a uniformly downscaled copy of the original at the next size bucket above the requested size, stores it in the intermediate bucket, and produces the requested size from that copy. Later requests for any size up to the same bucket read the small copy, and the original is only read for its header. Copies are keyed by the original's ETag, so overwriting an original creates new copies. Expired copies are created again when needed.

## Building URLs

`generateUrl` from `@beesolve/image-optimizer` builds URLs in the canonical cache-key form. It has no dependencies and works in browsers, SvelteKit, Node.js and Bun.

```ts
import { generateUrl } from "@beesolve/image-optimizer";

const src = generateUrl({
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "photos/cat.jpg",
  mutations: [
    { type: "fitBox", width: 400, height: 300, enlarge: false },
    { type: "pixelRatio", ratio: 2 },
    { type: "auto" },
  ],
});
// https://cdn.example.com/assets/photos/cat.jpg?dpr=2&fit=max&h=300&w=400
```

All four props are required, pass `mutations: []` for the unmodified original. Each mutation is one variant of the `Mutation` union, at most one per group, in any order:

| Group       | Mutations                                                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| size        | `fitBox` (`width`, `height`, `enlarge`), `fitWidth` (`width`, `enlarge`), `fitHeight` (`height`, `enlarge`), `stretch` (`width`, `height`), `coverBox` (`width`, `height`, `position`), `padBox` (`width`, `height`, `enlarge`, `position`) |
| pixel ratio | `pixelRatio` (`ratio` 1 to 3), needs a size mutation                                                                                                                                                                                        |
| rotation    | `rotate` (`degrees` 90, 180 or 270)                                                                                                                                                                                                         |
| flip        | `flip` (`direction` `horizontal`, `vertical` or `both`)                                                                                                                                                                                     |
| background  | `background` (`color`, hex with 3, 4, 6 or 8 digits and no `#`, alpha first)                                                                                                                                                                |
| output      | `toWebp` (`quality?`), `toJpeg` (`quality?`), `toPng`, `auto` (`quality?`), `placeholder`                                                                                                                                                   |

`enlarge: false` maps to `fit=max`, `enlarge: true` to `fit=clip`, `stretch` to `fit=scale`, `coverBox` to `fit=crop` and `padBox` to `fit=fill` (`enlarge: true`) or `fit=fillmax`. `position` is one of `center`, `top`, `bottom`, `left`, `right`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight` (exported as `positions`). `quality` defaults to 75. Default values are not written into the URL. Invalid combinations fail to compile where the types can express them; two mutations of one group, a `pixelRatio` without a size, and out-of-range numbers throw an `Error` that names the mutation.

## Native Module

Animated images, `crop`, padding and `bg` need a native module (`dist/handler/native.node`, 1.3 MB, built from `native/`). It only runs on the Bun Lambda runtime (Linux arm64), so the published package ships the binary, and `bun run build` in this repository builds it:

- With Docker, `build.ts` builds it for linux/arm64 on Amazon Linux 2023 (the Lambda base image, so the glibc version matches). The first build downloads the Rust toolchain and takes a few minutes, later builds use the Docker cache.
- With `IMAGE_OPTIMIZER_NATIVE_BINARY=/path/to/native.node` a prebuilt binary is copied instead (CI does this).
- With `IMAGE_OPTIMIZER_NATIVE=skip`, or without Docker, the module is left out and the function falls back to passing animations through. `IMAGE_OPTIMIZER_NATIVE=require` fails the build instead.
- For local tests, `cargo build --release` in `native/` builds a host library that `tests/native.test.ts` and `tests/pipelineNative.test.ts` use. The tests skip when there is none.

## Limits

- `w`, `h`: 1 to 8192, `dpr`: 1 to 3, `q`: 1 to 100
- Animated images: `maxAnimationFrames` and `maxAnimationPixels`, see above
- The optimizer does not sign URLs itself. Anyone who knows the distribution can request any supported transformation of any object under an unrestricted prefix. Restrict a prefix with `trustedKeyGroups` to require CloudFront signed URLs or cookies

Pair with `@beesolve/file-storage` for user uploads: it adds presigned uploads and signed URLs for private files on top of this construct.

See [DOCS.md](./DOCS.md) for how-to guides.
