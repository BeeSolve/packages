# ADR-025: `rect` on Size Buckets and Uncompressed PNG Transport

## Status

Accepted. Supersedes the "Size buckets are skipped for `rect` requests" decision of ADR-015 and the PNG compression setting of ADR-012. The WebP slowdown on Lambda that this ADR measured for outputs above about 40 megapixels ("WebP slowdown on Lambda") is explained by ADR-026, which also adds a cap on the size of the output (not of the original, which is what section 4 rejects), the configurable `maxOutputPixels` with a default of 25 million pixels.

## Context

ADR-015 cut every `rect` region from the decoded original and skipped the size buckets of ADR-003. ADR-022 measured the result: a `rect` miss cost 15 to 41 times a plain resize (2.7 seconds for an 800x600 region of a 12 megapixel photo, 7.5 seconds for 5000x4000 of the 24 megapixel photo), the cost hardly depended on the region size, and a `rect` over the whole of a 48 megapixel original ran into the 30 second timeout.

The proposal to fix it had three parts:

1. Use the size buckets for `rect` too.
2. Cap the largest handled size at about 5000x5000 (25 megapixels).
3. Never use the original for a mutation, only for `original=1`.

This ADR records where the time went, what was changed, and why parts 2 and 3 were not adopted.

## Decision

- **Transport.** Stills travel to the native module as stored PNG (`Bun.Image#png({ compressionLevel: 0 })`) and come back as stored PNG (`png::Compression::NoCompression`, which also turns the row filter off). This applies to every `compose` call: `rect`, `fit=crop`, `fit=fill`, `fit=fillmax` and the alpha flatten.
- **Buckets for `rect`.** `geometry.requiredScale` is computed from the region (ADR-015 already did that), so `selectBucket` gets the scale the region needs and the dimensions of the whole oriented original. It returns the smallest bucket whose copy still has at least that density, with the same `minSourceToBucketRatio` rule as plain requests. The clamped region (pixels, fractions and keywords are all resolved by `clampRect` in oriented original coordinates) is mapped onto the copy by `scaleRect`: each edge is rounded to the nearest pixel of the copy, the start stays at least one pixel inside, the end at most at the edge, and each side keeps at least one pixel. The final resize targets the exact output size from `computeGeometry`, so output dimensions are unchanged.
- **When no bucket covers the scale**, the region is cut from the original, as before. This is the case for a tight region at or near original density (for example `rect=100,100,800,600` without `w`). The original is bounded by the existing `maxSourceBytes` (50 MiB) and `maxPixels` (50 million) limits.
- **A region equal to the whole input** (for example `rect=0,0,8000,6000` on an 8000x6000 original) skips the native crop.
- **No new cap.** `maxPixels` stays at 50 million and the default size buckets stay at 500 to 3000.
- The 422 messages now name the limit and the setting: `Image has more than 50000000 pixels, the limit set by maxPixels` and `Image is larger than 52428800 bytes, the limit set by maxSourceBytes`.
- `original=1` is unchanged (streams the stored bytes, no limits).

## Rationale

### 1. Profile: the PNG compression was the cost

Host profile (Apple M4 Pro, host build of the native module), each step timed separately, the old pipeline (Bun `png()` at the default zlib level, native output `Compression::Fast`):

| Case                                        | Decode + PNG encode | Native compose | PNG decode + resize + WebP | Total ms |
| ------------------------------------------- | ------------------- | -------------- | -------------------------- | -------- |
| 12 MP, `rect=100,100,800,600`               | 1130                | 89             | 27                         | 1246     |
| 12 MP, `rect=1000,500,2000,1500&w=400`      | 1135                | 99             | 42                         | 1275     |
| 24 MP, `rect=0,0,5000,4000`                 | 2111                | 250            | 927                        | 3288     |
| 24 MP, `rect=0,0,5000,4000&w=800`           | 2123                | 239            | 260                        | 2622     |
| 25 MP synthetic, whole picture              | 2245                | 296            | 1368                       | 3908     |
| 48 MP synthetic, `rect=0,0,6000,5000&w=800` | 4216                | 453            | 390                        | 5060     |
| 48 MP synthetic, whole picture              | 4233                | 529            | 6797                       | 11560    |

The JPEG decode itself was 20 to 40 ms (a 12 megapixel JPEG at quality 100 encodes and decodes in 51 ms), the zlib compression of the full original was 85 to 90 percent of every small-output `rect`. The same steps with stored PNG in both directions:

| Case                                        | Decode + PNG encode | Native compose | PNG decode + resize + WebP | Total ms |
| ------------------------------------------- | ------------------- | -------------- | -------------------------- | -------- |
| 12 MP, `rect=100,100,800,600`               | 47                  | 11             | 21                         | 79       |
| 12 MP, `rect=1000,500,2000,1500&w=400`      | 38                  | 8              | 9                          | 55       |
| 24 MP, `rect=0,0,5000,4000`                 | 62                  | 35             | 725                        | 822      |
| 24 MP, `rect=0,0,5000,4000&w=800`           | 60                  | 23             | 48                         | 131      |
| 25 MP synthetic, whole picture              | 63                  | 36             | 1099                       | 1198     |
| 48 MP synthetic, `rect=0,0,6000,5000&w=800` | 124                 | 76             | 68                         | 268      |
| 48 MP synthetic, whole picture              | 117                 | 131            | 6390                       | 6639     |

What remains is the final WebP encode, which depends on the output size only (6.4 seconds for a 48 megapixel WebP at quality 75 on the host, 1.7 seconds at quality 30). `compressionLevel` is a documented option of `Bun.Image#png`. Raw RGBA across the boundary is not possible because `Bun.Image` 1.4.5 neither returns nor accepts raw pixels (ADR-008), and a JPEG decoder in the module would add a codec, EXIF orientation handling and binary size for a gain that stored PNG already delivers. ADR-012 chose PNG over lossless WebP for speed. This ADR keeps PNG and removes its compression, the bytes never leave the process.

The stored PNG of a 48 megapixel image is 192 MB instead of 45 MB. The highest memory measured on the deployed function after the change was 721 MB (instance high-water mark), a 48 megapixel region at original density used 635 MB on a new instance. The default 2048 MB holds it.

### 2. Buckets for `rect`: what they add after the transport fix

End to end through `processImage` on the host, after the change (first request creates the intermediate, then two more requests with other qualities):

| Request                                | Input       | First ms | Next ms |
| -------------------------------------- | ----------- | -------- | ------- |
| 12 MP, `rect=100,100,800,600`          | original    | 73       | 62      |
| 12 MP, `rect=1000,500,2000,1500&w=400` | bucket 1000 | 102      | 21      |
| 12 MP, `rect=0.25,0.25,0.5,0.5&w=400`  | bucket 1000 | 98       | 21      |
| 24 MP, `rect=0,0,5000,4000&w=800`      | bucket 1000 | 110      | 33      |
| 48 MP, `rect=0,0,6000,5000&w=800`      | bucket 1500 | 231      | 59      |
| 48 MP, `rect=0,0,8000,6000`            | original    | 6018     | 6063    |

A region with a small output is 3 to 5 times cheaper from the bucket than from the original, and a second region of the same image reuses the copy without reading the original (tested). The original path is still needed for regions at original density.

### 3. Quality of the bucket path

A copy is a WebP at quality 95 (ADR-003). A region cut from it is as sharp as the output needs, because the bucket is only used when its density covers the required scale, so nothing is upscaled. The rounding of `scaleRect` moves each edge by less than half a pixel of the copy, which is at most half a pixel of the output (the region in the copy is at least as large as the output). Mean absolute difference per channel (0 to 255) between the bucket path and the old original path, PNG output:

| Image and request                                            | Bucket path vs original path |
| ------------------------------------------------------------ | ---------------------------- |
| 12 MP photo, plain `w=400` (existing bucket behavior)        | 1.48                         |
| 12 MP photo, `rect=1000,500,2000,1500&w=400`                 | 1.98                         |
| 12 MP photo, `rect=0,0,4032,3024&w=800`                      | 1.17                         |
| 12 MP photo, `rect=0.25,0.25,0.5,0.5&w=400` (half pixel off) | 4.85                         |
| 1800x1200 synthetic texture, `rect=300,200,1200,800&w=400`   | 2.93                         |
| same texture, plain `w=300` (existing bucket behavior)       | 5.50                         |
| same texture, `fit=crop` and `fit=fill` with `rect`          | 6.1 to 8.9                   |

The differences are in the range plain resizes from buckets already have. The highest values come from regions whose edges fall between two pixels of the copy (a sub-pixel shift on a high-detail texture), not from blur. The package tests assert the mid-scale case below 4 and every `rect` combination (fractions, keywords, `rot`, `flip`, `dpr`, `fit=crop`, entropy, `fit=fill`) below 12, with equal dimensions.

### 4. Why not a 25 megapixel cap

The deployed measurements (section 6) show what a cap would buy: a `rect` over the whole 48 megapixel original took 18.3 seconds at quality 60 to 62, and a plain `w=8000` of the same original took 17.4 seconds. The cost is the WebP encode of a 48 megapixel output (5.7 seconds at quality 30), not `rect` and not the source. A 25 megapixel cap would turn every plain request on a 48 megapixel phone photo into a 422, including `w=400`, which costs 91 ms from its bucket. The existing `maxPixels` of 50 million stays, and the README says that WebP outputs above about 40 megapixels at quality 45 and above approach the timeout on 2048 MB.

### 5. Why the original is still used for some mutations

"Never use the original except for `original=1`" would mean: when no bucket covers the needed scale, either upscale from the largest bucket or answer 422. Upscaling a tight region (an 800x600 region at original density from bucket 3000 of a 4032 pixel photo is a 1.34 times upscale) silently gives a softer image than the URL asks for. Answering 422 breaks every plain request between the largest bucket and the original size (`w=3200` of a 12 megapixel photo) and every tight `rect`. After the transport fix the original path costs 307 ms for an 800x600 region of a 12 megapixel photo and 878 ms for an 800x600 region of a 48 megapixel original on the deployed function, so it no longer needs to be avoided. It is bounded by `maxPixels` and `maxSourceBytes`.

Answer to the question: buckets for `rect` help with cost (3 to 5 times on the host for small outputs of large regions, 26 to 47 times on the deployed function together with the transport fix), and they cost almost no quality (the table above). The timeouts and most of the cost came from the PNG transport, which is fixed for every request. Banning the original would cost quality or availability and would not help with the remaining slow case, a very large output.

### 6. Measured on the deployed function

Sample stack `SamplesImageOptimizer` (`eu-central-1`, arm64, 2048 MB, 30 seconds), `measure.ts` run `mx7tymxo`, edge `VIE50-P1`, same method as ADR-022 section 8 (run `mx7rj0mv`, same edge). Lambda `Duration` median of the cache misses on a warm instance with the intermediate present:

| Case                                       | Before (ADR-022 §8) | After | Change     |
| ------------------------------------------ | ------------------- | ----- | ---------- |
| rect-small `rect=100,100,800,600`          | 2724                | 307   | 8.9x less  |
| rect-small-resize `...2000,1500&w=400`     | 2852                | 110   | 26x less   |
| rect-fractions `0.25,0.25,0.5,0.5`         | 3044                | 639   | 4.8x less  |
| rect-fractions-resize `...&w=400`          | 3018                | 104   | 29x less   |
| rect-keywords `center,middle,0.5,0.5`      | 3244                | 661   | 4.9x less  |
| rect-large-02 `0,0,5000,4000` (24 MP)      | 7536                | 2550  | 3.0x less  |
| rect-large-02-resize `...&w=800`           | 5874                | 157   | 37x less   |
| huge-rect-resize `0,0,6000,5000&w=800`     | 10732               | 227   | 47x less   |
| huge-rect-small `4000,3000,800,600` (new)  | not measured        | 878   |            |
| huge-rect-full `0,0,8000,6000`, q 60 to 62 | 30000 (timeout)     | 18314 | no timeout |
| huge-rect-full-q75                         | 28384               | 18782 | 1.5x less  |
| crop-center `fit=crop` 400x400             | 167                 | 123   | 1.4x less  |
| pad-fill                                   | 286                 | 192   | 1.5x less  |
| pad-fillmax-png                            | 292                 | 190   | 1.5x less  |
| bg-flatten-large-png                       | 179                 | 114   | 1.6x less  |
| resize-w400                                | 93                  | 92    | unchanged  |
| resize-w3200-nobucket                      | 1449                | 1274  | noise      |
| huge-w7000-nobucket                        | 4760                | 4853  | unchanged  |
| original-01-3mb (`original=1`)             | 119                 | 117   | unchanged  |
| original-huge-jpeg-6mb (`original=1`)      | 134                 | 123   | unchanged  |

First request for a region with a small output, which creates the intermediate: 447 ms (12 MP, bucket 1000), 509 ms (24 MP, bucket 1000), 897 ms (48 MP, bucket 1500). In the concurrent burst at quality 30 the whole-picture 48 megapixel `rect` took 5657 ms. Every intermediate the run created was listed and deleted afterwards.

A probe on the same stack showed that the remaining slow case is not specific to `rect`: on the 48 megapixel original, `w=8000&q=61` took 17.4 seconds to the last byte, `w=7500&q=64` 19.3 seconds, `w=7000&q=63` 5.1 seconds, `w=8000&q=30` 4.9 seconds. Between 37 megapixels of output (7000x5250, fast) and 42 megapixels (7500x5625, slow), and from quality 45 upwards, the WebP encode on Lambda becomes three to four times slower per pixel. The host did not show this step. It was not investigated further.

## Consequences

- `rect` misses cost about the same as other operations with the same output size. The README and the performance guide no longer advise against `rect` URLs that vary per view.
- `rect` requests now create and read intermediates. A first request for a small output of a large region pays the copy once (200 to 900 ms), like a plain resize.
- Output dimensions are unchanged for every existing `rect` URL. Pixels can differ slightly (section 3), so cached responses and freshly rendered ones of the same URL are not byte-identical after the upgrade.
- The 422 bodies for `maxPixels` and `maxSourceBytes` changed their text.
- Peak memory of large crops is higher because the transport PNG is uncompressed (192 MB for 48 megapixels).
- A very large WebP output (above about 40 megapixels at quality 45 and above) can still approach the 30 second timeout, `rect` or not. Raise `timeout`, keep `q` low for such outputs, or lower `maxPixels`. ADR-026 explains the slowdown (libwebp restarts its encoder pass) and limits outputs with `maxOutputPixels`.

## Alternatives Considered

### Keep the original for every `rect` and only fix the transport

Simpler, and most of the gain. The deployed rows with small outputs of large regions (`rect-large-02-resize`, `huge-rect-resize`) would still decode the whole 24 or 48 megapixel original on every miss (host: 131 and 268 ms against 33 and 59 ms from the bucket), and a second region of the same image would read the original again.

### Upscale from the largest bucket instead of reading the original

Bounded cost, but a silent quality loss for tight regions, see section 5.

### Lower `maxPixels` to 25 million

Bounds the source, not the output. Rejected in section 4.

### More default size buckets (3500, 4000, 4500, 5000)

On the host a 4500 pixel output from the 48 megapixel JPEG took 809 ms from the original and 898 ms from a 5000 bucket WebP, a 2900 pixel output 375 against 407 ms, and creating the 5000 bucket took 1.2 seconds. Large buckets save nothing once the output is large, because the WebP decode of the copy costs as much as the JPEG decode of the original and the final encode dominates. The default list stays, `sizeBuckets` can still be extended per deployment.

### Raw RGBA or BMP across the boundary

`Bun.Image` has no raw output. Stored PNG is a raw copy with a few bytes of framing per row.

### Decode the JPEG in the native module and crop there

One pass without any transport, but a new codec in the module (size, ADR-008), EXIF orientation in Rust and a second JPEG decoder next to `Bun.Image`. Not needed after the transport fix.

## References

- ADR-003 (size buckets), ADR-008 and ADR-012 (transport), ADR-015 (`rect`), ADR-022 (measurements before this change)
- `Bun.Image#png({ compressionLevel })`, bun-types 1.4.5
- png crate 0.18, `Compression::NoCompression`
