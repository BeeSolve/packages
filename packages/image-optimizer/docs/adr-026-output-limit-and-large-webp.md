# ADR-026: Output Pixel Limit and Native WebP Encode for Large Outputs

## Status

Accepted. Explains and resolves the "very large WebP outputs are slow" findings of ADR-022 (section 8, problems 2 and the `rect` rows) and ADR-025 (the measured 17 to 19 second encodes). ADR-025 section 4 rejected a 25 megapixel cap on the original. This ADR adds a cap on the output instead, with that default.

## Context

ADR-022 and ADR-025 measured on the deployed stack that WebP outputs above about 40 megapixels at quality 45 and above took three to four times longer per pixel than smaller ones (`w=7000&q=63` 5.1 s, `w=7500&q=64` 19.3 s, `w=8000` about 17 s), and that the host did not show it. The cause was unknown. Two timeouts of 30 seconds (the default `timeout`) were within reach, and a timed out URL fails again for `failureCacheTtl`.

Two things were asked: a hard cap on the output size, and an explanation with a fix if the measurements support one.

The measurements (spike on a throwaway Lambda stack, 2048 MB unless noted, raw tables in `docs/research/webp-encode-lambda-results.md`) answer the second question:

- `Bun.Image` encodes with libwebp defaults (same bytes as libwebp `method` 4, `partition_limit` 0).
- The encode time is linear (about 0.12 to 0.15 s per megapixel on Lambda, the host is 3.5 to 4 times faster) up to 37 megapixels for the sample photo at quality 63, then 5.3 s (37 MP), 10.2 s (38 MP), 20.0 s (39 MP), with the same bytes and the same macroblock counts on the host. The cliff moves with quality and content: the photo at quality 90 from 25 MP (12.6 s against 3.1 s at quality 75), at quality 45 only from 48 MP, a synthetic high-entropy picture at quality 90 from 25 MP, at quality 63 from 64 MP and never at quality 45.
- libwebp limits the mode partition of a VP8 stream to 512 KB. After each encoder pass it checks the size, and when the modes do not fit it halves the budget for intra 4x4 blocks and **runs the whole pass again** (`frame_enc.c`: `max_i4_header_bits_ >>= 1; continue`). A 38 megapixel picture has about 148,000 macroblocks, 28 bits each. Each restart costs about one pass, so the encode takes 1, 2, 4 or more times as long, and the file ends up with fewer intra 4x4 blocks.
- Setting libwebp's `partition_limit` makes the starting budget small, so the restarts are skipped. Photo at 40 MP, quality 63: 20.4 s with the default, 5.0 s with `partition_limit` 70, same PSNR (+0.0 dB), 4.8 percent more bytes. At 64 MP: 32 s against 7.5 s. The synthetic picture at 25 MP and quality 90: 12.3 s against 4.9 s, at 64 MP and quality 63: 36 s against 11 s.
- Memory, page faults, the allocator, cold starts and `thread_level` do not play a role: the cliff is at the same size at 1024, 2048 and 3008 MB, cold and warm instances take the same time, two different allocators give the same result, `thread_level` 1 changes nothing (libwebp only threads the alpha plane and the loop filter).

## Decision

1. **`maxOutputPixels`** (construct prop, environment variable `MAX_OUTPUT_PIXELS`, default `25000000`, a positive integer, validated by the construct and by Valibot in the Lambda). The limit is `output.width * output.height` of the geometry after `dpr`, `fit`, `crop` and `pad`. It is checked after the geometry is known and before any pixel work (before the original or an intermediate is read, no intermediate is written). It applies to stills and to each frame of an animation. It does not apply to `placeholder=1` (64 pixels on the longest edge whatever the request asks for) and not to `original=1` (which returns before anything is sniffed). A request over the limit answers **400** with `Output would have 33177600 pixels, more than the limit of 25000000 set by maxOutputPixels`. The `maxAnimationPixels` check (source frames times pixels) stays, the two are independent: `maxAnimationPixels` bounds the decode, `maxOutputPixels` the size of every output frame.
2. **Status 400, not 422.** The existing 422 answers describe the stored original (`maxSourceBytes`, `maxPixels`, undecodable): the same request would be fine for another object. The output size follows from the query string (`w`, `h`, `dpr`, `rect`), like the 400 for `fp-z` that makes the zoomed image too large, and the fix is a different URL. The body names the limit and the setting like the 422 bodies do.
3. **`w` and `h` stay at 8192** (`imageLimits.maxDimension`). They are checked by the CloudFront Function, which does not know the construct configuration, and they bound the dimensions for the other consumers (`generateUrl`, WebP's own limit is 16383). The pixel limit is what protects the function. With the default, `w=8192` of a 3:2 photo (8192x5461, 44.7 MP) and `w=7000` of a 4:3 photo (7000x5250, 36.8 MP) are over the limit and answer 400. `w=5000` of a 3:2 photo (5000x3333) and of a 4:3 photo (5000x3750, 18.75 MP) pass. The largest square passes at 5000x5000 (exactly 25,000,000), the largest 3:2 box at 6123x4082 (24,994,086).
4. **`maxPixels` still applies to the output** because `Bun.Image` refuses to produce an image with more pixels than its `maxPixels` option: with `maxOutputPixels` raised above `maxPixels`, outputs between the two answer 422 `Image has more than 50000000 pixels, the limit set by maxPixels` (observed on the deployed stack with `maxPixels` 50000000 at 8192x8192). Raise both. The construct does not require `maxOutputPixels <= maxPixels`, because a configuration with a low `maxPixels` was valid before.
5. **`generateUrl` does not enforce the limit.** The SDK does not know the construct configuration. A URL over the limit is built as before and answers 400 at the function. The README says so.
6. **WebP stills of 40 megapixels and more are encoded by the native module** (`encodeWebp`, new in `native/src/webp_still.rs`, libwebp through `libwebp-sys2`, the crate `webp-animation` already depends on). The pipeline writes the image as uncompressed PNG (the transport of ADR-025), the module decodes it, imports RGB or RGBA, converts to YUV and calls `WebPEncode` with `partition_limit` = `round(100 * (1 - sqrt(3,770,000 / pixels)))`, which gives 69 at 40 MP, 70 at 42.7 MP, 76 at 64 MP. The formula is the starting budget libwebp reaches after its restarts: it spends the 512 KB partition on all macroblocks (3.77 million bits is 0.9 of 512 KB) and was fitted to the measured grid. Everything else stays as before: below 40 megapixels, for JPEG and PNG, for animations and without the native module, `Bun.Image` encodes.
7. **No change of `method`, `thread_level` or memory.** `method` 2 is faster but files are 5 to 31 percent larger at 0.1 to 0.9 dB lower PSNR, `method` 0 and 1 fail with `PARTITION0_OVERFLOW` (empty output) from 25 MP at quality 90, `method` 3 is as slow as 4, `thread_level` has no effect, and memory above 2048 MB does not help (1024 MB is 1.4 to 1.7 times slower and ran out of memory at 64 MP). The recommended `memorySize` stays 2048.

## Rationale

### 1. The cap addresses the timeout directly

Without the native path, the encode cost is not predictable from the pixel count: it depends on quality and content. A pixel cap is the only bound that does not depend on either. The default of 25 megapixels keeps every measured encode of the default path at or below 15 seconds (photo, quality 90, 25 MP: 12.6 to 14.8 s, synthetic 12.3 s), half of the default timeout.

### 2. The native path is a clear win where the cliff cannot be avoided

From 40 megapixels every quality above 45 (and 48 megapixels at 45) is in the cliff for the photo, and the default path takes 15 to 34 seconds at 2048 MB, which is a timeout for 64 MP. With `partition_limit` the same outputs take 4 to 9 seconds at the same PSNR (within 0.1 dB, photo 40 to 64 MP) and 1 to 8 percent more bytes. Measured on the deployed function after this change: 48 MP 6.2 to 6.9 s, 67 MP 8.0 to 9.2 s, compared with 17 to 19 s before (ADR-022, ADR-025) and 20.6 to 27 s in the spike.

### 3. Why 40 megapixels

Below the cliff `partition_limit` forbids intra 4x4 blocks the encoder would have used: files are 9 to 24 percent larger at 0.0 to 0.4 dB lower PSNR (photo, 4 to 25 MP) and the encode is only 10 to 20 percent faster. Photo at 40 MP and quality 45 is the same: 4.9 s with the default and 1,568 KB, 4.6 s with `partition_limit` 70 and 1,938 KB. The cliff starts at 25 MP for quality 90 but the default cap keeps outputs at or below it (12 to 15 s). From 40 MP the cliff is certain for quality 63 and above, and at 48 MP for 45. A single threshold on pixels, with no quality or content check, is simple and predictable, and it does not change a single pixel of what the default `maxOutputPixels` allows. The price: between 40 and about 47 MP at quality 45 the file is up to 24 percent larger than the default encode would give. Not changing outputs of 25 to 40 MP means they can still hit the cliff (photo, quality 63, 38 to 40 MP: 10 to 20 s), the documentation says so.

### 4. Why not a lower `method`

`method` 2 avoids the cliff too (5 to 10 times faster), but it changes every output it touches by more than `partition_limit` does at the same speed class, and it does not run the restarts anyway so it is not a smaller fix. `partition_limit` keeps `method` 4's quality and takes the restarts out.

### 5. Why the cap is a prop and not a constant

The cost of a large output is a trade between latency, memory and what a site needs (print sizes, zoom viewers). The native path makes 48 to 67 MP outputs feasible (6 to 9 s, 1.0 to 1.4 GB), so an operator who needs them can raise `maxOutputPixels` (and `maxPixels`, and `timeout` with it).

## Consequences

- **Behavior change.** Requests whose output has more than 25 million pixels now answer 400. That includes `w=8192` of a 3:2 photo and `rect` over the whole of a 48 MP original without `w`. The deployed verification suite changed accordingly (`verifyLargeSources.ts` requests `rect=0,0,8000,6000&w=5000`, 18.75 MP, instead of the full 48 MP picture, and asserts the 400 for the full picture). Like every text response (`textResponse`), the 400 has `Cache-Control: no-store`, so CloudFront does not cache it and a repeated request invokes the function again (about 100 ms: the status call and the header read, no decode).
- Outputs of 40 MP and more need the native module (it ships in the package) and 0.7 to 1.4 GB (the PNG transport of 64 MP is 250 MB, the decoded copy in the module 190 to 250 MB, ARGB and YUV planes 250 and 96 MB). Measured high water marks on the deployed function: 747 MB at 48 MP quality 45, 1038 MB at 48 MP quality 65, 1405 MB at 67 MP. The default 2048 MB covers them, 1024 MB does not.
- The native module has a new export, the binary is 1.39 MB.
- The measured numbers describe one source photo and one synthetic picture. A very different picture moves the cliff (it is a property of header bits per macroblock), the threshold of 40 MP and the formula are fitted to these two and to quality 45 to 90.
- Between 25 and 40 MP (reachable only with a raised `maxOutputPixels`) the default encoder can still restart: expect up to 12 to 24 seconds at quality 63 and above.
- `maxOutputPixels` is checked from the geometry of the request, so the sample photo's own size does not matter: a request that enlarges a small image to 8000 pixels is limited too.

## Alternatives Considered

### Only the cap

The cap alone solves the default configuration but leaves operators who raise it with 20 to 40 second encodes and timeouts, and the explanation was asked for. The native path is a small addition (200 lines of Rust, one pipeline branch).

### A cap on `w` and `h`

Does not bound pixels (8192x8192 is 67 MP) and cannot be configured at the edge.

### `method` 2 for large outputs

Considered, see Rationale 4. It would be a second behavior change (quality per byte) for outputs that the native `partition_limit` path serves at `method` 4.

### `thread_level`, more memory

No effect (measured at 1024, 2048 and 3008 MB). A 4096 MB function was not possible (account limit 3008 MB).

### JPEG for large outputs

`Bun.Image` encodes 64 MP JPEG in 1.1 s and is not affected, but the content type would change under the client, and `fm=jpg` is available to anyone who wants it.

### Per-quality or per-content thresholds

Would avoid the larger files between 40 and 47 MP at quality 45, but need a model of when libwebp restarts (it depends on the picture) or a probe encode. Not worth the complexity for outputs the default cap does not allow.

### `partition_limit` for every WebP output

Costs 9 to 24 percent in file size below the cliff for no gain, and changes every default output. Rejected.

### Validating `maxOutputPixels <= maxPixels` in the construct

Would reject configurations that lowered `maxPixels` under the default 25 million before this change. Documented instead.

## Deployed verification

On `SamplesImageOptimizer` (arm64, 2048 MB, 30 s), after `bun run build` and `deploy:imageOptimizer`, 2026-12-03:

- `bun imageOptimizer/verify.ts https://d11nqh4kl9t3k2.cloudfront.net`: 126 of 126 (the 119 existing checks, six expectations for the limit, one large source check). New checks: `w=7000` of the 4032x3024 photo answers 400 with the body `Output would have 36750000 pixels, more than the limit of 25000000 set by maxOutputPixels`, `dpr=2&w=4000` is counted (48,000,000), the animation `w=8000` answers 400 (36,000,000), `fit=scale&h=5000&w=5000` (exactly 25,000,000) is served as 5000x5000 WebP, `placeholder=1&w=8000` and `original=1` are not limited, and the full `rect` of the 48 MP original answers 400 while `rect=0,0,8000,6000&w=5000` is served in 2.6 s.
- Lambda `Duration` of cache misses (the default stack, warm): `w=4000` (12 MP) q64 to q66: 1.96, 2.01, 2.03 s; `fit=scale&w=5000&h=5000` (25 MP, the cap) q78 to q80: 3.43, 3.45, 3.28 s, 708 MB. The 400 for `w=7000` took 104 ms (client time) and no pixel work.
- Native path, with `MAX_OUTPUT_PIXELS` temporarily raised on the deployed function to 70,000,000 (and `MAX_PIXELS` to 80,000,000 for the last group), restored afterwards to 25,000,000 and 50,000,000 and compared with the saved configuration: `w=7000` (36.75 MP, `Bun.Image`) q63 5.36 s on a new instance; `w=7500` (42.2 MP, native) q63 5.90 s, 2.54 MB; `w=8000` (48 MP) q45 6.20 s, q63 6.43, 6.58, 6.27 s (2.70 to 2.79 MB), q75 6.35 s, q90 6.87 and 6.43 s (5.87 and 6.27 MB); `fit=scale&w=8192&h=8192` (67 MP) q45 9.24 s, q63 8.52 s (8.81 s on a new instance), q75 8.00 s, q90 9.12 s; `fm=jpg&w=8000` 0.95 s; `placeholder=1&w=8000` 80 ms. Maximum memory 1038 MB at 48 MP and 1405 MB at 67 MP.

## References

- `docs/research/webp-encode-lambda-results.md` (method and all numbers)
- ADR-022, ADR-025
- libwebp `src/enc/frame_enc.c` (`StatLoop`, `VP8EncLoop`), `src/enc/webp_enc.c` (`MapConfigToTools`), `man/cwebp.1` (`-partition_limit`)
