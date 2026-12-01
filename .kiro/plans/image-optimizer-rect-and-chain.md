# Image Optimizer: `rect`, chained mutations, original, focal point (`@beesolve/image-optimizer`)

## Status: Not started. Investigation done, decisions below are agreed with the user unless listed under Open questions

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

## Execution Instructions

Same rules as `.kiro/plans/file-storage.md` (Execution Instructions). Check gates after every task: `bun run check`, `bun run type-check`, `bun test`. Tests that need the native binary use the host build (`cargo build --release` in `native/`) or `IMAGE_OPTIMIZER_NATIVE_PATH` and skip when missing. The package is 0.x, so breaking changes are a `minor` changeset. Read `package.json` for the package name (`@beesolve/image-optimizer`).

## Tasks

### Task 1: `rect` parameter, geometry and pipeline

- [ ] Add `rect` to `supportedQueryKeys`, normalize to `x,y,w,h` integers, 400 for malformed values
- [ ] Clamp in geometry as documented, 400 when no pixels remain
- [ ] `computeGeometry` returns `sourceRect`, pipeline crops first through the native module
- [ ] 501 without the native module
- [ ] Skip size buckets for `rect` requests
- [ ] Tests against real `Bun.Image` and the host native build: in range, each clamped case, empty result, combined with `fit=crop`, `rot`, `flip`, `dpr`
- [ ] ADR-014 (supersedes the pipeline order of ADR-013), README and how-to documentation of the clamping rules

**Acceptance criteria:** documented clamping behavior is covered by tests, check gates pass.

---

### Task 2: Order-aware chains in `generateUrl`

- [ ] `Rect` mutation, running canvas size, back-projection, optional `source` dimensions
- [ ] Repeating groups allowed only when needed by a chain, regression test proving every existing one-per-group array yields the same URL as before
- [ ] Fluent builder over the same array, test that both surfaces are identical
- [ ] The worked example as a test
- [ ] Update `docs/how-to/generate-urls.md` and DOCS.md keywords

**Acceptance criteria:** arrays without `rect` are byte-identical to the previous output, chains collapse into one canonical URL, check gates pass.

---

### Task 3: `original=1`

- [ ] Parameter, edge function, pipeline short-circuit, `original` mutation
- [ ] Tests for content type, cache headers and large files
- [ ] Documentation

---

### Task 4: Focal point (`fp-x`, `fp-y`, `fp-z`)

- [ ] Parameters and `crop=focalpoint`, geometry anchor from fractions, zoom
- [ ] `focalPoint` position for `coverBox`
- [ ] Tests and documentation

---

### Task 5 (optional): `crop=entropy`

- [ ] Rust function in `ops.rs`, binary size and Lambda timing measured and recorded in an ADR
- [ ] Decide to ship or drop based on the measurements and a visual check on the sample photos

## Future Work (out of scope)

- Faces and objects (see `.kiro/plans/focal-point-detection.md`).
- Size bucket selection for `rect` requests (Task 1 skips buckets).
