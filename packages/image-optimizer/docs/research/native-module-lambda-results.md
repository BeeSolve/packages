# Native module on AWS Lambda: test results

Measured on 2026-11-30 for the `@beesolve/image-optimizer` article material. Raw JSON and the spike source are in `native-module-spike/` (see its `README.md` to reproduce). Decisions that came out of this are in ADR-009.

## Setup

- AWS Lambda, `eu-central-1`, account `shared-dev`, arm64, Bun custom runtime (`@beesolve/lambda-bun-runtime`, alias `1.4`, Bun 1.4.5).
- One Rust crate, `gifmod` (napi 3, `gif` 0.14, `fast_image_resize` 6, `webp-animation` 0.10 with libwebp), built in an Amazon Linux 2023 arm64 container with `cargo build --release --features padwebp`.
- Four identical functions with 512, 1024, 2048 and 3008 MB (the account limit is 3008 MB), the binary and fixtures next to `handler.js`.
- Exports: `transform` (decode, composite frames, resize each frame, encode GIF or animated WebP), `inspect` (header-only metadata), `pad` (pad with a background colour and an anchor, lossless WebP in and out), plus test helpers `pixel` and `alphaStats`.
- Compared with ADR-008: the prototype could only read GIF. This round added an animated WebP decoder (libwebp `WebPAnimDecoder` through `webp-animation`), `inspect`, loop count preserved when writing WebP, and the test helpers.

## Binary

| Item              | Value                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------ |
| Stripped size     | 1,193,032 bytes (1.14 MB), 553,484 bytes gzip (with the WebP decoder)                      |
| Dynamic libraries | `libgcc_s`, `libm`, `libc`. Highest glibc symbol `GLIBC_2.34` (Amazon Linux 2023 ships it) |
| Cold build        | 28 to 34 s in the container                                                                |
| Load on Lambda    | 11 ms module load, `Init Duration` 108 to 132 ms for the whole function                    |

For comparison, `sharp` with libvips for linux-arm64 is 19.8 MB unpacked.

## Fixtures

| Fixture               | Format        | Size      | Frames | Duration | Notes                                                             |
| --------------------- | ------------- | --------- | ------ | -------- | ----------------------------------------------------------------- |
| `animated-large.gif`  | GIF           | 640x360   | 24     | 1.92 s   | synthetic, flat colours, transparent                              |
| `animated-large.webp` | animated WebP | 640x360   | 24     | 1.92 s   | same animation                                                    |
| `animated-small.gif`  | GIF           | 160x120   | 12     | 0.96 s   | transparent, 1-bit alpha                                          |
| `animated-small.webp` | animated WebP | 160x120   | 12     | 0.96 s   | transparent, 8-bit alpha                                          |
| `still.gif`           | GIF           | 160x120   | 1      |          |                                                                   |
| `photo.gif`           | GIF           | 800x450   | 24     | 1.44 s   | a photograph with a brightness pulse, 6.05 MB. The realistic case |
| `big.gif`             | GIF           | 2000x2000 | 30     | 1.5 s    | 13.9 MB, stress test                                              |
| `photo.jpeg`          | JPEG          | 4032x3024 | -      |          | 3.4 MB, used for the pad tests                                    |

## 1. Detection (`inspect`, header only)

Frame count, size, total duration and loop count without decoding pixels. This is what the Lambda needs to decide about limits and passthrough before spending memory.

| File                  | Result                                             | Time   |
| --------------------- | -------------------------------------------------- | ------ |
| `animated-large.gif`  | gif 640x360, 24 frames, 1920 ms, loop 0, animated  | 1 ms   |
| `animated-large.webp` | webp 640x360, 24 frames, 1920 ms, loop 0, animated | < 1 ms |
| `still.gif`           | gif 160x120, 1 frame, not animated                 | < 1 ms |
| `alpha.webp` (still)  | webp 640x360, 1 frame, not animated                | < 1 ms |
| `big.gif` (13.9 MB)   | gif 2000x2000, 30 frames, 1500 ms                  | 10 ms  |

`Bun.Image` cannot do this. For an animated WebP its `metadata()` returns width, height and `webp` and says nothing about animation, and decoding fails with `ERR_IMAGE_DECODE_FAILED` (the cause of the 422 found in Task 10). Limit: `inspect` on a WebP without the VP8X header (simple lossy or lossless files) returns an error, which means "not animated, use `Bun.Image`".

## 2. Resize animations (`transform`), 2048 MB

Every row passed all structural checks: frame count equal, output dimensions equal the request, total duration within 5 percent, loop count kept, animated flag kept.

### Realistic animation, `photo.gif` (6.05 MB, 800x450, 24 frames)

| Operation                  | Time   | Output size | Of input |
| -------------------------- | ------ | ----------- | -------- |
| GIF to GIF, 400 wide       | 487 ms | 2.00 MB     | 35%      |
| GIF to WebP, 400 wide      | 598 ms | 0.59 MB     | 10%      |
| GIF to GIF, 200 wide       | 251 ms | 0.54 MB     | 9%       |
| GIF to WebP, 200 wide      | 281 ms | 0.15 MB     | 3%       |
| GIF to GIF, same size      | 848 ms | 5.78 MB     | 100%     |
| GIF to WebP, same size     | 1.9 s  | 2.11 MB     | 37%      |
| WebP (2.11 MB) to WebP 400 | 738 ms | 0.59 MB     | 28%      |
| WebP (2.11 MB) to GIF 400  | 635 ms | 1.97 MB     | 93%      |

Animated WebP output is 3 to 4 times smaller than GIF output at the same size and quality.

### Synthetic animations (flat colours, 7 to 49 KB)

| Operation                            | Time   | Input    | Output    | Of input |
| ------------------------------------ | ------ | -------- | --------- | -------- |
| GIF 640x360 to GIF 320x180           | 181 ms | 48,938 B | 65,614 B  | 134%     |
| GIF 640x360 to WebP 320x180          | 120 ms | 48,938 B | 43,768 B  | 89%      |
| WebP 640x360 to WebP 320x180         | 132 ms | 46,144 B | 44,248 B  | 96%      |
| WebP 640x360 to GIF 320x180          | 170 ms | 46,144 B | 104,392 B | 226%     |
| GIF 160x120 to GIF 320x240 (upscale) | 82 ms  | 7,281 B  | 49,121 B  | 675%     |
| GIF 160x120 to WebP 80x60            | 10 ms  | 7,281 B  | 9,536 B   | 131%     |
| WebP 160x120 to WebP 80x60           | 11 ms  | 8,002 B  | 9,632 B   | 120%     |
| still GIF to half size               | < 1 ms | 646 B    | 1,467 B   | 227%     |

Resizing is not always a size win. These inputs are already tiny and flat-coloured, and the GIF encoder writes a full local palette per frame without frame differencing, so output can be larger than input. The same happens with GIF to GIF at the same size on the photo (100%, no gain). Downscaling a real animation helps a lot (table above), a same-size GIF re-encode does not. Implication for the product: GIF output should be opt-in or capped at "not larger than the input", and animated WebP is the better default for animations.

### Transparency (`alphaStats`: transparent, partial, opaque pixels of frame 0)

| Input                          | Input alpha         | Same format out 80x60    | Other format out 80x60   |
| ------------------------------ | ------------------- | ------------------------ | ------------------------ |
| `animated-small.gif` (160x120) | 12767 / 0 / 6433    | 2958 / 0 / 1842 (GIF)    | 2958 / 473 / 1369 (WebP) |
| `animated-small.webp`          | 12767 / 4640 / 1793 | 2963 / 1508 / 329 (WebP) | 2963 / 0 / 1837 (GIF)    |

Transparency is kept in every direction. Transparent share of the image stays about 62 to 66 percent. GIF only has 1-bit alpha, so partial alpha from WebP is cut to opaque or transparent (as expected). Resampling creates partial alpha at the edges when GIF goes to WebP.

## 3. Scale and memory

### Stress test, `big.gif` (30 frames of 2000x2000, 13.9 MB)

Wall time per function memory size, the three operations summed from the `performance` case:

| Operation              | 1024 MB | 2048 MB | 3008 MB | Output  | Of input |
| ---------------------- | ------- | ------- | ------- | ------- | -------- |
| GIF to GIF, 500x500    | 5.8 s   | 3.2 s   | 2.9 s   | 2.35 MB | 17%      |
| GIF to WebP, 500x500   | 4.7 s   | 2.7 s   | 2.5 s   | 0.82 MB | 6%       |
| GIF to WebP, 1000x1000 | 9.2 s   | 5.0 s   | 4.6 s   | 1.73 MB | 13%      |

- Memory used: 672 MB at 1024, 2048 and 3008 MB (Lambda `Max Memory Used`), which comes from decoding all 30 frames of 2000x2000 (16 MB each) before resizing.
- At 512 MB the invocation dies: `Runtime.OutOfMemory`, `Max Memory Used: 511 MB`.
- Time scales with CPU, which scales with memory. Going from 2048 to 3008 MB gains about 10 percent, so 2048 MB is the knee for this workload. 1024 MB is about 1.8 times slower.
- Animated WebP input at this scale (generated from `big.gif`, 30 frames of 1000x1000, 1.73 MB): to WebP 500 takes 1.5 s (47% of input), to GIF 500 takes 2.2 s (153% of input). Max memory 616 MB.

### Photo animation across memory sizes (the `photo` case, 8 operations, sum of Lambda durations)

| Function memory | Total duration | Max memory used |
| --------------- | -------------- | --------------- |
| 512 MB          | 23.1 s         | 146 MB          |
| 1024 MB         | 13.5 s         | 147 MB          |
| 2048 MB         | 7.7 s          | 148 MB          |
| 3008 MB         | 6.6 s          | 148 MB          |

Realistic web-sized animations need about 150 MB, so a 512 MB function is enough for them. Only large frames x pixels need more memory. Memory should be bounded by a limit on frames x width x height, checked with `inspect` before decoding.

## 4. Pad, anchor and background (`pad`)

The prototype pads a still image (lossless WebP in, lossless WebP out) onto a canvas of a given size with a colour and an anchor, blending semi-transparent pixels onto the background. Bun does the resize, JPEG and PNG encode.

### Correctness (300 px wide source with partial transparency padded to 500x500)

| Anchor and background      | Result                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------ |
| top-left, opaque white     | corner and far corner `255,255,255,255`, 500x500                                     |
| centre, opaque white       | centre pixel white, far corners white                                                |
| bottom-right, opaque white | bottom-right pixel is the source pixel `147,172,227,255`                             |
| bottom-right, transparent  | bottom-right pixel keeps source alpha `20,45,100,128`, canvas `0,0,0,0`              |
| all six                    | `Bun.Image.metadata()` reports 500x500; JPEG, PNG and placeholder work on the result |

### Cost on a photograph (`photo.jpeg`, 4032x3024, 3.4 MB), 2048 MB

| Box       | Bun resize + lossless WebP | `pad`   | Padded WebP | JPEG encode | JPEG size |
| --------- | -------------------------- | ------- | ----------- | ----------- | --------- |
| 500x500   | 213 ms                     | 232 ms  | 289 KB      | 7 ms        | 60 KB     |
| 1000x1000 | 514 ms                     | 662 ms  | 1.06 MB     | 37 ms       | 217 KB    |
| 1500x1500 | 1086 ms                    | 1609 ms | 2.14 MB     | 61 ms       | 427 KB    |

Cost is dominated by the lossless WebP transport (encode in Bun, decode and encode in Rust), about 1.6 s for a 2.25 MP box. A 3000x3000 pad of a flat synthetic image took 3.1 s in `pad` and 89 ms for the JPEG. For small thumbnails (the common case) it is a few hundred milliseconds. Lossless WebP is not the cheapest transport. ADR-008 listed PNG as an option, and Task 14 should measure PNG and raw alternatives before settling on one.

## 5. Failure behavior

The crate is built with `panic = "abort"`. Each case was run in its own invocation.

| Input                           | Result                                                       |
| ------------------------------- | ------------------------------------------------------------ |
| empty buffer                    | throws `Unexpected End of File`                              |
| random text                     | throws `malformed GIF header`                                |
| GIF truncated to half           | throws `Unexpected End of File`                              |
| animated WebP truncated to half | throws `DecodeFailed`                                        |
| PNG passed to `inspect`         | throws `malformed GIF header` (sniff before calling)         |
| garbage to `pad`                | throws `decode failed`                                       |
| source larger than the pad box  | returns an image of the box size, the source is clipped      |
| **target 0x0**                  | **returns 375 bytes of an invalid GIF, no error**            |
| **target 70000x70000**          | **aborts the process: `Runtime.ExitError: signal: aborted`** |

Handled errors are normal JavaScript exceptions and the process survives. Two inputs are not safe. A target of 0 produces a broken file, and a target whose canvas cannot be allocated aborts the whole Lambda process (the invocation fails and the sandbox restarts). Both are prevented by validating target dimensions (and frames x width x height from `inspect`) before calling `transform`, which Task 13 must do and test.

## Binary size by feature set (linux/arm64, Amazon Linux 2023, stripped)

Measured 2026-11-30 in the Dockerfile of the spike (`--build-arg FEATURES=... --build-arg OPT=...`). All builds include `transform`, `inspect` and the test helpers, LTO, `codegen-units = 1`, `panic = "abort"`.

| Feature set                                                | Size (bytes) | Size    | gzip   |
| ---------------------------------------------------------- | ------------ | ------- | ------ |
| GIF only (resize, GIF out)                                 | 734,104      | 0.70 MB | 248 KB |
| GIF + animated WebP in and out                             | 1,193,072    | 1.14 MB | 552 KB |
| GIF + WebP + still pad, flatten (previous prototype)       | 1,193,032    | 1.14 MB | 553 KB |
| GIF + WebP + still pad + crop + bg (animations and stills) | 1,193,072    | 1.14 MB | 556 KB |
| same, `opt-level = 2`                                      | 1,062,000    | 1.01 MB | 464 KB |
| same, `opt-level = "s"`                                    | 930,888      | 0.89 MB | 404 KB |
| same, `opt-level = "z"`                                    | 1,848,432    | 1.76 MB | 777 KB |

- Animated WebP support (libwebp decoder and encoder) adds about 0.44 MB over GIF only.
- Pad, crop and bg add almost nothing (a few KB). They are plain Rust loops over RGBA buffers, and libwebp is already linked for animated WebP, so the lossless still transport costs no extra library. The raw size is the same to within 40 bytes, the gzip size grows by about 3 KB.
- `opt-level = "s"` saves 22 percent (0.26 MB) over the default. Speed was not measured for it. `"z"` produced a larger binary here, which was not investigated.
- Everything fits in 1.2 MB unpacked, against 19.8 MB for sharp with libvips.

### Crop and bg, functional check (container, same Bun 1.4.5 as the Lambda runtime)

New in the crate: crop and background options on `transform` (applied to each composited frame before the resize), and `crop` for still images (lossless WebP transport like `pad`). `docs/research/native-module-spike/probe-crop-bg.ts` runs the checks.

| Check                                                         | Result                                                                                   |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| animated GIF 160x120, crop 80x60 at (40, 30), resize to 40x30 | GIF 40x30, 12 frames, 960 ms                                                             |
| animated WebP 160x120, same                                   | WebP 40x30, 12 frames, 960 ms, animated                                                  |
| GIF and WebP, `background: 0xff0000ff`, no resize             | no transparent pixels left (0 / 0 / 19200), pixel `255,0,0,255` where it was transparent |
| crop plus background `0x00ff00ff`                             | pixel `0,255,0,255`, all 1200 pixels opaque                                              |
| still lossless WebP 640x360, crop 200x100 at (100, 50)        | `Bun.Image.metadata()` reports 200x100 webp                                              |
| crop rectangle outside the image, zero-size crop              | both throw `crop rectangle outside the image`                                            |

One observation: after cropping and flattening, libwebp merged identical frames of the animated WebP (12 frames became 9, the total duration stayed 960 ms). Output frame count is not always the input frame count, so tests should compare duration, not frame count.

## 6. Known weaknesses of the prototype (to fix in Task 13)

- Disposal `Background` clears the whole canvas instead of the frame rectangle. Not exercised by these fixtures, needs a test with partial-rectangle frames.
- Every full frame is held in memory before resizing. Resizing frames as they are decoded cuts the peak from about 600 MB to about one frame plus the output for the 30 frame case.
- GIF output uses a local palette per frame with no frame differencing and no global palette, so GIF to GIF can grow.
- WebP encode uses default libwebp settings and sends the same `quality` to every frame. Lossless and `method` settings are untested.
- A WebP without a VP8X chunk is not handled by `inspect`.

## What this means for the product

1. The native approach works end to end on Lambda: a 1.1 MB binary, 108 to 132 ms init, GIF and animated WebP in and out, transparency kept, pad with anchor and background.
2. Realistic animations (800x450, 6 MB) resize in 0.25 to 0.6 s at 2048 MB and come out at 3 to 35 percent of the input size. Animated WebP output is the better format.
3. Large animations are bound by memory (about 20 MB per 2000x2000 frame) and CPU. A limit on frames x pixels, checked from the header, is needed.
4. The module must be defensive: validate dimensions before the call, because one input aborts the process.
5. Pad works but its transport format is the cost to optimize.
