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

Keep the box on a point of your choice with a focal point. `x` and `y` are fractions of the width and height, `zoom` (optional, 1 to 100, 2 is 200 percent) zooms in around the point:

```ts
const portrait = generateUrl({
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "people/ann.jpg",
  mutations: [{ type: "coverBox", width: 96, height: 96, position: { x: 0.3, y: 0.2, zoom: 2 } }],
});
// https://cdn.example.com/assets/people/ann.jpg?crop=focalpoint&fit=crop&fp-x=0.3&fp-y=0.2&fp-z=2&h=96&w=96
```

The box is centred on the point and moved as far as needed to stay inside the image, so points near an edge give the nearest box that fits. Values have at most 4 decimals. The optimizer does not find the point, pass the one your editor or a detection service stored. In a raw URL the three parameters need `fit=crop&crop=focalpoint`, otherwise the request answers 400.

Let the optimizer pick the part with the most detail with `position: "entropy"`:

```ts
const automatic = generateUrl({
  baseUrl: "https://cdn.example.com",
  assetsPathPrefix: "assets",
  path: "landscapes/hill.jpg",
  mutations: [{ type: "coverBox", width: 96, height: 96, position: "entropy" }],
});
// https://cdn.example.com/assets/landscapes/hill.jpg?crop=entropy&fit=crop&h=96&w=96
```

The optimizer scores a 16x16 grid of the scaled image by edge density and centres the box on the weighted centroid. It is a heuristic and prefers busy areas such as foliage, so check it on your own photos. It needs the native module (501 without), is not available for animated images (400), and can not be combined with `fp-*` or edge positions (400). Use a focal point when you know the subject.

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

`maxAnimationFrames` (default 300) and `maxAnimationPixels` (frames times pixels per frame, default 300 million) are checked from the file header before decoding and answer 422 when exceeded. As a guide, 30 frames of 2000x2000 took 1.7 seconds and used 156 MB on the default 2048 MB function (measured, see [Estimate the cost of each operation](./performance.md)). The cost grows with frames times pixels per frame, so raise the limits together with `timeout`, and with `memorySize` when you go far beyond the measured size.

### 6. Cut an exact region

`rect=x,y,w,h` selects a region of the original (after EXIF orientation, before `rot`). The other parameters then work on the region. Integers are pixels, a value with a decimal point is a fraction of the width or height (`0.5` puts the edge at the centre, `1.0` is the whole size), and `full` (for `w` and `h`) is the whole size. `1` is one pixel, `1.0` is 100 percent: the decimal point decides. Build it with the `rect` (pixels) or `rectFraction` (fractions) mutation:

```ts
const url = generateUrl({
  baseUrl,
  assetsPathPrefix: "assets",
  path: "photos/a.jpg",
  mutations: [
    { type: "rectFraction", x: 0.1, y: 0.1, width: 0.8, height: 0.5 },
    { type: "fitWidth", width: 300, enlarge: false },
  ],
});
// .../photos/a.jpg?fit=max&rect=0.1,0.1,0.8,0.5&w=300
```

Out-of-range values are clamped. For a 1000x800 original:

| Request                  | Region used                                        |
| ------------------------ | -------------------------------------------------- |
| `rect=100,50,800,600`    | `100,50,800,600`, inside the image                 |
| `rect=900,700,500,500`   | `900,700,100,100`, `w` and `h` cut to what remains |
| `rect=0,0,5000,5000`     | `0,0,1000,800`, the whole image                    |
| `rect=1000,0,100,100`    | 400, `x` is at the right edge, no pixels remain    |
| `rect=0,800,100,100`     | 400, `y` is at the bottom edge, no pixels remain   |
| `rect=0,0,0,100`         | 400, `w` and `h` must be at least 1                |
| `rect=0.1,0.1,0.8,0.5`   | `100,80,800,400`, fractions of 1000x800            |
| `rect=500,0.5,full,full` | `500,400,500,400`, `full` cut to what remains      |
| `rect=0,0,1,1`           | `0,0,1,1`, one pixel                               |
| `rect=0,0,1.0,1.0`       | `0,0,1000,800`, the whole image                    |
| `rect=1.0,0,0.5,0.5`     | 400, `x` is at the right edge, no pixels remain    |

Combined with `fit=crop`, `rect=0,0,1000,400&fit=crop&w=200&h=200&crop=left` first cuts the top 400 rows, then covers a 200x200 box from them and keeps the left part. A `rect` request needs the native module (501 without it). Animated images answer 400.

`rect` uses the size buckets: the scale the output needs is computed from the region, so `rect=0,0,1000,400&w=200` is cut from a small intermediate copy, and other regions of the same image reuse it. A region that needs about the density of the original (no `w`, or a large `w` for a small region) is cut from the original and is never upscaled from a copy. Both cost about what a resize to the same output size costs (100 to 900 ms on the sample stack, see [Estimate the cost of each operation](./performance.md)), so `rect` URLs that vary per view are fine. Very large outputs are the expensive case.

## Common Pitfalls

- **400 "needs both w and h".** `fit=crop`, `fit=fill` and `fit=fillmax` need a width and a height. `crop` without one of these fits is rejected.
- **`crop=faces` or `crop=edges` return 400.** Only edges, `focalpoint` and `entropy` are supported. `fit=facearea` returns 400 too.
- **`fp-x` returns 400 "needs crop=focalpoint".** Add `crop=focalpoint` (with `fit=crop`) or use `coverBox` with a focal point position, which writes it.
- **`crop=entropy` returns 400.** It needs `fit=crop`, can not be combined with `fp-*` or edge values, and does not work on animated images.
- **`fp-z` returns 400 "too large".** The zoomed image would have more than `maxPixels` pixels. Lower `fp-z` or the box size.
- **A GIF is not smaller.** Opaque GIFs store only the changed area of each frame, GIFs with transparency are written as full frames. Prefer the WebP the browser gets by default.
- **`fill-color` returns 400.** Use `bg`.
- **`rect` returns 400 "no pixels inside the image".** `x` or `y` is at or beyond the edge of the oriented original. The message names the image size.
- **`rect` with a keyword returns 400.** `x` takes `left`, `center`, `right`, `y` takes `top`, `middle`, `bottom`, `w` and `h` take neither (use `full` or a number). `rect=center,middle,0.5,0.5` is a centered half, `rect=0.5,0.5,0.5,0.5` is the bottom right quarter.
- **`rect=0,0,1,1` gives one pixel.** Write `1.0` for the whole width or height, or use `full`.
- **`rect` returns 422 "Image has more than 50000000 pixels, the limit set by maxPixels".** The original is over `maxPixels`, whatever the region. Raise `maxPixels` on the construct (and `timeout` for full-size outputs) or store a smaller original.

## See Also

- [Generate URLs](./generate-urls.md)
- [Estimate the cost of each operation](./performance.md)
- [README](../../README.md) - parameters, native module, limits
