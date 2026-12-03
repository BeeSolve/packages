# ADR-021: Minify the edge function fully and add `rect` keywords

## Status

Accepted. Supersedes the keyword decision of ADR-020. Amends the size notes of ADR-004 and ADR-020.

## Context

The CloudFront Function bundle (`dist/edge/function.js`, built from `src/edge.ts`, `src/query.ts` and `src/accept.ts` by `build.ts` with esbuild) has a hard limit of 10240 bytes (ADR-004). After ADR-020 it was 10229 bytes. To fit the `rect` fractions, `rect` keywords were left out (400) and error texts were shortened. `build.ts` minified whitespace only (`minifyWhitespace: true`, `minifySyntax: false`, `minifyIdentifiers: false`), so every identifier and statement was shipped as written.

## Decision

- `build.ts` uses `minify: true` (whitespace, syntax and identifiers). The `supported` table for the CloudFront JavaScript runtime 2.0 stays, so esbuild still lowers or rejects syntax the runtime does not list, also in the syntax minifier.
- Identifier mangling renames the exported `handler`. The build reads `export { x as handler }` from the output, removes it and appends `function handler(e){return x(e)}`, so CloudFront finds the global function it calls.
- `mangleProps` is not used. The bundle reads and writes properties of the CloudFront event (`request.uri`, `querystring`, `headers`, `multiValue`, `value`, `statusCode`, `statusDescription`, `body`) and shares property names (`value`, `error`) with internal result objects. A reserved list would have to be kept in sync with the CloudFront event shape and the saving was not needed.
- `rect` accepts the imgix keywords: `left`, `center`, `right` for `x` and `top`, `middle`, `bottom` for `y`. A keyword for the other axis or for `w` and `h` answers 400. Semantics from the imgix documentation (rect, verified): `left` and `top` are 0, `center` and `middle` are half of the difference of the image size and the rect size, `right` and `bottom` are that difference. The rect size is the resolved width or height cut to the image size, so a region larger than the image gives 0 for every keyword. `Math.round` is used for the half.
- Canonical form: the keyword is kept as written, lowercased, in the cache key (`rect=center,middle,0.5,full`). Existing URLs are unchanged, the regression fixture is untouched.
- SDK: `rectFraction.x` accepts `number | "left" | "center" | "right"`, `rectFraction.y` accepts `number | "top" | "middle" | "bottom"`. `rect` stays pixels. Keywords keep the scale invariance of fractions, so a single `rectFraction` with keywords passes into the URL after a resize without `source`. In chains that need pixels, the keyword is resolved by `clampRect` against the canvas at that point.
- `clampRect` resolves the width and height first (cut to the image) and then `x` and `y`, because the keywords need the rect size. The result for numbers and fractions is the same as before.
- The `rect` error message names the keywords again.

## Rationale

### 1. Where the bytes were

Measured with esbuild on the bundle with the keywords added (raw output including the `export` statement):

| Settings                                   | Bytes | Limit 10240 |
| ------------------------------------------ | ----- | ----------- |
| Whitespace only (before)                   | 10494 | over by 254 |
| Whitespace and identifiers                 | 7349  | fits        |
| Whitespace and syntax                      | 9831  | fits        |
| Whitespace, syntax and identifiers (after) | 6756  | fits        |

The built file is 6767 bytes, 11 bytes more than the table because of the `handler` wrapper. Without the keywords the figures were 10229 (before) and 6605 (after).

Per module in the minified bundle (keywords included): `src/query.ts` 5480 bytes, `src/edge.ts` 856, `src/accept.ts` 397. The query module is the cost. Identifier mangling alone saves about 3145 bytes, syntax minification alone about 663 bytes, both together 3738 bytes.

### 2. Tree shaking was already fine

esbuild bundles only what `edge.ts` reaches. Exports that `edge.ts` does not reach are dropped: `cropPositions` (its `top,left` strings are absent from the bundle). `query.ts` has no top-level side effects. Splitting the module would save at most a few dozen bytes and would duplicate or separate logic, so it was not done.

### 3. Compact tables and shared strings

Not needed. The tables (`supportedQueryKeys`, `fitModes`, `focalPointRanges`) are a few hundred bytes after minification. Compacting them into parsed strings would move logic into load time code for a saving that is no longer required.

### 4. Why full minification is safe

The build test `behaves like the source handler` runs the built script against the source handler for the same events, and the syntax test checks the output for `for...of`, spread, `?.`, `??`, `class`, generators, destructuring declarations and `catch {`. Both run on the minified output.

## Consequences

- The bundle is 6767 bytes, 3473 bytes below the limit. The limit is no longer the constraint on `query.ts`, but `bun run build` still fails above 10240 bytes.
- The built script is no longer readable. Debug with the source handler (`src/edge.ts`), which the test proves equivalent.
- Error messages stay as they are. The shortened `rect` message was lengthened to name the keywords (about 60 bytes).
- Nothing that was planned is blocked by the size. Remaining limits are semantic: `faces` and `edges` crops and `fit=facearea` stay unsupported because they need a model, not because of the limit.

## Alternatives Considered

### `mangleProps`

Rejected, see Decision. It risks renaming CloudFront event fields and the gain is no longer needed.

### Splitting `query.ts` into an edge part and a shared part

Rejected. The tree shaker already removes unreachable exports and a split would separate rules that must not drift.

### Keyword resolution only in the SDK

Would resolve keywords to pixels and need `source` for every URL, the same argument as ADR-020 for fractions. Rejected.

## References

- imgix, rect: https://docs.imgix.com/en-US/apis/rendering/size/rect
- ADR-004 (limit), ADR-015, ADR-016, ADR-020
