# ADR-018: Focal Point (`fp-x`, `fp-y`, `fp-z`)

## Status

Accepted. Extends ADR-013 (crop anchors).

## Context

`fit=crop` (ADR-013) keeps one of nine edge anchors. Callers that know where the subject is (an editor, or a detection service, see `.kiro/plans/focal-point-detection.md`) cannot say "keep this point". imgix offers `crop=focalpoint` with `fp-x`, `fp-y` and `fp-z`. The optimizer must not detect anything itself.

## Decision

- New `crop` value `focalpoint`, valid with `fit=crop` only. New parameters `fp-x` and `fp-y` (0 to 1, default 0.5) and `fp-z` (1 to 100, default 1). `fp-z` has imgix semantics: every full step is 100 percent zoom, so `fp-z=2` is 200 percent.
- Geometry: the cover scale is multiplied by `fp-z`, the image is resized to that size, and the box is centred on `(fp-x * width, fp-y * height)` of the resized image and clamped so the window stays inside the image. `cropAnchor` now returns fractions of the free space (0, 0.5, 1 for edges, a computed fraction for a focal point), the crop offset is `round(free * fraction)`. At `fp-z=1` and the default point the result equals the centre anchor.
- `requiredScale` and the bucket choice use the resized (zoomed) dimensions, so a bucket always has enough pixels for the zoom.
- Validation and canonical form (also in the edge function): any `fp-*` key with a non-empty value requires `crop=focalpoint`, otherwise 400, even at the default value. `crop=focalpoint` requires `fit=crop` and can not be combined with edge values. Values must be plain decimals in range. Each value is rounded to at most 4 decimals and trailing zeros are dropped. Defaults are dropped, and `crop=focalpoint` is dropped when no `fp-*` value remains, so the request shares a cache entry with plain `fit=crop`.
- The zoomed image is held in memory. A request whose zoomed size exceeds `maxPixels` answers 400 before any pixel work (still images and animations).
- `generateUrl`: `coverBox.position` accepts `FocalPoint { x, y, zoom? }` next to the string positions. The URL carries `crop=focalpoint`, `fp-x`, `fp-y` and `fp-z` when the zoom is above 1, in the canonical form. Existing URLs are unchanged. `padBox` does not accept it. `ImageParams` keeps `fp-*` optional (no defaults), the defaults live in `focalPointRanges` in `query.ts`.
- `faces`, `edges` and `fit=facearea` stay 400.

## Rationale

### 1. 400 for fp-* without crop=focalpoint

imgix ignores `fp-*` without `crop=focalpoint`. Ignoring would hide a forgotten `crop` and create separate cache entries for identical images. An error is visible at once, and generated URLs never trip it.

### 2. Four decimals

0.0001 of the image is below one pixel for sources up to 10000 px, the largest allowed output is 8192. Rounding in the cache key stops callers from creating a new cache entry for every float noise digit. Trimming zeros and dropping defaults keeps `0.50`, `.5` and no parameter on one entry.

### 3. Window clamped, not the point moved

Centring on the point and clamping the offset is the imgix behavior and gives a deterministic, local rule: the result is the nearest window that fits.

### 4. Resize then cut

The existing pipeline resizes the whole image to the cover size and then cuts the box. Zoom only changes the cover size, so no new pipeline step and no change in the Rust module. The cost is memory for the zoomed image, which the `maxPixels` check bounds. Cutting the source window first and resizing it to the box would use less memory but needs source-pixel rounding rules and would skip size buckets like `rect`.

### 5. Edge function size

The edge bundle grew to 9988 bytes (limit 10240). Messages were shortened and the three keys share one normalizer to stay under the limit, so the next parameter needs a size review first.

## Consequences

- One more `crop` value, three parameters, the edge function has 252 bytes left.
- A high `fp-z` forces a larger bucket or the original, and can answer 400 on small `maxPixels`.
- Detection stays outside the optimizer, so callers store and pass the point.

## Alternatives Considered

### Ignore fp-* without crop=focalpoint

Rejected, see Rationale 1.

### Crop the source window first

Rejected, see Rationale 4.

### More decimals or raw floats in the cache key

Rejected, see Rationale 2.

## References

- imgix Focal Point Crop: https://docs.imgix.com/en-US/apis/rendering/focal-point-crop
