# ADR-015: Source Rectangle (`rect`)

## Status

Accepted. Supersedes the pipeline order of ADR-013. The decision to skip size buckets for `rect` and the cost described under Consequences are superseded by ADR-025: `rect` selects a bucket by the scale of the region and the native transport is uncompressed PNG.

## Context

`fit=crop` (ADR-013) cuts the box at one of nine edge anchors. Callers cannot say "use exactly this region". imgix offers `rect=x,y,w,h` for it. ADR-013 fixed the order rotate, flip, resize, crop, pad, background, which has no place for a crop of the original.

## Decision

- `rect=x,y,w,h` selects a region of the original in pixels, after EXIF orientation and before `rot`. Phase 1 accepts four integers only. Floats and the imgix keywords (`left`, `center`, `full`, ...) answer 400 and can be added later without changing integer URLs.
- The canonical form is `x,y,w,h` without leading zeros or spaces. `x` and `y` may be 0, `w` and `h` must be at least 1 (checked at the edge).
- Clamping: `x` and `y` must lie inside the image, `w` and `h` are cut to the remaining pixels. A region without pixels (`x >= width`, `y >= height`) answers 400. imgix does not document out-of-range behavior, so this is our own rule.
- New pipeline order: source crop (`rect`), rotate, flip, resize, crop (`fit=crop`), pad, background. This replaces the order in ADR-013.
- `computeGeometry` stays pure. The clamped rectangle is the effective source, so `oriented`, `requested` and `requiredScale` are computed from the region size, and the result carries `sourceRect`. `clampRect` is exported so the pipeline can answer 400 before any pixel work.
- The pipeline cuts the region through the native module `compose` (crop only) on the decoded original, and continues with `Bun.Image` for rotate, flip and resize. The Rust code is unchanged.
- Size buckets are skipped for `rect` requests: the region is cut from the original.
- `rect` needs the native module (501 without it) and answers 400 for animated images, whose native path has no source-crop step.

## Rationale

### 1. No Rust change

`compose` already crops a rectangle. Cropping first through a separate `compose` call keeps the native module and its size unchanged.

### 2. Cutting first

A region of the original is only meaningful in original coordinates. Cutting after resize would make the URL depend on the output size.

### 3. Skipping buckets

A bucket is a uniform downscale of the whole image. A small region of it would lose detail the region could have kept. Selecting a bucket by the scale the region needs is possible later.

## Consequences

- A `rect` cache miss decodes the original, encodes the full original to PNG for the native call, crops, and decodes again. This costs more than a plain resize from a bucket.
- Two native passes happen when `rect` is combined with `fit=crop`, `fit=fill` or a background.
- Clients can not use `rect` on animations until the animation path gets a source-crop step.

## Alternatives Considered

### Back-project the rect into the resized image

Cheaper with buckets, but rounding changes the region and equal URLs would depend on the bucket chosen.

### Add a source-crop step to the Rust `Steps`

One pass and animations supported, but a native change, rebuild and size check for a first phase.

### Clamp everything and never answer 400

An empty region would silently return a 1x1 or the whole image, which hides a wrong URL.

## References

- imgix, Source Rectangle Region: https://docs.imgix.com/en-US/apis/rendering/size/source-rectangle-region
