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

`aws-cdk-lib` (2.278.0 or newer) and `constructs` are peer dependencies. The stack needs a concrete region in which the Bun runtime is published, see [Supported regions](#supported-regions).

## Supported regions

The Bun runtime is published in these regions:

- `eu-north-1`
- `eu-central-1`
- `eu-west-1`
- `us-east-1`
- `us-west-2`

Need another region? [Request an additional region](https://github.com/BeeSolve/packages/issues/new?template=region-request.yml).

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

| Prop                           | Default                               | Description                                                                                                         |
| ------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `bucket`                       | required                              | Bucket with the originals. The S3 key of `/assets/photos/cat.jpg` is `assets/photos/cat.jpg`                        |
| `distribution`                 | required                              | Distribution to add the behaviors to. Its default behavior is not changed                                           |
| `assetsPathPrefix`             | `"assets"`                            | Shorthand for one unrestricted prefix. Cannot be combined with `prefixes`                                           |
| `prefixes`                     | `[{ pathPrefix: "assets" }]`          | Several `ImageOptimizerPrefix` entries, see below. Cannot be combined with `assetsPathPrefix`                       |
| `cacheTtl`                     | `Duration.days(365)`                  | `Cache-Control` max-age and the CloudFront TTLs of processed images                                                 |
| `failureCacheTtl`              | `Duration.minutes(5)`                 | How long responses without `Cache-Control` (timeouts, platform errors) are cached, `0` disables, at most `cacheTtl` |
| `sizeBuckets`                  | `[500, 1000, 1500, 2000, 2500, 3000]` | Longest edge of the intermediate copies, ascending and unique                                                       |
| `intermediateRetentionDays`    | `180`                                 | Days until intermediate copies expire                                                                               |
| `maxSourceBytes`               | `52428800`                            | Larger originals are not processed (422, the body names the limit and `maxSourceBytes`)                             |
| `maxPixels`                    | `50000000`                            | Originals with more pixels are not processed (422, the body names the limit and `maxPixels`)                        |
| `maxOutputPixels`              | `25000000`                            | Outputs with more pixels (width times height after `dpr`, `fit`, `crop`, `pad`) are not produced (400), see below   |
| `minSourceToBucketRatio`       | `1.5`                                 | An intermediate is only created when the original is at least this many times larger                                |
| `maxAnimationFrames`           | `300`                                 | Animated images with more frames are not processed (422)                                                            |
| `maxAnimationPixels`           | `300000000`                           | Animated images with more frames times pixels per frame are not processed (422)                                     |
| `memorySize`                   | `2048`                                | Lambda memory in MB                                                                                                 |
| `timeout`                      | `Duration.seconds(30)`                | Lambda timeout                                                                                                      |
| `reservedConcurrentExecutions` | none (off)                            | Caps concurrent image function instances, see below                                                                 |
| `keepActive`                   | none                                  | `LambdaKeepActive` from `@beesolve/lambda-keep-active`, keeps the function from becoming inactive                   |
| `localImages`                  | none                                  | Development only, `{ scope?, requestTimeout? }`, see [Local Images](#local-images)                                  |

`maxOutputPixels` bounds the size of what the function produces, `maxPixels` the size of what it reads. A request over the limit answers 400 before any pixel work (`Output would have 33177600 pixels, more than the limit of 25000000 set by maxOutputPixels`). It applies to stills and to every frame of an animation, not to `placeholder=1` (64 pixels on the longest edge) and not to `original=1`. The default is 5000x5000: `w=5000` of a 3:2 photo (5000x3333) and `fit=scale&w=5000&h=5000` are served, `w=8192` of a 3:2 photo (8192x5461, 44.7 megapixels) is not. `w` and `h` keep their limit of 8192 (the CloudFront Function checks it and does not know the construct configuration), the pixel limit is what protects the function. `generateUrl` does not know the limit either, it builds the URL and the function answers 400. Larger outputs are slow, see [Performance and cost per operation](#performance-and-cost-per-operation): raise `maxOutputPixels` together with `timeout`, and with `maxPixels` when the limit is above it (`Bun.Image` refuses outputs with more than `maxPixels` pixels, the answer is a 422 naming `maxPixels`).

`reservedConcurrentExecutions` is off by default, so the account concurrency limit applies. Size buckets bound the cost of each invocation, not how many run at once, so a flood of requests for distinct sizes can use all account concurrency and throttle other functions. Set a cap in production. While the cap is reached, cache misses fail with a throttling error (cache hits are unaffected). The reserved value is subtracted from the account's unreserved concurrency, which must stay at 100 or more.

#### Cache behavior

The image cache policy has `MinTTL` 0, `MaxTTL` `cacheTtl` and `DefaultTTL` `failureCacheTtl`. Every response the function produces carries a `Cache-Control`, so the default only applies to what the Lambda platform produces itself:

| Response                                                                                           | `Cache-Control`                          | Cached for                            |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------- |
| Images, `original=1`, placeholders                                                                 | `public, max-age={cacheTtl}`             | `cacheTtl`                            |
| Errors from the function (404, 405, 422, 501)                                                      | `no-store`                               | not cached (measured for 404 and 422) |
| Platform errors answered with HTTP 200: timeout (`Sandbox.Timedout`), runtime error, out of memory | none                                     | `failureCacheTtl` (default 5 minutes) |
| 400 for an invalid query                                                                           | `no-store`, from the CloudFront Function | not cached, the origin is not reached |

`failureCacheTtl` is a negative cache that limits how often a failing URL is processed again. Without it, every repeat of a URL that hits the timeout (for example `rect` over a very large original) runs the full timeout again. With it, the repeat is a cache hit (`x-cache: Hit from cloudfront`, an `age` header, tens of milliseconds) until the entry expires, then the function is invoked again. Set `Duration.seconds(0)` to disable it, then such responses are never cached.

Know the trade-offs before relying on it:

- A transient failure sticks. A timeout caused by a cold start or a load spike, not by the URL, is served to viewers of that edge location as HTTP 200 with the JSON error body for up to `failureCacheTtl`. It expires on its own, or invalidate the path.
- It works per cache key and edge location. It throttles repeats of the same URL only. Requests for distinct URLs (other `w`, `q`, `rect`) are separate cache keys and each runs the function. Throttling distinct URLs needs `reservedConcurrentExecutions` (above) and, per client, AWS WAF rate-based rules on the distribution.
- A cached platform error has status 200, so status-code monitoring does not see the repeats.
- One TTL applies to all of them. A cache policy can not tell a timeout from an out-of-memory kill.

4xx and 5xx statuses are not covered by `failureCacheTtl`. CloudFront decides how long it caches those with its error caching rules (error caching minimum TTL, 10 seconds by default, in the CloudFront documentation "How CloudFront processes HTTP 4xx and 5xx status codes from your origin"), for example the 502 and 504 that CloudFront generates when the Function URL fails or exceeds the origin read timeout. The documentation lists 404, 414, 500, 501, 502, 503 and 504 as cached, and 400, 403, 405, 412 and 415 only when the origin sends `max-age` or `s-maxage`. Measured 2026-12-03: the 429 of a throttled function (reserved concurrency 0) was NOT cached, a retry of the same URL 3 seconds after the first 429 (the function was available again after 1 second) returned 200, so the 10 second default does not apply to 429 (the documentation does not list it either). 502 and 504 were not provoked: the Function URL streams the response, so a function timeout (1 second configured, 1000 ms `Duration` in the log) arrives as 200 with the `Sandbox.Timedout` body (see ADR-024), and 128 MB of memory did not run out for a 49 megapixel `rect`. The 10 second default for 502 and 504 is known from the documentation only. Measured: a `404` and a `422` from the function with `Cache-Control: no-store` were not cached (5 requests within 20 seconds invoked the function 5 times, 3 requests for the 422 invoked it 3 times), so the function's `no-store` is honored with `MinTTL` 0 despite 404 being on the documentation's list. The construct does not configure custom error responses.

The `/{prefix}/*` behavior that serves other files from the bucket keeps the managed `CachingOptimized` policy (S3 objects usually have no `Cache-Control`, the default TTL is one day). The function does not set `Access-Control-Expose-Headers`, so scripts on another origin cannot read `X-Image-Optimizer`.

The native module is built when the package is built (see [Native Module](#native-module)). Without it the function still starts and everything except animated images, crop and padding works.

## Multiple Prefixes and Restricted Viewers

One optimizer can serve several path prefixes. Each `ImageOptimizerPrefix` has its own viewer restriction:

| Field                   | Description                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pathPrefix`            | Path prefix, for example `public` or `private/users`. Must not be empty, contain wildcards or commas        |
| `trustedKeyGroups`      | CloudFront key groups. Viewers need a signed URL or signed cookies for one of them. Default: no restriction |
| `responseHeadersPolicy` | Response headers policy of the behaviors of this prefix                                                     |
| `pendingScanKeyPrefix`  | Key prefix where an upload of this path prefix waits for a malware scan, see [Pending Scan](#pending-scan)  |

```ts
new ImageOptimizer(this, "ImageOptimizer", {
  bucket,
  distribution,
  prefixes: [{ pathPrefix: "public" }, { pathPrefix: "private", trustedKeyGroups: [keyGroup] }],
});
```

Both the image behaviors and the bucket behavior of a restricted prefix require the signature. CloudFront validates it before the viewer-request function runs, and the function drops `Policy`, `Signature`, `Key-Pair-Id` and `Expires` from the cache key, so signed requests share cached images. Equal prefixes and prefixes that are a path prefix of another (`a` and `a/b`) are rejected. The Lambda receives the prefixes as `ASSETS_PREFIXES` (comma separated) and returns 404 for paths outside all of them.

The construct exposes `handler`, `intermediateBucket` and `edgeFunction`.

### Pending Scan

`@beesolve/file-storage` can hold new uploads in `quarantine/{access}/{identifier}` until a malware scan finishes. While the file waits, a request for `public/{identifier}` finds no key. Set `pendingScanKeyPrefix: "quarantine/public"` on the `public` prefix (and `quarantine/private` on `private`) to answer that case: when the key is missing and `{pendingScanKeyPrefix}/{rest of the key}` exists, the function answers `202` with `X-Image-Optimizer: pending-scan`, `Retry-After: 2` and `Cache-Control: no-store`, body `Pending malware scan`. A key that exists in neither place stays a 404. The check costs one extra `HEAD` only for a missing key. `FileStorage` sets this for you when `malwareScan` is on.

The function needs no new permission, `bucket.grantRead` already includes `s3:List*`, which makes S3 answer `NoSuchKey` instead of `AccessDenied` for a missing key. The pending prefix must not equal or lie inside a served path prefix, the construct throws otherwise, and it never gets a behavior. The function receives the mapping as `PENDING_SCAN_PREFIXES` (JSON, only set when a prefix has one). Files that are not JPEG, PNG or WebP never reach the function, CloudFront serves them from the bucket and a pending one is a 403 there, ask your backend instead (`status` of `@beesolve/file-storage`). See ADR-027.

`createImageOptimizerDistribution({ scope, id, bucket, distributionProps? })` returns the `Distribution`. `distributionProps` takes every `DistributionProps` setting except `defaultBehavior`.

## URL Parameters

| Parameter      | Values                                                                                       | Default     | imgix reference                                                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `w`, `h`       | 1 to 8192, output over `maxOutputPixels` answers 400                                         | source size | [w](https://docs.imgix.com/en-US/apis/rendering/size/image-width), [h](https://docs.imgix.com/en-US/apis/rendering/size/image-height)                                                                                     |
| `fit`          | `clip`, `max`, `scale`, `crop`, `fill`, `fillmax`                                            | `clip`      | [fit](https://docs.imgix.com/en-US/apis/rendering/size/fit)                                                                                                                                                               |
| `crop`         | `top`, `bottom`, `left`, `right`, `center`, one per axis, `focalpoint` or `entropy`          | `center`    | [crop](https://docs.imgix.com/en-US/apis/rendering/size/crop)                                                                                                                                                             |
| `fp-x`, `fp-y` | 0 to 1, at most 4 decimals                                                                   | `0.5`       | [fp-x](https://docs.imgix.com/en-US/apis/rendering/focal-point-crop/focal-point-x-position), [fp-y](https://docs.imgix.com/en-US/apis/rendering/focal-point-crop/focal-point-y-position), see [Focal Point](#focal-point) |
| `fp-z`         | 1 to 100, at most 4 decimals                                                                 | `1`         | [fp-z](https://docs.imgix.com/en-US/apis/rendering/focal-point-crop/focal-point-zoom), see [Focal Point](#focal-point)                                                                                                    |
| `bg`           | hex colour, 3, 4, 6 or 8 digits (alpha first)                                                | none        | [bg](https://docs.imgix.com/apis/rendering/fill/background-color)                                                                                                                                                         |
| `dpr`          | 1 to 3                                                                                       | 1           | [dpr](https://docs.imgix.com/en-US/apis/rendering/device-pixel-ratio)                                                                                                                                                     |
| `q`            | 1 to 100                                                                                     | 75          | [q](https://docs.imgix.com/en-US/apis/rendering/format/output-quality)                                                                                                                                                    |
| `fm`           | `webp`, `jpg`, `png`                                                                         | negotiated  | [fm](https://docs.imgix.com/en-US/apis/rendering/format/output-format)                                                                                                                                                    |
| `rect`         | `x,y,w,h`: integers (pixels), decimals (fractions), `full` for `w`/`h`, keywords for `x`/`y` | none        | [rect](https://docs.imgix.com/en-US/apis/rendering/size/source-rectangle-region), fractions, `full` and keywords supported, see [Source Rectangle](#source-rectangle)                                                     |
| `rot`          | 0, 90, 180, 270                                                                              | 0           | [rot](https://docs.imgix.com/en-US/apis/rendering/rotation/rotation)                                                                                                                                                      |
| `flip`         | `h`, `v`, `hv`                                                                               | none        | [flip](https://docs.imgix.com/en-US/apis/rendering/rotation/flip-axis)                                                                                                                                                    |
| `placeholder`  | `1`                                                                                          | none        | own parameter, see below                                                                                                                                                                                                  |
| `original`     | `1`                                                                                          | `0`         | own parameter, see [Serve the Original](#serve-the-original)                                                                                                                                                              |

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

## Entropy Crop

`fit=crop&crop=entropy` anchors the box at the part of the image with the most detail instead of the centre. After the image is scaled to cover the box, the native module splits it into a 16x16 grid, scores every cell by its mean luma gradient (edge density) and takes the centroid of the cell centres weighted by the squared score. The box is centred on that point and clamped like a focal point at `fp-z=1`. A flat image gives the centre. It is a heuristic: busy foliage or texture attracts the box, it does not know what the subject is. Use `crop=focalpoint` with a stored point when the result is wrong.

- Needs `fit=crop` (400 otherwise). It can not be combined with `fp-*` (400) or edge values (400).
- Needs the native module and answers 501 without it. Animated images answer 400, because a point per frame would make the crop jump.
- The point is computed on the scaled image on every uncached request, 2 ms or less up to 6000x4000, see ADR-019.
- Canonical form: `crop=entropy` is kept in the cache key, it does not share an entry with plain `fit=crop`.

## Focal Point

`fit=crop&crop=focalpoint&fp-x=0.3&fp-y=0.2` keeps the box centred on a point you supply, instead of one of the nine edge anchors. `fp-x` and `fp-y` are fractions of the width and height (0 is left or top, 1 is right or bottom, default 0.5). The optimizer never detects the point, a separate service or your editor sets it.

`fp-z` zooms in around the point. It follows imgix: a float from 1 to 100, default 1, and every full step is 100 percent zoom, so `fp-z=2` is 200 percent. The image is scaled to cover the box (as for `fit=crop`), then that scale is multiplied by `fp-z`, and the box is cut out centred on the point. The box is moved as far as needed to stay inside the image, so a point near an edge gives the same result as the nearest position that fits. For a 400x200 original and `w=100&h=100`:

| Query                                          | Result                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------- |
| `crop=focalpoint` (no `fp-*`)                  | the same as `fit=crop` alone (centre), the parameters are dropped       |
| `crop=focalpoint&fp-x=0&fp-y=0`                | top left corner                                                         |
| `crop=focalpoint&fp-x=0.75`                    | window centred at x=300 of the 400 px original (the cover scale is 0.5) |
| `crop=focalpoint&fp-x=0.95`                    | clamped, same as `fp-x=1` (right edge)                                  |
| `crop=focalpoint&fp-z=2`                       | the central 50x50 region of the original, enlarged to 100x100           |
| `fp-x=0.3` without `crop=focalpoint`           | 400, `fp-*` needs `crop=focalpoint`                                     |
| `fit=fill&crop=focalpoint`                     | 400, `crop=focalpoint` needs `fit=crop`                                 |
| `fp-z=0.5`, `fp-z=101`, `fp-x=1.2`, `fp-x=abc` | 400, out of range or not a number                                       |

Rules:

- `fp-x`, `fp-y` and `fp-z` are only valid with `fit=crop` and `crop=focalpoint`. When any of them is present without `crop=focalpoint` the request answers 400 (even at its default value), so a forgotten `crop` is visible instead of silently ignored. `crop=focalpoint` can not be combined with edge values.
- Canonical form: each value is rounded to at most 4 decimals and trailing zeros are dropped (`0.33333` becomes `0.3333`, `0.50` and `.5` become the default). Defaults (`fp-x=0.5`, `fp-y=0.5`, `fp-z=1`) are dropped, and `crop=focalpoint` is dropped when nothing else is left, so it shares a cache entry with plain `fit=crop`. Four decimals are 0.01 percent of the image, finer than one pixel up to 10000 px.
- The zoomed image is scaled in memory before the box is cut. A request whose zoomed image would have more than `maxPixels` pixels answers 400, lower `fp-z` or the box size.
- Size buckets still apply. The bucket must cover the zoomed scale, so a high `fp-z` falls back to a larger bucket or the original.
- Needs the native module and answers 501 without it, like `fit=crop`. Animated images work, every frame is cut at the same window.

## Source Rectangle

`rect=x,y,w,h` cuts a region out of the original first. Every other parameter then works on that region as if it were the whole image: `rot`, `flip`, `w`, `h`, `dpr` and `fit` (including `fit=crop`). The order is source crop (`rect`), rotate, flip, resize, crop (`fit=crop`), pad, background.

`x` and `y` are the top left corner, `w` and `h` the size, in the original after EXIF orientation and before `rot`. Each value is one of:

- an integer without a decimal point: pixels (`rect=10,10,100,100`)
- a number with a decimal point: a fraction of the width (`x`, `w`) or height (`y`, `h`) of the original, `0.5` puts the edge at the centre and `1.0` is the whole size (`rect=0.25,0.25,0.5,0.5`)
- `full` for `w` and `h`: the whole width or height

imgix accepts integers and floats in the same places, but does not say how `1` and `1.0` differ. This package decides by the written form: **a decimal point makes a fraction, a plain integer is pixels**. So `rect=0,0,1,1` is one pixel and `rect=0,0,1.0,1.0` is the whole image. Pixels and fractions can be mixed per value. The decimal point stays in the URL, fractions are rounded to 4 decimals and trailing zeros are trimmed down to one decimal (`0.50` becomes `0.5`, `1.00` becomes `1.0`), `FULL` becomes `full`, integers lose leading zeros. A fraction is turned into pixels against the oriented size of the original with `Math.round(fraction * size)` and then clamped like pixels. For a 400x200 original:

| Request                      | Result                                                                                             |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `rect=100,50,200,100`        | the region as written, 200x100                                                                     |
| `rect=300,100,500,500`       | `w` and `h` are cut to what remains, region `300,100,100,100`                                      |
| `rect=0,0,9999,9999`         | the whole image                                                                                    |
| `rect=400,0,10,10`           | 400, `x` is at the right edge, no pixels remain                                                    |
| `rect=0,200,10,10`           | 400, `y` is at the bottom edge, no pixels remain                                                   |
| `rect=0,0,0,10`              | 400, `w` and `h` must be at least 1 (rejected at the edge)                                         |
| `rect=0.25,0.5,0.5,0.5`      | fractions: region `100,100,200,100`                                                                |
| `rect=100,0.5,full,full`     | mixed, `full` is cut to what remains: region `100,100,300,100`                                     |
| `rect=0,0,1,1`               | one pixel                                                                                          |
| `rect=0,0,1.0,1.0`           | the whole image                                                                                    |
| `rect=1.0,0,0.5,0.5`         | 400, `x` is at the right edge, no pixels remain                                                    |
| `rect=0,0,0.001,0.5`         | 400, rounds to 0 pixels (a fraction below 0.0001 is rejected at the edge)                          |
| `rect=center,middle,200,100` | keywords: region `100,50,200,100`, `center` and `middle` leave half of the free space on each side |
| `rect=right,bottom,100,50`   | region `300,150,100,50`, `right` and `bottom` put the region at the far edge                       |
| `rect=left,top,0.5,0.5`      | region `0,0,200,100`, `left` and `top` are 0                                                       |
| `rect=top,0,5,5`             | 400, `x` takes `left`, `center`, `right`, `y` takes `top`, `middle`, `bottom`                      |

The keywords follow imgix and are resolved against the oriented original and the clamped size of the region: `left` and `top` are 0, `center` and `middle` are `(size - region size) / 2` rounded, `right` and `bottom` are `size - region size`. A region larger than the image is cut to the image first, so every keyword gives 0 then. The keyword stays in the cache key as written (lowercase). Note that `rect=0.5,0.5,0.5,0.5` is not centered, `0.5` puts the left edge at the middle of the image, while `rect=center,middle,0.5,0.5` is.

The rule is: `x` and `y` must lie inside the image, `w` and `h` are cut to the pixels that remain, and a region without pixels answers 400. imgix does not document out-of-range values, so this is this package's own rule. `rect` needs the native module and answers 501 without it. Animated images answer 400.

`rect` uses the size buckets. The scale the output needs is computed from the region, so a small output of a large region (`rect=0,0,6000,5000&w=800` on a 48 megapixel original) is cut from a small intermediate (bucket 1500), and other regions of the same image reuse that copy. A region that needs about the density of the original (`rect=100,100,800,600` without `w`) is cut from the original, never upscaled from a bucket. The region is mapped onto the intermediate with each edge rounded to the nearest pixel of the copy, which moves an edge by at most half a pixel of the output. The output dimensions are the same as when cutting from the original.

## Serve the Original

`original=1` returns the stored bytes unchanged: nothing is sniffed or decoded, the `Content-Type` is the one stored in S3, `maxSourceBytes` and `maxPixels` do not apply, EXIF data stays, and no intermediate is written. It works for any content type under an assets prefix. `original=1` can not be combined with any other parameter, the request answers 400 (`original=0` and values equal to a default are dropped first). `generateUrl` has the matching `original` mutation (`imageUrl(...).original()`), which throws when combined with another mutation.

An empty mutation list is different: it goes through the pipeline and returns WebP when the browser accepts it and the result is smaller, rejects files above `maxSourceBytes` and strips metadata.

The bytes stream through the Lambda. A streamed response is limited to 200 MB, bandwidth is uncapped for the first 6 MB and 2 MBps afterwards, so a 100 MB file takes about 50 seconds. Set `timeout` (default 30 seconds) above the expected transfer time of your largest original, otherwise the response is cut off. There is no redirect to S3 (the bucket is private). Large files that do not need processing can use the extension-based S3 behaviors instead, see ADR-004 in the package docs.

## Differences From imgix

- Only the parameters above are supported. Known imgix parameters that are not supported (`blur`, `fill`, `fill-color`) and `fit` values `min`, `clamp`, `facearea` return 400 instead of a different image. `crop` supports edges, `focalpoint` and `entropy`, not `faces` or `edges` (imgix's edge detection). `crop=entropy` is our own edge-density heuristic, not imgix's algorithm, so the chosen region can differ. `fit=facearea` and `fit=min` stay 400, the optimizer never runs a model. `fp-x`, `fp-y` and `fp-z` need `crop=focalpoint` and `fit=crop` (400 otherwise), and `fp-z` is limited by `maxPixels` (400). Use `bg` instead of `fill-color`, padding is always solid.
- Unknown parameters, for example tracking parameters, are ignored and are not part of the cache key.
- `rect` accepts integers, fractions (decimals) and `full`, with the rule that a decimal point means a fraction. The keywords `left`, `center`, `right` (only for `x`) and `top`, `middle`, `bottom` (only for `y`) are supported with the imgix meaning, on the wrong axis they answer 400. Out-of-range values are clamped as described in [Source Rectangle](#source-rectangle).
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
- Size buckets do not apply, the original is always decoded. `maxAnimationFrames` and `maxAnimationPixels` (frames times pixels per frame, checked from the file header before decoding) bound the memory and time. Measured on a deployed function (2048 MB): 30 frames of 2000x2000 took 1.7 seconds and used 156 MB, a 24 frame 640x360 animation took 0.2 seconds, see [Performance and cost per operation](#performance-and-cost-per-operation).
- GIF output of an opaque animation stores only the changed area of each frame. A GIF with transparency is written as full frames, which can be larger than the input. When nothing is requested that changes the image and re-encoding would make the file larger, the original is returned with `X-Image-Optimizer: passthrough; reason=not-smaller; format=gif`.
- Without the native module, animated images are returned unchanged with `passthrough; reason=unsupported-format`, as before.

## Output Format

Without `fm`, the response is WebP when the request's `Accept` header lists `image/webp`, and the original format otherwise. Browsers list it for `<img>`, `<picture>` and CSS requests. Opening an image URL in the address bar is a document request whose `Accept` does not list `image/webp`, so the original format is returned there. `*/*` alone does not select WebP.

## Response Headers

| Header                   | Value                                                                                                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Cache-Control`          | `public, max-age={cacheTtl}` on images, `no-store` on errors                                                                                                |
| `Vary`                   | `Accept` (not set for `original=1`)                                                                                                                         |
| `X-Content-Type-Options` | `nosniff`                                                                                                                                                   |
| `X-Image-Optimizer`      | `optimized`, `placeholder`, `original`, `passthrough; reason={reason}; format={sniffed}`, or `pending-scan` (status 202, see [Pending Scan](#pending-scan)) |

`reason` is `unsupported-format` (SVG and other formats, or an animation without the native module) or `not-smaller` (see [Animated Images](#animated-images)). `X-Image-Optimizer` is cached with the response. It is absent on errors and on files served from the bucket by the `/{prefix}/*` behavior, so its absence means the optimizer did not process the request.

## Status Codes

| Status | When                                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | Unsupported or invalid parameter, value out of range, path traversal, output over `maxOutputPixels`                                   |
| 202    | The object is missing and its unscanned copy waits under `pendingScanKeyPrefix` (`Retry-After: 2`, never cached)                      |
| 404    | Missing object, path outside the assets prefix                                                                                        |
| 422    | Original over `maxSourceBytes` or `maxPixels` (the body names the limit and the setting), animation over its limits, or not decodable |
| 501    | `fit=crop`, `fit=fill`, `fit=fillmax` or `rect` without the native module                                                             |

## Caching

The CloudFront Function lowercases parameter names, drops unknown parameters and default values, keeps the last value of a duplicated parameter, normalizes numbers and sorts the parameters. `?h=200&w=100`, `?w=100&h=200` and `?W=0100&H=200&utm_source=x&fit=clip` share one cache entry. `Accept` is reduced to `image/webp` or `*/*`, so all browsers that accept WebP share one entry per URL.

## Size Buckets

Requesting many different widths of one large original (`w=201`, `w=202`, ...) would decode the full original for every request. To bound that cost the function first creates a uniformly downscaled copy of the original at the next size bucket above the requested size, stores it in the intermediate bucket, and produces the requested size from that copy. Later requests for any size up to the same bucket read the small copy, and the original is only read for its header. Copies are keyed by the original's ETag, so overwriting an original creates new copies. Expired copies are created again when needed.

The bucket is the smallest one whose copy still has at least the pixel density the output needs, and it is only used when the original is at least `minSourceToBucketRatio` times larger. With `rect` the density is the one of the region (see [Source Rectangle](#source-rectangle)). When no bucket qualifies the original is used, within `maxSourceBytes` and `maxPixels`. Larger default buckets (up to 5000) were measured and not added: for large outputs the WebP copy decodes as slowly as the JPEG original, so they saved nothing (ADR-025 in the package docs).

## Performance and cost per operation

The cost of an operation is paid by the **first request for a URL** only. CloudFront then serves the response from its cache with `Cache-Control: max-age={cacheTtl}`, without invoking the Lambda. A cache hit took 25 to 35 ms from a client near the origin (170 to 200 ms from a distant one) in the measurements below, the same as a tiny static object. Every distinct query string is its own cache entry and its own miss, so `entropy` and `crop` variants, extra widths and extra qualities multiply the number of Lambda invocations. Every CloudFront edge location has its own cache (the first request per location is a miss, origin shield is not used). Intermediates make later sizes of the same image cheaper: the first request that needs a size bucket decodes the original once and stores the copy.

Measured on 2026-12-03 on the sample stack (`eu-central-1`, arm64, 2048 MB, 30 second timeout, default buckets), Lambda `Duration` of a cache miss on a warm instance with the intermediate present, 10 samples per row (fewer for the heavy rows), 4032x3024 JPEG (3.4 MB) unless noted. Indicative, not a benchmark:

| Operation                                       | Lambda ms  | Compared with `w=800` |
| ----------------------------------------------- | ---------- | --------------------- |
| `w=400` (bucket 500)                            | 89         | 0.5x                  |
| `w=800`, `fit`, `dpr`, `flip`, `fm`, `q`        | 100 to 200 | 1x                    |
| `w=2400` (bucket 2500)                          | 907        | 5x                    |
| `w=3200`, no bucket serves it                   | 1268       | 7x                    |
| `placeholder=1`, small `bg` flatten             | 70         | 0.4x                  |
| `fit=crop`, edge anchor, focal point, `entropy` | 150 to 170 | 1x                    |
| focal point with `fp-z=2`                       | 332        | 1.8x                  |
| `fit=fill`, `fit=fillmax`                       | 290        | 1.6x                  |
| `rect` with a resize (bucket, 12 to 48 MP)      | 104 to 227 | 0.6 to 1.3x           |
| `rect` 800x600 at original density (12 MP)      | 307        | 1.7x                  |
| `rect` half of a 12 MP photo, no resize         | 640 to 660 | 3.6x                  |
| `rect` 5000x4000 (24 MP original)               | 2550       | 14x                   |
| `original=1`, 3 to 6 MB                         | 100 to 170 | 0.6 to 0.9x           |
| animation 640x360, 24 frames                    | 180 to 200 | 1x                    |
| animation 2000x2000, 30 frames                  | 1659       | 9x                    |

- `crop=entropy` adds nothing measurable on top of `fit=crop` (165 against 169 ms).
- `rect` costs about what a resize to the same output size costs. The `rect` rows were measured after ADR-025 (run `mx7tymxo`, the rest of the table is from the earlier run). Before it, every `rect` miss decoded the original and compressed it to PNG, 2.7 to 7.5 seconds, and a whole 48 megapixel picture as `rect` timed out.
- Large WebP outputs are slow because of libwebp, not of `rect`: above a size that depends on quality and content (about 38 megapixels for the sample photo at quality 63, 25 megapixels at quality 90) libwebp restarts its encoder pass until the 512 KB mode partition fits, and the encode takes 3 to 4 times longer per pixel (20 seconds for 40 megapixels at quality 63, the host is 4 times faster, so it does not show there). The default `maxOutputPixels` of 25 million keeps every output at or below 15 seconds (2.0 seconds for 12 megapixels, 3.4 seconds for 25 megapixels at quality 78 to 80 on the sample stack). Outputs of 40 megapixels and more are encoded with libwebp's `partition_limit` set from the pixel count, which runs one pass: 48 megapixels took 6.2 to 6.9 seconds, 67 megapixels 8 to 9 seconds (1.0 to 1.4 GB of memory) on the sample stack with a raised limit, against 17 to 19 seconds before. Between 25 and 40 megapixels a raised limit can still hit the restarts (10 to 20 seconds at quality 63 and above). `fm=jpg` is not affected (0.95 seconds for 48 megapixels). More memory does not help (3008 MB is as slow as 2048 MB, libwebp encodes on one thread), 1024 MB is 1.5 times slower. See ADR-026.
- `original=1` is not decoded, so its Lambda time is small, but the bytes stream through the Lambda on a miss. 20 MB took 0.4 seconds and 100 MB 18 seconds. AWS documents 2 MBps after the first 6 MB for streamed responses, plan `timeout` with that unless you measured your account.
- A request that no size bucket serves costs 7 to 14 times a bucketed resize.
- Creating an intermediate adds 200 ms (bucket 500) to 1.5 seconds (bucket 3000 of a 48 megapixel original) to the first request for an image.
- A new Lambda instance reported 117 ms of `Init Duration` at the median. The client waited about 0.9 seconds longer than on a warm instance.
- The measured time to the last byte of a miss was the Lambda time plus about 0.7 seconds of network from a client far from the origin region, a hit was 170 to 200 ms.

Recommended practices: use a fixed set of 4 to 6 widths and prefer the bucket widths, warm important URLs once after publishing, keep `maxOutputPixels` at its default unless you need very large outputs (then raise `timeout` with it), set `reservedConcurrentExecutions`, and use `keepActive`. The default 2048 MB held every measured request (the highest instance high-water mark was 745 MB). A function that exceeds `timeout` answers HTTP 200 with a JSON error body and no `Cache-Control`. CloudFront does not cache it (see [Cache behavior](#cache-behavior)), but every retry runs into the timeout again, so keep requests well inside it. The full table, the method and the caveats are in [Estimate the cost of each operation](./docs/how-to/performance.md).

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

`baseUrl`, `assetsPathPrefix`, `path` and `mutations` are required, pass `mutations: []` for the unmodified original. `source` is optional, see [Chains With `rect`](#chains-with-rect). Each mutation is one variant of the `Mutation` union. Without a `rect` there is at most one per group, in any order:

| Group       | Mutations                                                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| rect        | `rect` (`x`, `y`, `width`, `height`, pixels) or `rectFraction` (fractions, `"full"`), see [Chains With `rect`](#chains-with-rect)                                                                                                           |
| size        | `fitBox` (`width`, `height`, `enlarge`), `fitWidth` (`width`, `enlarge`), `fitHeight` (`height`, `enlarge`), `stretch` (`width`, `height`), `coverBox` (`width`, `height`, `position`), `padBox` (`width`, `height`, `enlarge`, `position`) |
| pixel ratio | `pixelRatio` (`ratio` 1 to 3), needs a size mutation                                                                                                                                                                                        |
| rotation    | `rotate` (`degrees` 90, 180 or 270)                                                                                                                                                                                                         |
| flip        | `flip` (`direction` `horizontal`, `vertical` or `both`)                                                                                                                                                                                     |
| background  | `background` (`color`, hex with 3, 4, 6 or 8 digits and no `#`, alpha first)                                                                                                                                                                |
| output      | `toWebp` (`quality?`), `toJpeg` (`quality?`), `toPng`, `auto` (`quality?`), `placeholder`, `original` (alone)                                                                                                                               |

`enlarge: false` maps to `fit=max`, `enlarge: true` to `fit=clip`, `stretch` to `fit=scale`, `coverBox` to `fit=crop` and `padBox` to `fit=fill` (`enlarge: true`) or `fit=fillmax`. `position` is one of `center`, `top`, `bottom`, `left`, `right`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight` (exported as `positions`). `coverBox` also accepts `"entropy"` (writes `crop=entropy`, export `EntropyPosition`) and a focal point, `position: { x: 0.3, y: 0.2, zoom: 2 }` (`zoom` optional, 1 to 100), which writes `crop=focalpoint&fp-x=0.3&fp-y=0.2&fp-z=2` with at most 4 decimals. Values outside the ranges throw, the default zoom is not written. New export: `FocalPoint`. `quality` defaults to 75. Default values are not written into the URL. Invalid combinations fail to compile where the types can express them; two mutations of one group, a `pixelRatio` without a size, and out-of-range numbers throw an `Error` that names the mutation.

### Chains With `rect`

An array that contains a `rect` is a chain: the mutations are applied in array order, and the coordinates of each `rect` are pixels of the image as it is at that point. `generateUrl` computes the chain into one canonical URL, so the optimizer touches the pixels once and never sees the chain. Arrays without `rect` behave exactly as before (a regression test compares every combination of one mutation per group with the output recorded before chains existed).

```ts
import { generateUrl, imageUrl } from "@beesolve/image-optimizer";

const props = {
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "photos/cat.jpg",
  source: { width: 1000, height: 1000 },
};

const fromArray = generateUrl({
  ...props,
  mutations: [
    { type: "fitBox", width: 500, height: 500, enlarge: true },
    { type: "rect", x: 0, y: 100, width: 500, height: 300 },
    { type: "fitBox", width: 250, height: 150, enlarge: false },
  ],
});

const fromBuilder = imageUrl(props)
  .fitBox({ width: 500, height: 500, enlarge: true })
  .rect({ x: 0, y: 100, width: 500, height: 300 })
  .fitBox({ width: 250, height: 150, enlarge: false })
  .url();
// both: https://cdn.example.com/assets/photos/cat.jpg?h=150&rect=0,200,1000,600&w=250
```

`imageUrl` is a fluent builder over the same array: every method takes the props of the mutation without `type` and returns a new builder, `.mutations()` returns the array and `.url()` calls `generateUrl`.

- `source` (`{ width, height }`, the original after EXIF orientation) is required when a size mutation comes before a `rect`, because the `rect` is mapped back to pixels of the original. Without it `generateUrl` throws and names the mutation. A chain that starts with `rect` needs no `source`.
- A size mutation can repeat only with a `rect` between two of them. Two size mutations without a `rect` throw.
- Mapped coordinates are rounded to whole pixels (each edge separately), so the result can differ by one pixel from editing the image step by step. A final size that is derived from the chain (`enlarge: false` after a resize, or a chain that ends in `rect`) is written as explicit `w` and `h`, which the optimizer fits with the usual rounding.
- `enlarge: false` after a resize limits the size to the size at that point of the chain (500x300 in the example), not to the original.
- `rotate` and `flip` must come after every `rect` and before the size mutation, because the optimizer cuts, rotates, flips and then resizes. Other positions throw.
- `pixelRatio` must come after the last size mutation and multiplies the final size. With `enlarge: false` after a resize and a `rect` it throws.
- `coverBox` and `padBox` can only come after the last `rect`. `padBox` with `enlarge: false` after a resize and a `rect` throws.
- `rect` values are clamped like the `rect` parameter: `x` and `y` must lie inside the image, `width` and `height` are cut to what remains.

#### Fractions: `rectFraction`

`{ type: "rectFraction", x, y, width, height }` (builder: `.rectFraction({...})`) takes fractions of the image at that point of the chain (`0.5` is the middle, `1` the whole size, `width` and `height` may be `"full"`). The existing `rect` mutation keeps its pixel meaning, so no existing URL changes. The URL carries the fractions as written (`rect=0.25,0.25,0.5,0.5`, always with a decimal point, 4 decimals trimmed). `x` and `y` must be from 0 up to but not including 1, `width` and `height` from 0.0001 to 999.

A resize scales each axis and keeps fractions, so a single `rectFraction` is the same fraction of the original even after `fitBox`, `fitWidth`, `fitHeight` or `stretch`. That is why it needs no `source`:

```ts
imageUrl({ baseUrl, assetsPathPrefix, path })
  .fitBox({ width: 500, height: 500, enlarge: true })
  .rectFraction({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 })
  .fitBox({ width: 250, height: 150, enlarge: true })
  .url();
// https://cdn.example.com/assets/photos/cat.jpg?h=150&rect=0.25,0.25,0.5,0.5&w=250
```

- Without `source`, a size mutation before the `rectFraction` needs a size mutation after it that does not use `enlarge: false`, because the size of the result (or the limit of `enlarge: false`) depends on the size of the original. Otherwise `generateUrl` throws and asks for `source`. With `source` the canvas is known: the size is written as `w` and `h`, and `enlarge: false` is resolved against the canvas like for `rect`.
- `coverBox` and `padBox` before a `rectFraction` throw, they crop or pad the canvas, so the fraction would not match the original.
- A second `rect` or `rectFraction` in the chain needs `source`, because pixels and fractions of different canvases can not be combined without sizes. All fractions are then resolved to pixels of the original (with rounding), like a pixel `rect`.

## Native Module

Animated images, `crop`, padding and `bg` need a native module (`dist/handler/native.node`, 1.4 MB, built from `native/`). It also encodes WebP outputs of 40 megapixels and more (only reachable with a raised `maxOutputPixels`), see [Performance and cost per operation](#performance-and-cost-per-operation). It only runs on the Bun Lambda runtime (Linux arm64), so the published package ships the binary, and `bun run build` in this repository builds it:

- With Docker, `build.ts` builds it for linux/arm64 on Amazon Linux 2023 (the Lambda base image, so the glibc version matches). The first build downloads the Rust toolchain and takes a few minutes, later builds use the Docker cache.
- With `IMAGE_OPTIMIZER_NATIVE_BINARY=/path/to/native.node` a prebuilt binary is copied instead (CI does this).
- With `IMAGE_OPTIMIZER_NATIVE=skip`, or without Docker, the module is left out and the function falls back to passing animations through. `IMAGE_OPTIMIZER_NATIVE=require` fails the build instead.
- For local tests, `cargo build --release` in `native/` builds a host library that `tests/native.test.ts` and `tests/pipelineNative.test.ts` use. The tests skip when there is none.

## Limits

- `w`, `h`: 1 to 8192, `dpr`: 1 to 3, `q`: 1 to 100
- Output pixels: `maxOutputPixels` (default 25 million, width times height of the response), 400 above it. Originals: `maxPixels` and `maxSourceBytes` (422)
- Animated images: `maxAnimationFrames` and `maxAnimationPixels`, see above
- The optimizer does not sign URLs itself. Anyone who knows the distribution can request any supported transformation of any object under an unrestricted prefix. Restrict a prefix with `trustedKeyGroups` to require CloudFront signed URLs or cookies

## Local Images

`localImages: {}` adds a dev variant of the image optimizer Lambda and a `/_local/*` behavior, so a deployed development stack can resize files from a folder on your machine, served by the CLI `@beesolve/image-optimizer-local`. It is for development stacks only, `cdk synth` prints a warning. `optimizer.grantClient(grantee)` grants the CLI its IAM permissions. See [Test images from your machine](./docs/how-to/test-local-images.md).

Pair with `@beesolve/file-storage` for user uploads: it adds presigned uploads and signed URLs for private files on top of this construct.

See [DOCS.md](./DOCS.md) for how-to guides.
