# ADR-019: Entropy Crop (`crop=entropy`)

## Status

Accepted. Extends ADR-018 (focal point geometry).

## Context

`fit=crop` keeps an edge anchor (ADR-013) or a point the caller supplies (ADR-018). Callers without a stored point get the centre. imgix has `crop=entropy`, which picks the busiest part. The optimizer has the decoded pixels already, so a cheap heuristic can run in the native module. The plan (`.kiro/plans/image-optimizer-rect-and-chain.md`, Task 5) required measuring binary size and time first and dropping the feature when size grew by more than about 20 KB or the 6000x4000 time exceeded about 100 ms.

## Decision

Ship it.

- `crop=entropy` is a new `crop` value, valid with `fit=crop` only. It can not be combined with `fp-*` (400, "needs crop=focalpoint"), edge values (400) or `focalpoint` (400). Animated images answer 400, because a point per frame would make the crop jump. Without the native module it answers 501 like `fit=crop`.
- `ops::entropy_focal_point(rgba, width, height)` returns the focal point as fractions. The image is split into a 16x16 grid (fewer cells for tiny images). Each cell is scored by the mean luma gradient (`|l - l_right| + |l - l_below|`, integer luma weights 77/150/29) over the samples in it. The point is the centroid of the cell centres weighted by the squared score. A flat image gives (0.5, 0.5). Large images are sampled with a stride so that at most about 1 million pixels are read.
- The score is edge density, not Shannon entropy. It is cheaper (no histograms), deterministic, and ranks busy areas the same way for photos.
- The step runs inside `ops::apply` after the resize and before the crop, on the pixels that are already there. `StepOptions.entropy` (new optional flag) tells it to replace the offset of the `crop` window by the window centred on the point and clamped to the image (`window_offset`, the same rule as `focalAnchor` in `geometry.ts` at `fp-z=1`). The TypeScript geometry still returns the centre crop, only its size is used. No second PNG round trip is needed.
- Edge function: `crop=entropy` passes `normalizeCrop`, `fit=crop` is checked next to the focal point checks, and the crop error message names the new value. The `fp-*` rule from ADR-018 already rejects the combination. The key stays in the canonical query, so it is its own cache entry.
- `generateUrl`: `coverBox.position` accepts `"entropy"` (type `EntropyPosition`, not added to `positions`, so `padBox` rejects it at compile time). It writes `crop=entropy`. Existing URLs are unchanged (`tests/fixtures/urlRegression.json` is untouched and its test passes).

## Measurements

Taken on the host (Apple silicon, arm64 macOS, release profile with LTO) unless noted.

| What                                        | Before          | After           | Change                |
| ------------------------------------------- | --------------- | --------------- | --------------------- |
| Native binary, Linux arm64 (Docker, AL2023) | 1,389,896 bytes | 1,389,896 bytes | 0 (different content) |
| Native binary, host dylib (macOS arm64)     | 1,300,176 bytes | 1,300,240 bytes | +64 bytes             |
| CloudFront Function bundle (`function.js`)  | 9,988 bytes     | 10,141 bytes    | +153, 99 bytes left   |

The Linux files differ byte for byte, the size is equal because the sections are page aligned. The code added is far below 20 KB.

Runtime of `entropy_focal_point` on decoded RGBA with random content (worst case for the gradient sums), five runs each, release build, host:

| Decoded size | Time          | Samples read |
| ------------ | ------------- | ------------ |
| 640x360      | 0.4 to 0.8 ms | all 230,400  |
| 2000x2000    | about 2.0 ms  | about 1.0 M  |
| 6000x4000    | about 2.0 ms  | about 0.96 M |

The pipeline runs it on the cover-scaled image (the output size, usually well below the source), so the real input is typically the 640x360 case or smaller. Lambda timing was not measured. The host numbers are two orders of magnitude below the 100 ms limit, so a slower Lambda core does not change the decision.

Placement check on the four sample photos (`packages/samples/imageOptimizer/photos`, 4032x3024, 5712x4284, 4032x3024, 3024x4032), cover-scaled and compared with the centre crop. The offset is found by matching the output against the scaled image:

| Photo | Window  | Free space | Offset chosen | Centre would be |
| ----- | ------- | ---------- | ------------- | --------------- |
| 01    | 400x400 | 133 px (x) | 99            | 67              |
| 02    | 400x400 | 133 px (x) | 29            | 67              |
| 03    | 400x400 | 133 px (x) | 101           | 67              |
| 04    | 400x400 | 133 px (y) | 91            | 67              |
| 01    | 800x300 | 300 px (y) | 144           | 150             |
| 01    | 300x600 | 500 px (x) | 288           | 250             |
| 02    | 800x300 | 300 px (y) | 283           | 150             |
| 04    | 800x300 | 767 px (y) | 457           | 384             |

Viewing the 400x400 results: photo 01 (a tree frame around a village and vineyard) moves right toward the foliage, keeps the church tower and most of the vineyard, and loses some of the left trunk. Photo 02 (clouds above a hedge) moves left, keeping the cloud edges and the bare tree, which is a fair result. The point is clearly not the semantic subject. It follows contrast and texture, so dense leaves pull it. Treat it as a better default than the centre for texture-rich photos, not as subject detection.

## Rationale

### 1. Size and time are negligible

Zero growth of the Linux binary and about 2 ms at 6000x4000 are far inside the limits that were set. The only tight resource is the CloudFront Function (99 bytes left of 10240), so the edge change is three small edits and no new parameter keys.

### 2. Stride sampling bounds the time

Reading at most about 1 million pixels keeps the time flat for large inputs. Detail is judged at the scale of the grid (1/16 of the image), so a stride of up to 5 pixels on a 6000x4000 image loses nothing that matters at that scale.

### 3. Flag in the native step instead of a second call

Returning the point to TypeScript would need a second PNG decode and encode, or a native function with its own input. Doing it in `apply` costs one pass over data that is already decoded.

### 4. 400 for animations

`transformAnimation` applies the steps to every frame. A point per frame makes the window jump. Computing the point on the first frame only needs another path through the native module, which is not worth it before there is demand.

## Consequences

- One more `crop` value, one native flag, about 70 lines of Rust with four unit tests.
- The edge function has 99 bytes left. The next parameter needs a size review first, or shrinking of existing messages.
- Results depend on the heuristic. Changing the grid or the weighting changes which crop a URL produces, and the CDN caches the old results until the TTL ends. Treat a change as a visible change.
- The point is recomputed on every uncached request. It is not stored.

## Alternatives Considered

### Shannon entropy per cell

Rejected. A 256-bin histogram per cell is slower, and for photos it ranks cells like edge density does, with more code.

### Weight by score instead of squared score

Rejected. Linear weights pull the centroid toward the centre of any image with texture everywhere. Squaring emphasises the busiest cells.

### Subject detection

Out of scope, see `.kiro/plans/focal-point-detection.md`. Callers who know the subject pass `fp-x` and `fp-y`.

## References

- imgix `crop=entropy`: https://docs.imgix.com/en-US/apis/rendering/size/crop
