# ADR-016: Order-Aware Mutation Chains in `generateUrl`

## Status

Accepted

## Context

`generateUrl` took at most one mutation per group in any order. With `rect` (ADR-015) callers want sequences such as resize, cut a region of the resized image, resize again. The optimizer must keep seeing one flat set of parameters, so the chain has to be computed in the SDK.

## Decision

- The array stays the only data model. An array without `rect` takes the old path unchanged, so existing URLs and error messages stay byte-identical (regression test over 6048 combinations recorded before the change).
- An array with `rect` is a chain applied in array order. `resolveChain` (`src/urlChain.ts`) tracks the running canvas size and the mapping to the original (offset and scale per axis), back-projects each `rect` and rounds every edge once at the end.
- The size mutation after the last `rect` becomes `w` and `h`. When none follows and the canvas differs from the original region, the canvas size is written as `w` and `h`. `enlarge: false` after a resize is resolved against the canvas size and written as an explicit enlarging fit, because `fit=max` would cap at the size of the original region.
- Optional `source: { width, height }`. It is required only when a size mutation comes before a `rect`. A chain starting with `rect` needs none, `rect` after `rect` is a plain offset.
- Size mutations may repeat only with a `rect` between two of them.
- The optimizer order is rect, rotate, flip, resize. `rotate` and `flip` must therefore come after every `rect` and before the size mutation. `pixelRatio` multiplies the final size and must come after the last size mutation. `coverBox` and `padBox` crop or pad and can not be mapped back, so they must follow the last `rect`. Everything else throws an error that names the mutations. `pixelRatio` with a resolved `enlarge: false` and `padBox` with `enlarge: false` after a resize throw too, because the cap would change meaning.
- `imageUrl(props)` is an immutable fluent builder over the same array, it adds no behavior.

## Rationale

### 1. One flat URL

The cache key is the final URL, so equivalent chains share one entry and the Lambda needs no chain parser.

### 2. Rejecting instead of approximating

Rotating a rect or applying `rotate` after a resize would silently give a different picture than the chain says. Throwing with the mutation names is cheaper than wrong output.

### 3. Rounding

Back-projection rounds to whole pixels, so the cut can differ by one pixel from a sequential edit. Rounding each edge (not the width) keeps adjacent regions gap-free.

## Consequences

- Callers must pass `source` for resize-then-rect chains.
- The URL can carry an explicit `w` and `h` that the user did not write.

## Alternatives Considered

### Send the chain to the optimizer

Needs a new parameter grammar, a cache key per chain and several native passes.

### Support rotate inside chains by rotating rect coordinates

Possible with the source size, but adds many cases for little use. Can be added later without changing existing URLs.
