# How to: Crop, pad and resize animations

> Full working example: https://github.com/BeeSolve/packages/tree/main/packages/samples/imageOptimizer

## Prerequisites

- An `ImageOptimizer` distribution, see [Getting Started](./getting-started.md)
- The native module in `dist/handler` (built with the package, needs Docker or a prebuilt binary). Without it `fit=crop`, `fit=fill` and `fit=fillmax` answer 501, and animated images are returned unchanged.

## Steps

### 1. Fill a box exactly

`coverBox` scales the image to cover the box and cuts off the overflow. `position` is the part that is kept:

```ts
import { generateUrl } from "@beesolve/image-optimizer";

const avatar = generateUrl({
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "people/ann.jpg",
  mutations: [
    { type: "coverBox", width: 96, height: 96, position: "top" },
    { type: "pixelRatio", ratio: 2 },
  ],
});
// https://cdn.example.com/assets/people/ann.jpg?crop=top&dpr=2&fit=crop&h=96&w=96
```

The result is always exactly `width` x `height` (times the pixel ratio). A smaller original is enlarged.

### 2. Pad to a box

`padBox` fits the whole image into the box and fills the rest. With `enlarge: false` a small image keeps its size and sits in the box:

```ts
const card = generateUrl({
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "products/mug.png",
  mutations: [
    { type: "padBox", width: 600, height: 600, enlarge: false, position: "center" },
    { type: "background", color: "ffffff" },
    { type: "toJpeg", quality: 80 },
  ],
});
```

Without `background` the padding is transparent for WebP and PNG and white for JPEG.

### 3. Replace transparency

`background` also fills transparent pixels of the image. Half transparent colours put the alpha first: `80ff0000` is red at 50 percent. A JPEG output always replaces transparency, with white when no `background` is set.

### 4. Resize animations

GIF and animated WebP use the same mutations as stills. The browser gets an animated WebP, other clients get the original format:

```ts
const clip = generateUrl({
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "clips/demo.gif",
  mutations: [{ type: "fitWidth", width: 480, enlarge: false }],
});
```

`toJpeg`, `toPng` and `placeholder` use the first frame. Check `X-Image-Optimizer`: `optimized`, or `passthrough; reason=not-smaller; format=gif` when nothing was requested that changes the image and re-encoding would make it larger.

### 5. Set the limits

`maxAnimationFrames` (default 300) and `maxAnimationPixels` (frames times pixels per frame, default 300 million) are checked from the file header before decoding and answer 422 when exceeded. As a guide, 30 frames of 2000x2000 need about 700 MB and 3 seconds, so raise them together with `memorySize` and `timeout`.

## Common Pitfalls

- **400 "needs both w and h".** `fit=crop`, `fit=fill` and `fit=fillmax` need a width and a height. `crop` without one of these fits is rejected.
- **`crop=faces` or `crop=entropy` return 400.** Only edges are supported: `top`, `bottom`, `left`, `right`, `center`, one per axis.
- **A GIF is not smaller.** Opaque GIFs store only the changed area of each frame, GIFs with transparency are written as full frames. Prefer the WebP the browser gets by default.
- **`fill-color` returns 400.** Use `bg`.

## See Also

- [Generate URLs](./generate-urls.md)
- [README](../../README.md) - parameters, native module, limits
