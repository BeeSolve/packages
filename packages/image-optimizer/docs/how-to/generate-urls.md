# How to: Build image URLs with typed mutations

> Full working example: https://github.com/BeeSolve/packages/tree/main/packages/samples/imageOptimizer

## Prerequisites

- An `ImageOptimizer` distribution, see [Getting Started](./getting-started.md)

## Steps

### 1. Install

```sh
bun add @beesolve/image-optimizer
```

`@beesolve/image-optimizer` has no dependencies, so it can run in the browser.

### 2. Generate a URL

```ts
import { generateUrl } from "@beesolve/image-optimizer";

const url = generateUrl({
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "photos/cat.jpg",
  mutations: [
    { type: "fitBox", width: 400, height: 300, enlarge: false },
    { type: "toWebp", quality: 80 },
  ],
});
// https://cdn.example.com/assets/photos/cat.jpg?fit=max&fm=webp&h=300&q=80&w=400
```

Pass `mutations: []` for the original. Without a `rect`, use at most one mutation of each group: size (`fitBox`, `fitWidth`, `fitHeight`, `stretch`, `coverBox`, `padBox`), `pixelRatio`, `rotate`, `flip`, `background`, and output (`toWebp`, `toJpeg`, `toPng`, `auto`, `placeholder`, `original`). `auto` serves WebP to browsers that accept it.

### 3. Crop a region and chain edits

A `rect` makes the array a chain. Mutations apply in array order and the coordinates of a `rect` are pixels of the image at that point. `generateUrl` collapses the chain into one URL (`rect` in pixels of the original, final `w` and `h`). Pass `source` when a size mutation comes before a `rect`:

```ts
import { generateUrl, imageUrl } from "@beesolve/image-optimizer";

const props = {
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "photos/cat.jpg",
  source: { width: 1000, height: 1000 },
};

const url = generateUrl({
  ...props,
  mutations: [
    { type: "fitBox", width: 500, height: 500, enlarge: true },
    { type: "rect", x: 0, y: 100, width: 500, height: 300 },
    { type: "fitBox", width: 250, height: 150, enlarge: false },
  ],
});
// https://cdn.example.com/assets/photos/cat.jpg?h=150&rect=0,200,1000,600&w=250

const sameUrl = imageUrl(props)
  .fitBox({ width: 500, height: 500, enlarge: true })
  .rect({ x: 0, y: 100, width: 500, height: 300 })
  .fitBox({ width: 250, height: 150, enlarge: false })
  .url();
```

`imageUrl(...)` is a builder over the same array. Each method takes the mutation props without `type` and returns a new builder, so a partial chain can be reused.

Chain rules:

- A chain that starts with `rect` needs no `source`. A size mutation before a `rect` does, otherwise `generateUrl` throws and names the mutation.
- Size mutations can repeat, but only with a `rect` between them.
- Fractions: `{ type: "rectFraction", x: 0.25, y: 0.25, width: 0.5, height: 0.5 }` (`width` and `height` may be `"full"`, `x` may be `"left"`, `"center"` or `"right"`, `y` `"top"`, `"middle"` or `"bottom"`, with the imgix meaning: `center` leaves half of the free space on each side). `rect` stays pixels. Keywords stay in the URL like fractions. A single `rectFraction` keeps its fractions in the URL (`rect=0.25,0.25,0.5,0.5`), so it needs no `source` even after `fitBox`, `fitWidth`, `fitHeight` or `stretch`, because a resize keeps fractions. Without `source`, a size mutation after it is required when one comes before it, and it must not use `enlarge: false`. `coverBox` and `padBox` before it throw. Together with another `rect` the chain needs `source` and the fractions become pixels of the original.
- Rounding: mapped coordinates are whole pixels, so the cut can differ by one pixel from editing step by step.
- `enlarge: false` after a resize limits to the size at that point of the chain.
- `rotate` and `flip` go after every `rect` and before the size mutation. `pixelRatio` goes after the last size mutation. `coverBox` (also with an `"entropy"` or focal point position) and `padBox` go after the last `rect`; a focal point is relative to the image after the `rect`. Other positions throw an error that names the mutations.

### 4. Build a `srcset`

```ts
import { generateUrl } from "@beesolve/image-optimizer";
import type { Mutation } from "@beesolve/image-optimizer";

const widths = [400, 800, 1200];

export function srcset(path: string, output: Mutation): string {
  return widths
    .map((width) => {
      const url = generateUrl({
        baseUrl: "https://cdn.example.com",
        assetsPathPrefix: "assets",
        path,
        mutations: [{ type: "fitWidth", width, enlarge: false }, output],
      });
      return `${url} ${width}w`;
    })
    .join(", ");
}
```

Prefer widths at or below the construct's size buckets (500, 1000, 1500, ...) so different widths share intermediate copies.

### 5. Inline a placeholder at render time

```ts
const placeholderUrl = generateUrl({
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "photos/cat.jpg",
  mutations: [{ type: "fitWidth", width: 400, enlarge: false }, { type: "placeholder" }],
});
const dataUrl = await (await fetch(placeholderUrl)).text();
```

Use `dataUrl` as the `src` or background of the image until the real image has loaded.

### 6. Serve the unchanged original

```ts
const downloadUrl = generateUrl({
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "photos/cat.jpg",
  mutations: [{ type: "original" }],
});
// https://cdn.example.com/assets/photos/cat.jpg?original=1
```

The bytes come back as stored, with the stored content type and EXIF data, and no size limit besides the Lambda response (200 MB). An empty `mutations` array is not the same, it re-encodes to WebP when smaller. `original` can not be combined with any other mutation, `imageUrl(props).original().url()` is the builder form. Large files stream through the Lambda at 2 MBps after the first 6 MB, so raise the function `timeout` when you serve them. A 100 MB file took 18 seconds in a measurement, see [Estimate the cost of each operation](./performance.md).

## Common Pitfalls

- **Two mutations of one group throw.** `"toWebp" and "placeholder" both set the output, use only one of them`. Only the size group may repeat, and only with a `rect` between.
- **`original` stands alone.** `"original" can not be combined with other mutations, remove "toWebp"`. The same holds for the query: `?original=1&w=100` answers 400.
- **A resize before a `rect` needs `source`.** Pass the dimensions of the original after EXIF orientation. A single `rectFraction` does not need it, see the chain rules.
- **`pixelRatio` needs a size mutation.** Without one it throws.
- **`path` is relative to the prefix.** Pass `photos/cat.jpg`, not `assets/photos/cat.jpg`.
- **`.` and `..` segments throw.** The path is never normalized silently.

## See Also

- [Getting Started](./getting-started.md)
- [Crop, pad and animations](./crop-pad-and-animations.md)
- [Estimate the cost of each operation](./performance.md)
- [README](../../README.md) - the URL parameters behind each mutation
