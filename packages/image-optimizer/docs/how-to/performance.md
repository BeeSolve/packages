# How to: Estimate the cost of each operation

> Measured on the deployed sample stack: https://github.com/BeeSolve/packages/tree/main/packages/samples/imageOptimizer. Raw findings and method: ADR-022 in the package docs on GitHub.

## Prerequisites

- An `ImageOptimizer` distribution, see [Getting Started](./getting-started.md)

## Steps

### 1. Know when the cost is paid

Everything below is paid **once per URL and CloudFront edge location**. The first request for a URL is a cache miss. CloudFront invokes the Lambda, the Lambda reads the original (or an intermediate copy), processes it and streams the result, and CloudFront stores it. Every later request for the same URL is a cache hit, served from the edge with `Cache-Control: max-age={cacheTtl}` (one year by default, only responses with this header are cached) and no Lambda invocation. A cached response of 100 KB took 170 to 180 ms in the measurements, the same as a 117 byte object from the same distribution (166 ms), so a hit costs a network round trip and nothing else.

What this means for planning:

- **Every distinct query string is a separate miss.** `w=400`, `w=401`, `w=400&q=80` and `w=400&fm=jpg` are four cache entries and four Lambda invocations. A crop with `crop=entropy`, the same crop with `crop=top`, and the same crop with a focal point are three. The edge function canonicalizes the query (order, case, defaults, unknown parameters), so URLs that mean the same thing share one entry, but different values never do.
- **Every CloudFront edge location has its own cache.** The first viewer at each location is a miss even if another location has the image already. The image optimizer does not use CloudFront origin shield, so a popular image can cause one Lambda invocation per location that serves it.
- **Different `Accept` classes are separate entries.** A browser that accepts WebP and one that does not get different cache entries of the same URL.
- **Intermediates make later sizes of the same image cheaper**, not the same size. The first request for an image at a size bucket decodes the whole original and stores a downscaled copy in the intermediate bucket. Every later request for any size that fits that bucket starts from the copy. See the table below for the difference.

### 2. Read the table

Measured on 2026-12-03 in `eu-central-1` against the sample stack (Lambda arm64, 2048 MB, 30 second timeout, default size buckets, `cacheTtl` one year). "Lambda ms" is the median `Duration` of the Lambda `REPORT` line of a request that found a warm instance and an existing intermediate. `x w=800` is that duration divided by the duration of `w=800` (180 ms). "First request" is the time to the last byte of a cache miss, "Cached request" of a cache hit, both measured from a client that was far from the origin (see the caveat below). Photos are the sample photos: 4032x3024 JPEG (3.4 MB) unless noted, a 5712x4284 JPEG (4.2 MB, the largest sample photo), and synthetic files for the very large cases. 10 samples per row (5 for the heavy rows, 3 for `w=7000`). All numbers are indicative.

| Operation                                               | Query                                                             | Lambda ms | x w=800 | First request, ms | Cached request, ms | Response  |
| ------------------------------------------------------- | ----------------------------------------------------------------- | --------- | ------- | ----------------- | ------------------ | --------- |
| Plain resize                                            | w=400 (bucket 500)                                                | 89        | 0.5     | 948               | 172                | 27.7 KB   |
|                                                         | w=800 WebP (bucket 1000)                                          | 180       | 1.0     | 1229              | 176                | 96.4 KB   |
|                                                         | w=1200 (bucket 1500)                                              | 301       | 1.7     | 1564              | 182                | 204.3 KB  |
|                                                         | w=2400 (bucket 2500)                                              | 907       | 5.0     | 2419              | 190                | 552.3 KB  |
|                                                         | w=3200, no bucket fits                                            | 1268      | 7.0     | 2816              | 198                | 762.4 KB  |
|                                                         | w=2900 on the 5712x4284 photo (bucket 3000)                       | 1112      | 6.2     | 2640              | 186                | 466.7 KB  |
|                                                         | w=5000 on the 5712x4284 photo, no bucket                          | 2578      | 14      | 4287              | 202                | 972.0 KB  |
| fit                                                     | fit=clip, 800x800 box                                             | 172       | 1.0     | 1224              | 176                | 96.4 KB   |
|                                                         | fit=max, 800x800 box                                              | 162       | 0.9     | 1227              | 175                | 96.4 KB   |
|                                                         | fit=scale, 800x800 box (stretch)                                  | 240       | 1.3     | 1435              | 178                | 130.9 KB  |
| dpr                                                     | w=400&dpr=2                                                       | 174       | 1.0     | 1228              | 176                | 96.4 KB   |
| Orientation                                             | rot=90&w=800                                                      | 289       | 1.6     | 1490              | 178                | 168.4 KB  |
|                                                         | flip=h&w=800                                                      | 178       | 1.0     | 1230              | 175                | 96.2 KB   |
| Format                                                  | fm=jpg&w=800                                                      | 107       | 0.6     | 1297              | 178                | 99.1 KB   |
|                                                         | fm=png&w=800                                                      | 179       | 1.0     | 1879              | 201                | 1013.8 KB |
| placeholder                                             | placeholder=1&w=400                                               | 71        | 0.4     | 758               | 170                | 1.8 KB    |
| Background                                              | bg=ffffff&fm=jpg on a 640x360 PNG with alpha                      | 67        | 0.4     | 757               | 171                | 3.4 KB    |
|                                                         | bg=ffffff&fm=jpg&w=1200 on a 4000x3000 PNG with alpha (synthetic) | 180       | 1.0     | 1034              | 172                | 22.0 KB   |
| Crop                                                    | fit=crop 400x400, centered                                        | 169       | 0.9     | 1027              | 173                | 35.2 KB   |
|                                                         | fit=crop&crop=top,left                                            | 161       | 0.9     | 1026              | 173                | 33.9 KB   |
|                                                         | crop=focalpoint&fp-x=0.3&fp-y=0.4                                 | 165       | 0.9     | 1030              | 173                | 33.9 KB   |
|                                                         | crop=focalpoint&fp-x=0.3&fp-y=0.4&fp-z=2                          | 332       | 1.8     | 1192              | 173                | 28.9 KB   |
|                                                         | crop=entropy                                                      | 165       | 0.9     | 1047              | 173                | 36.1 KB   |
|                                                         | crop=entropy on the 5712x4284 photo                               | 151       | 0.8     | 1010              | 172                | 17.6 KB   |
| Pad                                                     | fit=fill&bg=ffffff, 800x800 box                                   | 288       | 1.6     | 1324              | 175                | 90.3 KB   |
|                                                         | fit=fillmax&fm=png, 800x800 box                                   | 286       | 1.6     | 1999              | 201                | 1016.1 KB |
| rect                                                    | rect=100,100,800,600 (small region)                               | 2953      | 16      | 3693              | 173                | 27.7 KB   |
|                                                         | rect=1000,500,2000,1500&w=400                                     | 2933      | 16      | 3804              | 172                | 22.1 KB   |
|                                                         | rect=0.25,0.25,0.5,0.5 (fractions)                                | 3147      | 17      | 4507              | 181                | 217.8 KB  |
|                                                         | rect=0.25,0.25,0.5,0.5&w=400                                      | 2712      | 15      | 3584              | 172                | 21.9 KB   |
|                                                         | rect=center,middle,0.5,0.5 (keywords)                             | 3361      | 19      | 4737              | 181                | 217.8 KB  |
|                                                         | rect=0,0,5000,4000 on the 5712x4284 photo                         | 7435      | 41      | 9142              | 200                | 847.7 KB  |
|                                                         | rect=0,0,5000,4000&w=800 on the 5712x4284 photo                   | 5598      | 31      | 6642              | 174                | 46.7 KB   |
| original                                                | original=1, 646 byte GIF                                          | 38        | 0.2     | 728               | 170                | 646 B     |
|                                                         | original=1, 3.4 MB JPEG                                           | 104       | 0.6     | 2003              | 267                | 3.3 MB    |
|                                                         | original=1, 4.2 MB JPEG (largest photo)                           | 131       | 0.7     | 2057              | 293                | 4.0 MB    |
|                                                         | original=1, 6.4 MB JPEG                                           | 171       | 0.9     | 2277              | 412                | 6.1 MB    |
|                                                         | original=1, 20 MB file                                            | 396       | 2.2     | 2829              | 1028               | 20.0 MB   |
| Animation                                               | 160x120, 12 frames, w=80, GIF                                     | 70        | 0.4     | 763               | 172                | 9.2 KB    |
|                                                         | 160x120, 12 frames, w=80, WebP                                    | 72        | 0.4     | 764               | 173                | 9.7 KB    |
|                                                         | 640x360, 24 frames, w=320, GIF                                    | 182       | 1.0     | 1211              | 174                | 44.6 KB   |
|                                                         | 640x360, 24 frames, w=320, WebP                                   | 197       | 1.1     | 1222              | 173                | 44.7 KB   |
|                                                         | 2000x2000, 30 frames, w=500, GIF (synthetic)                      | 1659      | 9.2     | 2862              | 177                | 149.5 KB  |
| Very large source (8000x6000, 48 MP, 6.4 MB, synthetic) | w=400 (bucket 500)                                                | 92        | 0.5     | 967               | 172                | 28.9 KB   |
|                                                         | w=3000 (bucket 3000)                                              | 1075      | 6.0     | 2596              | 200                | 711.0 KB  |
|                                                         | w=7000, no bucket                                                 | 4358      | 24      | 6100              | 244                | 1.7 MB    |
|                                                         | rect=0,0,6000,5000&w=800                                          | 10379     | 58      | 11598             | 175                | 99.8 KB   |

The first-request column includes about 0.7 seconds that the Lambda `Duration` does not: from this client, a miss pays two long-distance hops (client to edge location, edge location to the origin region and back) and the CloudFront to Function URL handshake. Hits pay only the first hop. Close to the origin region both columns shrink by roughly that amount, and the Lambda column does not change at all. Use the Lambda column to compare operations and to estimate Lambda cost (Lambda bills duration times memory).

### 3. Rules of thumb

- **Resize cost grows with the output size and the size bucket.** `w=400` costs about half of `w=800`, `w=2400` about 5 times. A request that no bucket serves (`w=3200` on the 4032 pixel photo, `w=5000` on the 5712 pixel photo) decodes the whole original every time and costs 7 to 14 times `w=800`. Keep requested sizes at or below the largest bucket that is at least 1.5 times smaller than your originals.
- **`fit`, `dpr`, `flip`, `fm=jpg`, `fm=png`, `fm=webp` and `q` are free** next to the resize (within about 20 ms of the same-size plain resize). PNG output is 10 times larger than WebP, which costs transfer time on a miss, not Lambda time. `rot=90` adds about 100 ms.
- **`placeholder=1` and small `bg` flattens are the cheapest** (about 70 ms). Flattening a transparent 4000x3000 PNG to JPEG at 1200 pixels costs the same as a plain resize (180 ms).
- **`fit=crop`, edge anchors, focal points and `crop=entropy` cost the same as a resize of the same size.** `crop=entropy` added nothing measurable on top of a centered crop (165 against 169 ms). A focal point with `fp-z=2` took twice as long (330 ms) because the zoomed image is larger before the box is cut. `fit=fill` and `fit=fillmax` add about 100 ms for composing the padding.
- **`rect` skips size buckets and decodes the whole original on every cache miss.** An 800x600 region of a 12 megapixel photo cost 2.9 seconds of Lambda time, 16 times a plain resize, and the cost hardly depends on the size of the region or on a following resize. On the 24 megapixel photo, a 5000x4000 region took 7.4 seconds. On a 48 megapixel original the whole picture as `rect` took 28 to 30 seconds, which is the default timeout. Use `rect` for a limited set of URLs (crops chosen by editors, stored once), not for URLs that vary per view.
- **`original=1` costs almost nothing in Lambda time** (40 ms for a tiny file, 100 to 170 ms for 3 to 6 MB, 0.4 seconds for 20 MB, 18 seconds for 100 MB) because the bytes are not decoded, but they stream through the Lambda and through CloudFront on every miss, so the first request for a large file is bound by transfer time and the function `timeout`. AWS documents 2 MBps after the first 6 MB for streamed responses. The measured 100 MB file finished within 18 seconds, about 5 MBps, which is faster, but plan `timeout` with the documented rate unless you measured your own account. A cache hit of the 100 MB file still took 2.9 seconds to download.
- **Animations scale with frames times pixels per frame.** A 24 frame 640x360 animation took 180 to 200 ms, about a resize. 30 frames of 2000x2000 (120 million frame pixels) took 1.7 seconds and 156 MB, about 14 ms per million frame pixels. At that rate the default `maxAnimationPixels` of 300 million would take about 4 seconds (extrapolated, not measured). Size buckets do not apply, so every miss decodes every frame. Per pixel they are far cheaper than `rect`.
- **A 48 megapixel original costs the same as a small one while a bucket serves the request** (`w=400`: 92 ms) and much more when none does (`w=7000`: 4.4 seconds, `rect`: 10 to 30 seconds).

### 4. Know the first request of an image

Creating an intermediate happens once per image and bucket, on the first request that needs it. The same URL measured on a fresh copy of the photo each time (new key, so no intermediate exists), compared with a request for the same size of an image whose intermediate already exists:

| Query                  | Photo     | Lambda ms with intermediate | Lambda ms first request | Added by creating the intermediate |
| ---------------------- | --------- | --------------------------- | ----------------------- | ---------------------------------- |
| `w=400` (bucket 500)   | 4032x3024 | 89                          | 289                     | 200                                |
| `w=1200` (bucket 1500) | 4032x3024 | 301                         | 892                     | 591                                |
| `w=2400` (bucket 2500) | 4032x3024 | 907                         | 2042                    | 1135                               |
| `w=2900` (bucket 3000) | 5712x4284 | 1112                        | 2547                    | 1435                               |
| `w=400` (bucket 500)   | 8000x6000 | 92                          | 419                     | 327                                |
| `w=3000` (bucket 3000) | 8000x6000 | 1075                        | 2576                    | 1501                               |

The 500 bucket copy of the sample photo is 106 KB, the 3000 copy of the 8000x6000 file 2.4 MB. Copies expire after `intermediateRetentionDays` (180).

### 5. Know the cold start

A new Lambda instance reported an `Init Duration` of 117 ms at the median (86 to 232 ms, 47 instances). The client waited about 0.9 seconds longer than for a warm instance (median of the same URLs on a warm instance, range 0.6 to 1.4 seconds), and one request after 30 minutes without traffic took 1.7 seconds against 1.1 seconds for the next two. Cold starts happen when traffic needs more concurrent instances than are warm, not on every miss.

### 6. Follow these practices

- **Use a fixed set of sizes.** Pick 4 to 6 widths (for example 400, 800, 1200, 1600) and build every URL from them with `generateUrl`. Arbitrary widths multiply misses. `srcset` is the natural place for it, see [Generate URLs](./generate-urls.md).
- **Prefer standard widths at or below a size bucket** (500, 1000, 1500, 2000, 2500, 3000), so that the widths of one image share intermediates. A width right above a bucket falls into the next one.
- **Choose one crop mode per use.** `crop=entropy` costs nothing extra, but each crop variant of an image is another miss and another cache entry.
- **Warm important URLs.** Request the URLs of a new hero image once after publishing (a script in your deploy or upload hook), so that visitors get hits. Do it per edge location that matters if the first visitor's latency matters. A request from one location warms only that location.
- **Set `reservedConcurrentExecutions`** so that a flood of distinct URLs can not use the account's Lambda concurrency. Misses over the cap fail with a throttling error, hits are unaffected.
- **Use `keepActive`** (`LambdaKeepActive`) so that an unused function does not become inactive. It does not keep instances warm, see the cold start above.
- **Raise `timeout` for large `rect` and `original=1` requests**, or lower `maxPixels` so that no original can take longer than the timeout (see the pitfalls).
- **Memory:** the heaviest measured request used 745 MB (a full 48 megapixel `rect`), a 6000x5000 `rect` resized to 800 pixels 592 MB, a 30 frame 2000x2000 animation 156 MB, everything else below 400 MB. The default 2048 MB is generous. Lambda gives CPU in proportion to memory, so lowering `memorySize` slows processing, which was not measured. Do not lower it for large originals.

## Common Pitfalls

- **A timeout is cached for `failureCacheTtl` (5 minutes), then it repeats.** When the function exceeds `timeout`, the Function URL answers HTTP 200 with the body `{"errorType":"Sandbox.Timedout",...}`, `Content-Type: application/octet-stream` and no `Cache-Control`. The cache policy `DefaultTTL` is `failureCacheTtl` (ADR-024), so CloudFront stores it: repeats within 5 minutes are `x-cache: Hit from cloudfront` with an `age` header and take tens of milliseconds (measured: 30.2 seconds for the timeout, 38 to 89 ms for 11 repeats up to `age: 276`, a fresh invocation after 300 seconds). Afterwards the next request invokes the function again and pays the full timeout again if the URL is still too heavy. Two limits: the entry is per URL (cache key) and edge location, so it does not protect against many distinct URLs (use `reservedConcurrentExecutions`, and AWS WAF rate-based rules per client), and a transient timeout (cold start, load spike) of a healthy URL is served for the same 5 minutes (in the measurement the retry after expiry succeeded in 27.8 seconds, the first request had timed out at 30.2 seconds, so a URL that close to the timeout flips between both outcomes). Lower `failureCacheTtl` or set `Duration.seconds(0)` if that is the larger risk. Keep requests well inside the timeout. The `X-Image-Optimizer` header is absent on such a response. Distributions deployed before ADR-023 cached it for `cacheTtl` (a year) until updated.
- **`rect` on a large original is slow on every miss.** Skipping the size buckets is deliberate (ADR-015), the cost is the whole decode, see the table. `maxPixels` (default 50 million) allows originals for which the full-size `rect` approaches the 30 second timeout.
- **Many sizes of one image are not free.** Each size is a miss. The intermediates only bound the decode cost of each miss.
- **Absolute numbers depend on where you are.** Compare operations with the Lambda column, not with the time to last byte of one client.

## See Also

- [Generate URLs](./generate-urls.md)
- [Crop, pad and animations](./crop-pad-and-animations.md)
- [README](../../README.md) - construct props and limits
