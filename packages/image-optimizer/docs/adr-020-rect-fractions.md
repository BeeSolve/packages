# ADR-020: Fractions and `full` in `rect`

## Status

Accepted. Extends ADR-015 (integers only) and ADR-016 (chains). The keyword decision is superseded by ADR-021, the size notes are amended by it.

## Context

ADR-015 accepted four integers and left floats and keywords as an additive step. imgix accepts for `x` and `y` integers, floats (fractions of the image, `0.5` puts the edge at the centre) or keywords (`left`, `center`, `right`, `top`, `middle`, `bottom`), and for `w` and `h` integers, floats (fractions) or `full`. imgix does not document how `1` and `1.0` differ. Callers want a region that does not depend on the pixel size of the original, and the viewer request function has a 10240 byte limit (ADR-004), which was at 10141 bytes.

## Decision

- Ambiguity rule: the written form decides. A plain integer is pixels, a number with a decimal point is a fraction. `rect=0,0,1,1` is one pixel, `rect=0,0,1.0,1.0` is the whole image. Pixels and fractions can be mixed per value. Forms like `1/2` and `.5` are rejected.
- `full` is accepted for `w` and `h` only. It is the whole width or height (then clamped by `x`).
- Keywords are not supported (400). Superseded by ADR-021, which adds them with the imgix semantics (`center` is `(size - rect size) / 2`) after the edge function was minified.
- Canonical form in the URL and cache key: fractions keep their decimal point, are rounded to 4 decimals and trailing zeros are trimmed down to one decimal (`0.50` to `0.5`, `1.00` to `1.0`, `0.00004` to `0.0`). Integers lose leading zeros. `full` is lowercased. A `w` or `h` that is `0` pixels, or a fraction that rounds to `0.0`, answers 400 at the edge. A fraction accepts up to 3 integer digits and up to 9 decimals as input.
- Resolution happens in geometry: `clampRect` takes values of `number | { fraction } | "full"` and resolves them against the oriented source size with `Math.round(fraction * size)`. The same clamping rules apply afterwards (`x` and `y` inside the image, `w` and `h` cut to what remains, 400 when empty). A fraction `w` is a fraction of the image width, not of the space left after `x`.
- SDK: a new mutation `rectFraction { x, y, width, height }` with `width` and `height` possibly `"full"`. `rect` keeps pixels only, so every existing array and URL stays byte-identical (the regression fixture is unchanged). Alternative field shapes on `rect` were rejected, see below.
- Chains: a resize scales each axis independently, so a fraction of the resized canvas is the same fraction of the original. This holds for `fitBox`, `fitWidth`, `fitHeight` and `stretch` (stretch scales the axes differently, which still keeps per-axis fractions). It does not hold for `coverBox` and `padBox`, which crop or pad, so they before a `rectFraction` throw. A single `rectFraction` is therefore passed into the URL as written and needs no `source`. The final size is the size mutation after it. Where the size of the result depends on the canvas, which is a size mutation before it and either none after it or an `enlarge: false` after it, `source` is required and the error says so. With `source` the canvas is tracked like for `rect` (size written as `w` and `h`, `enlarge: false` resolved against the canvas).
- A `rectFraction` together with any other `rect` or `rectFraction` needs `source`. The fraction is resolved to pixels of the canvas at that point and the chain collapses to pixels of the original like ADR-016. Composing fractions without `source` would ignore clamping of the earlier rect.
- Edge function size: the bundle grew by the fraction grammar, so the existing code was shrunk to stay under 10240 bytes (see Consequences).

## Rationale

### 1. Written form as the rule

The URL is the cache key and has to carry the distinction. A decimal point is the only marker that survives canonicalization without new syntax and that imgix users already write (`0.5`). The cost is that `1.0` and `1` differ, which is documented.

### 2. Fractions stay in the URL

Resolving fractions in the SDK would need `source` for every URL and would lose the scale invariance. The optimizer knows the real size, so it resolves them.

### 3. A separate mutation

A `rect` field that is either a pixel or a fraction would force every consumer of the type to narrow, and a number such as `1` would be ambiguous in TypeScript too. A distinct mutation type makes the unit explicit and keeps `rect` unchanged.

## Consequences

- A fractional first `rect` makes resized variants and the original share one region, so responsive images stay consistent.
- Rounding: pixels are `Math.round(fraction * size)`, so a region can differ by one pixel from the exact fraction. Fractions with the same canonical form share a cache entry, `1` and `1.0` do not.
- Tracking the canvas with `source` rounds the canvas size, so the written final `w` and `h` can differ by one pixel from the optimizer's own rounding.
- The edge function was 10141 bytes and is now 10229 bytes after removing duplicated code (a second `safeDecode` copy in `edge.ts`, merged `fm`/`flip` and `original`/`placeholder` branches in `normalizeValue`) and shortening the `rect` error message. There were only 11 bytes left (ADR-021 minifies the bundle to 6767 bytes), the next feature in `query.ts` has to shrink something first (candidates: `normalizeRotation`, `normalizeColor`, error texts). `bun run build` fails above 10240 bytes.

## Alternatives Considered

### `unit: "fraction"` on `rect`

Needs a discriminated union on the existing mutation and silently changes the meaning of the same numbers. Rejected for the separate mutation.

### Fractions as numbers below or equal to 1

`rect=0,0,1,1` would mean the whole image and one pixel could not be written. Rejected, the decimal point is explicit.

### Keywords

Cost bytes in the edge function and need a second resolution step. Deferred, added in ADR-021.

## References

- imgix, Source Rectangle Region: https://docs.imgix.com/en-US/apis/rendering/size/source-rectangle-region
