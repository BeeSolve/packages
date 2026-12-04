# Image Optimizer: `rect`, chained mutations, original, focal point (`@beesolve/image-optimizer`)

## Status: Complete (2026-12-03). Tasks 1 to 8 are done, uncommitted in the working tree for the user's review. Deployed to `SamplesImageOptimizer` (shared-dev, eu-central-1) and verified with 114 checks. Follow-up the same day: `rect` on size buckets and uncompressed PNG transport (ADR-025), deployed and verified with 119 checks, which also fixes open problem (2) of the outcome section (the full 48 megapixel `rect` took 18 seconds instead of timing out) and the `rect` cost (now close to a resize of the same output size). Problem (1) was fixed by ADR-023 and ADR-024, (3) is unchanged. Second follow-up the same day (ADR-026): the slow WebP encodes above about 40 megapixels are explained (libwebp restarts its encoder pass when the prediction modes do not fit its 512 KB partition), the new `maxOutputPixels` prop (default 25 million, 400 above it) bounds outputs, and WebP outputs of 40 million pixels and more are encoded by the native module with `partition_limit`. Deployed and verified with 126 checks. Decisions below were agreed with the user, the sections "Outcome and deviations" and "What is not verified" record what changed after the plan was written.

## Problem Statement

`fit=crop` (ADR-013) only cuts the box at one of 9 edge anchors. Users cannot say "cut exactly this region". imgix solves this with `rect=x,y,w,h`. Users also want to describe a sequence of edits in order (resize, then crop a region of the resized image, then resize again) and get one URL, and the optimizer must compute the result first and touch pixels once.

This plan adds, in order:

1. `rect` (explicit crop region, with a documented clamping rule).
2. Order-aware mutation chains in the SDK (`generateUrl`), so a sequence is recomputed into one canonical URL.
3. A way to serve the original file unchanged.
4. Focal point (`fp-x`, `fp-y`, `fp-z`) as a crop anchor, and an optional automatic `crop=entropy`.

Face and object detection is a separate service, see `.kiro/plans/focal-point-detection.md`. Quarantine and malware scan is a separate plan, see `.kiro/plans/file-storage-malware-scan.md`.

## Current state (verified in the code of `main` at `ebd78cf`, 2026-12-01)

- `src/query.ts`: `supportedQueryKeys` are `bg, crop, dpr, fit, flip, fm, h, placeholder, q, rot, w`. Canonical query is sorted by key, so URL order never matters today.
- `src/geometry.ts`: `computeGeometry` is a pure function returning `requested`, `resize`, `output`, optional `crop` (`CropRect`) and `pad`, and `requiredScale`. `coverGeometry` does the `fit=crop` math with `cropAnchor`.
- `src/pipeline.ts`: order is rotate, flip, resize, crop, pad, background. Crop, pad and flatten need the native module (501 without it). Size buckets use `requiredScale` of the whole source.
- `src/url.ts`: `generateUrl` takes `ReadonlyArray<Mutation>`, at most one per group, fixed processing order, `assertCompatible` rejects duplicates per group.
- `native/src/ops.rs`: `Steps { rotate, flip, resize, crop: Option<Rect>, pad, background }`, `Rect { x, y, width, height }`. The native module already crops an arbitrary rectangle, so `rect` needs no Rust change.
- There is no explicit "serve the original" flag. Empty `mutations` gives a URL without a query string, which still goes through the pipeline (re-encode to WebP when smaller, passthrough otherwise).

## Decisions

### 1. `rect=x,y,w,h` follows imgix

- imgix (verified, docs.imgix.com "Source Rectangle Region"): `rect` "selects a sub-region of the source image for processing before applying other resize operations". `x` and `y` accept integers, floats (fractions, `0.5` puts the edge at the centre) or keywords (`left`, `center`, `right` for `x`, `top`, `middle`, `bottom` for `y`). `w` and `h` accept integers, floats (fractions of the image) or `full`.
- Phase 1 supports integers in pixels of the original (after EXIF orientation, before `rot` and `flip`). Floats and keywords are a later, additive step (they canonicalize to pixels only when the source size is known, so they stay in the URL as written). Decide in Task 1 whether to accept them from the start.
- Out-of-range values are clamped: `x` and `y` are clamped into the image, `w` and `h` are cut to what remains. A rect with no pixels left (for example `x` at or beyond the width, or `w=0`) answers 400. The imgix docs do not describe what happens out of range, so this is our documented rule, not a copy of imgix behavior. The user asked for imgix-like clamping, Task 1 can probe a real imgix source to confirm, otherwise the rule above stands.
- The clamping rule is documented in the README parameter table and in `docs/how-to/crop-pad-and-animations.md`, with an example for each clamped case.
- Geometry stays pure: `computeGeometry` treats the clamped rect as the effective source (`oriented` becomes the rect size) and returns a `sourceRect`. The pipeline order becomes: source crop (`rect`), rotate, flip, resize, crop (`fit=crop`), pad, background.
- `rect` needs the native module (Bun.Image has no crop), so it answers 501 without it, same as `fit=crop`.
- Size buckets: the intermediate is a uniform downscale of the whole image. Phase 1 skips buckets for `rect` requests (use the original). Phase 2 may select a bucket by the scale needed for the rect region and scale the rect into intermediate coordinates, with rounding that never leaves the bounds. Decide after measuring.
- `rect` is a new cache-key parameter. The cache policy already forwards all query strings, the viewer request function drops unsupported keys, so `rect` must be added to `supportedQueryKeys` and normalized (four integers, canonical form `x,y,w,h`).

### 2. Chained mutations in the SDK, computed first, applied once

The array of mutations stays the only data model. `generateUrl` already receives an ordered array, so it walks the array one by one and tracks the current canvas size. No chain type is required for correctness.

- New mutation `Rect { type: "rect"; x; y; width; height }`, the coordinates are in the pixels of the image as it is at that point of the chain.
- Today the array is order-insensitive and allows one mutation per group. The new rule: mutations are applied in array order, a group may repeat when the chain needs it (for example `fitBox`, `rect`, `fitBox`). `assertCompatible` is replaced by a chain validator. An array that contains one mutation per group and no `rect` must produce exactly the same URL as today, so existing callers and the file-storage SDK keep working. This is a hard requirement and gets a regression test over every existing mutation combination.
- Resolution: walk the array with a running canvas size. A `rect` after a resize is back-projected into original coordinates (scale by `original size / current size`, with rounding that is clamped to the image). The following resize becomes the final `w`/`h`. Everything collapses to `rect=...&w=...&h=...` in one URL, the Lambda never sees the chain.
- Back-projection needs the original dimensions. `generateUrl` gets an optional `source: { width; height }`. Without it, a chain that needs the dimensions throws a clear error. A chain whose `rect` comes first (original coordinates) needs no dimensions.
- Rounding: back-projected coordinates are rounded to integers, the cropped result can differ by one pixel from a real sequential edit. Document it. The cache key is the final URL, so equivalent chains share one entry.
- Dev experience: add a fluent builder as a thin wrapper that builds the same `Mutation[]` and calls `generateUrl`. It reuses the existing mutation interfaces without their `type` field (props objects). Example target API:

  ```ts
  imageUrl({ baseUrl, path, assetsPathPrefix, source })
    .fitBox({ width: 500, height: 500, enlarge: true })
    .rect({ x: 0, y: 100, width: 500, height: 400 })
    .fitBox({ width: 250, height: 150, enlarge: false })
    .toWebp()
    .url();
  ```

  The array form and the builder must give identical URLs for identical input (tests assert it).

- Worked example (the user's): original 1000x1000, resize to 500x500, crop, resize to 250x150 (a 2x downscale of a 500x300 result). The user wrote the rect as `0,100,500,400`, which with `x,y,w,h` is 500x400, not 500x300. With `rect` 0,100,500,300 on the 500x500 canvas the chain becomes `rect=0,200,1000,600&w=250&h=150` on the original (scale 2). This case is a mandatory test, and the tests also cover the 500x400 reading.

### 3. Serve the original

- There is no flag today. Add `original=1` (own parameter, like `placeholder`). It short-circuits `processImage` before `sniff` and returns the bytes from S3 with the stored content type and the usual cache headers. All other parameters are ignored (or rejected with 400 when combined, decide in implementation, preferring 400 so mistakes are visible).
- `generateUrl`: new `original` mutation in the output group, incompatible with every other mutation.
- Size: a streamed Lambda response can be up to 200 MB, with bandwidth uncapped for the first 6 MB and 2 MBps after that (Lambda quotas page, verified). A 100 MB original would take about 50 s through the Lambda, so `original=1` for large files is slow and the function timeout must allow it. Alternative to decide in Task 3: answer `original=1` with a redirect to the plain S3-backed path, or keep non-image originals on the extension-based S3 behaviors (ADR-004) as today. `maxSourceBytes` does not apply because nothing is decoded.
- Document the difference to an empty mutation list (which re-encodes when smaller).

### 4. Focal point

- `fp-x`, `fp-y` (0 to 1) and `fp-z` with `fit=crop&crop=focalpoint`. Verified in the imgix docs: `fp-z` is a float from 1 to 100, default 1, each full step is 100 percent zoom (`fp-z=2` is 200 percent), suggested range 1 to 10, and the focal point needs `fit=crop` and `crop=focalpoint`. They are supplied by the caller. The optimizer does not detect anything for them.
- `fp-x` and `fp-y` set where the `fit=crop` box is anchored (`cropAnchor` accepts a fraction instead of 0, 0.5, 1). `fp-z` narrows the cover scale around the point.
- `generateUrl`: `focalPoint { x, y, zoom? }` as a position for `coverBox`. Detection and storage of the point is the job of the detection service.
- Optional automatic `crop=entropy` (imgix has the same value): a function in `native/src/ops.rs` (about 50 to 80 lines, estimated 1 to 2 KB of machine code, not measured) that splits the already decoded pixels into a grid, scores each cell by edge density or entropy and returns the weighted centroid. It runs inside the optimizer on the fly because the pixels are already there. Intended progression for users: `fit=crop` alone, then `crop=entropy`, and when that is wrong use the detection service and pass `fp-x`/`fp-y`. Measure size and time on Lambda before accepting (ADR needed).
- imgix `crop=faces`, `crop=edges` and `fit=facearea` stay unsupported (400). The optimizer never runs a model.

## Open questions

- Which reading of the worked example is intended: `0,100,500,300` (result 500x300, matches the stated 500x300) or `0,100,500,400` as written (result 500x400). Both are tested, the docs use `x,y,w,h` consistently.
- Should `original=1` combined with other parameters be 400 or ignore the rest.
- Is `crop=entropy` worth shipping before real-world feedback, or only `fp-*` first.
- Does the viewer request function (10 KB limit, ADR-004) still fit after `rect`, `fp-*` and `original` are added. Measure the bundled size.

## Outcome and deviations (2026-12-03)

### ADR numbers actually used

The plan expected ADR-014 for `rect`. ADR-014 was taken by multiple prefixes (file-storage work), so the numbers shifted. All are in `packages/image-optimizer/docs/`:

| ADR | Topic                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------- |
| 015 | `rect` source rectangle (pixels, fractions, `full`), clamping, 501 without the native module            |
| 016 | Mutation chains in `generateUrl`, `source`, the `imageUrl` builder                                      |
| 017 | `original=1` (stream through the Lambda, 400 when combined)                                             |
| 018 | Focal point `fp-x`, `fp-y`, `fp-z` with `crop=focalpoint`                                               |
| 019 | `crop=entropy` (shipped)                                                                                |
| 020 | `rect` fractions (the `rectFraction` mutation)                                                          |
| 021 | Full minification of the edge function and `rect` keywords (supersedes the keyword decision of ADR-020) |
| 022 | Performance measurements on the deployed sample stack                                                   |

### Additions that were not in the plan

- `rect` fractions and keywords. `rect` accepts fractions (a value with a decimal point), `full`, and the imgix keywords (`left`, `center`, `right` for `x`, `top`, `middle`, `bottom` for `y`). The SDK got the `rectFraction` mutation (`imageUrl(...).rectFraction(...)`) that keeps fractions in the URL when no `source` is needed. ADR-020 and ADR-021.
- `readImageDimensions` in `@beesolve/file-storage` (ADR-007 there) so a consumer can get `source` for chains. S3 object metadata is immutable (changing it needs a `CopyObject` onto itself, which emits a second `Object Created` event and races with the upload confirmation), object tags are too small and need another write permission, and `generateUrl` must stay a pure function that never calls S3. The function reads the image header with ranged `GetObject` requests (64 KiB, 256 KiB, 1 MiB) and applies EXIF orientation. The consumer persists the size. `publicUrl` and `signPrivateUrl` forward an optional `source` to `generateUrl`.
- Edge function size history: 10141 bytes before this plan was finished, 10229 bytes after the fractions (ADR-020, 11 bytes from the limit of 10240, so keywords were left out and error texts shortened), 6767 bytes after full minification (`minify: true`, identifiers and syntax, ADR-021). Keywords were added in the same step. This answers the open question about the size limit: it fits with room for 3473 bytes.
- Per-sample deploy scripts. The plan assumed the samples could use `packages/aws-env-loader`. It is a CLI that injects stack outputs and secrets into development commands and is not suited for deploy-time variables, so the samples got `deploy:imageOptimizer`, `cdk:imageOptimizer` and `destroy:imageOptimizer` in `packages/samples/package.json` (a CDK app with only that stack, `shared-dev` profile) instead.
- Visual test pages and `verify.ts` additions for chains, fractions and keywords, `original=1`, focal point and entropy (`packages/samples/imageOptimizer/featurePages.ts`, `testPages.ts`, `verify.ts`). `verify.ts` has 114 checks (106 before this work was finished).
- ADR-022 and `docs/how-to/performance.md` with measurements per operation (`packages/samples/imageOptimizer/scripts/measure.ts`).

### Open questions as decided

- Worked example: both readings are covered by tests. `x,y,w,h` is used consistently in the docs (`0,100,500,300` gives 500x300).
- `original=1` combined with any other supported parameter answers 400, at the edge as well (ADR-017). Parameters that canonicalize to their default do not count.
- `fp-*` without `crop=focalpoint` answers 400, `crop=focalpoint` without `fit=crop` answers 400, out-of-range values answer 400 (ADR-018).
- `crop=entropy` shipped (ADR-019). It answers 400 for animated images, without `fit=crop`, and combined with `fp-*` or edge values.
- The edge function fits (6767 of 10240 bytes).

### Performance finding (ADR-022)

`rect` skips size buckets and decodes the whole original on every cache miss. On the 12 MP sample photo that is about 2.9 seconds of Lambda duration against 0.1 to 0.2 seconds for a resize, and 7.4 seconds for a 5000x4000 rect on the 24 MP photo. Entropy costs nothing measurable on top of `fit=crop`. Size bucket selection for `rect` stays in Future Work and now has a number behind it. Update: done in ADR-025, see the status line.

Open problems found by the measurements (not fixed, they need a decision): (1) a Lambda timeout is answered by the Function URL with HTTP 200, a JSON body (`Sandbox.Timedout`) and no `Cache-Control`, and CloudFront caches it for `cacheTtl`, so one timed out miss becomes a permanent broken image until invalidation. A candidate fix is `defaultTtl` 0 in the cache policy, because the handler sets `Cache-Control` itself. (2) A `rect` over the whole of a 48 megapixel original (within `maxPixels`) takes 28 to 30 seconds, the default timeout. (3) `original=1` streamed faster than the documented 2 MBps (100 MB in 18 seconds), the documented rate stays as the planning figure.

### What is not verified

- Visual output of `crop=entropy` on photos other than the four samples.
- `bun test` of the full package was not run in this session because it rebuilds `dist` without `native.node`. The native tests need the host build.
- The CI workflows for the native build were never run (unchanged from the image optimizer plan).
- The latency figures in ADR-022 come from one client location (CloudFront edge `SFO53-P8`, origin in eu-central-1), they are indicative.

## Execution Instructions

Same rules as `.kiro/plans/file-storage.md` (Execution Instructions). Check gates after every task: `bun run check`, `bun run type-check`, `bun test`. Tests that need the native binary use the host build (`cargo build --release` in `native/`) or `IMAGE_OPTIMIZER_NATIVE_PATH` and skip when missing. The package is 0.x, so breaking changes are a `minor` changeset. Read `package.json` for the package name (`@beesolve/image-optimizer`).

## Tasks

### Task 1: `rect` parameter, geometry and pipeline

- [x] Add `rect` to `supportedQueryKeys`, normalize to `x,y,w,h` integers, 400 for malformed values
- [x] Clamp in geometry as documented, 400 when no pixels remain
- [x] `computeGeometry` returns `sourceRect`, pipeline crops first through the native module
- [x] 501 without the native module
- [x] Skip size buckets for `rect` requests
- [x] Tests against real `Bun.Image` and the host native build: in range, each clamped case, empty result, combined with `fit=crop`, `rot`, `flip`, `dpr`
- [x] ADR-014 (supersedes the pipeline order of ADR-013), README and how-to documentation of the clamping rules

**Acceptance criteria:** documented clamping behavior is covered by tests, check gates pass.

---

### Task 2: Order-aware chains in `generateUrl`

- [x] `Rect` mutation, running canvas size, back-projection, optional `source` dimensions
- [x] Repeating groups allowed only when needed by a chain, regression test proving every existing one-per-group array yields the same URL as before
- [x] Fluent builder over the same array, test that both surfaces are identical
- [x] The worked example as a test
- [x] Update `docs/how-to/generate-urls.md` and DOCS.md keywords

**Acceptance criteria:** arrays without `rect` are byte-identical to the previous output, chains collapse into one canonical URL, check gates pass.

---

### Task 3: `original=1`

- [x] Parameter, edge function, pipeline short-circuit, `original` mutation
- [x] Tests for content type, cache headers and large files
- [x] Documentation (ADR-017: stream through the Lambda, 400 when combined)

---

### Task 4: Focal point (`fp-x`, `fp-y`, `fp-z`)

- [x] Parameters and `crop=focalpoint`, geometry anchor from fractions, zoom
- [x] `focalPoint` position for `coverBox`
- [x] Tests and documentation

---

### Task 5 (optional): `crop=entropy`

- [x] Rust function in `ops.rs`, binary size and timing measured and recorded in ADR-019 (Lambda timing not measured, host timing only)
- [x] Decide to ship or drop based on the measurements and a visual check on the sample photos: shipped (ADR-019)

### Task 6: `rect` fractions and keywords (added)

- [x] `rectFraction` mutation, fractions and `full` in the URL, canonical form with decimal points (ADR-020)
- [x] Keywords for `x` and `y` (ADR-021)
- [x] Tests, README and how-to documentation

---

### Task 7: Edge function size (added)

- [x] Full minification of `dist/edge/function.js`, `handler` wrapper after identifier mangling, tests run on the built output (ADR-021)

---

### Task 8: Deploy, verify and measure (added)

- [x] Deploy `SamplesImageOptimizer`, `verify.ts` 114 of 114 checks
- [x] Measure cost per operation on the deployed distribution, ADR-022, `docs/how-to/performance.md`, README section "Performance and cost per operation"

## Future Work (out of scope)

- Faces and objects (see `.kiro/plans/focal-point-detection.md`).
- Done (2026-12-03, ADR-025): size bucket selection for `rect` requests, together with an uncompressed PNG transport to the native module. Not adopted from the same request: a 25 megapixel cap and a rule against using the original for mutations, see ADR-025 sections 4 and 5.
- Done (2026-12-03, ADR-026): `maxOutputPixels` (the 25 megapixel cap, on the output), the explanation of the WebP slowdown on Lambda (libwebp partition 0 restarts, spike results in `docs/research/webp-encode-lambda-results.md`) and the native `encodeWebp` with `partition_limit` for outputs of 40 megapixels and more.

### Remaining open items after ADR-026

- Outputs between 25 and 40 megapixels (reachable with a raised `maxOutputPixels`) still use `Bun.Image` and can hit the libwebp restarts (10 to 25 seconds at quality 63 and above). A probe encode or a per-quality threshold would close it, not done (see ADR-026, alternatives).
- Between 40 and about 47 megapixels at quality 45 the native path makes files up to 24 percent larger than the default encode would (no restarts there), accepted.
- The 40 megapixel threshold and the `partition_limit` formula were fitted on one photo and one synthetic picture. Other content (large flat areas, line art) was not measured.
- A 4096 MB function could not be tested (account limit 3008 MB). `thread_level` and more memory had no effect at 1024 to 3008 MB.
- `generateUrl` does not know `maxOutputPixels`, URLs over the limit are built and answer 400.
- `maxOutputPixels` above `maxPixels` is effectively limited by `maxPixels` (422 naming `maxPixels`), not validated by the construct.
- No automated test runs a 40 megapixel encode on Lambda, the deployed numbers in ADR-026 were taken by temporarily raising the limit of the sample function.
