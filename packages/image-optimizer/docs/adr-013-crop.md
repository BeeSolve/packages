# ADR-013: Crop

## Status

Accepted

## Context

`Bun.Image` has no crop (ADR-007). `fit=crop` with `crop` is imgix's way to produce an exact box from any image, for avatars, cards and thumbnails.

## Decision

- `fit=crop` scales the image to cover the box (`max(w / width, h / height)`) and cuts the box out of it. It needs `w` and `h`, may enlarge, and `dpr` multiplies the box.
- `crop` accepts `top`, `bottom`, `left`, `right` and `center`, at most one per axis, in any order and case. Canonical form: vertical edge first (`top,left`), `center` and the empty value are dropped. `crop=faces`, `entropy`, `edges`, `focalpoint`, contradicting edges (`top,bottom`) and `crop` with a `fit` other than `crop`, `fill` or `fillmax` answer 400.
- Geometry stays a pure function: it returns the size to resize to (`resize`), the crop rectangle in that size and the final `output` size. `requiredScale` is the cover scale, so size buckets keep enough pixels for the crop.
- Pipeline order for stills and animations: rotate, flip, resize, crop, pad, background. `Bun.Image` does rotate, flip and resize, the module does the rest.
- `generateUrl`: `coverBox` with a required `position` (`center`, `top`, `bottom`, `left`, `right`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`).
- `blur` stays unsupported (400).

## Rationale

### 1. Crop after resize

Cutting from the resized image moves far fewer pixels through the module than cutting from the original, and the size buckets already provide a small input.

### 2. Edges only

Face and subject detection need a model. Edge anchors cover the common cases without one, and unsupported values fail loudly instead of returning a centred crop.

## Consequences

- Cropped images need the native module. Without it the function answers 501.
- Rounding: the cover size is rounded and never smaller than the box, the crop offset is rounded.

## Alternatives Considered

### Crop the original at full resolution

Exact, but moves the whole original through the module for every size.

### Accepting `crop` values and ignoring unknown ones

Matches imgix fallback chains, but hides the difference between a supported and an unsupported mode.
