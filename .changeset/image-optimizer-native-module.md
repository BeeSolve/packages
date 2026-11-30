---
"@beesolve/image-optimizer": minor
---

Native module (Rust, linux/arm64, 1.3 MB, shipped in `dist/handler`) for what `Bun.Image` cannot do.

- Animated GIF and animated WebP are resized frame by frame, with frame delays, loop count and transparency kept. The response is an animated WebP for browsers that accept WebP and the original format otherwise, `fm=jpg`, `fm=png` and `placeholder=1` use the first frame. New props `maxAnimationFrames` and `maxAnimationPixels`. **Breaking:** `.gif` requests are now routed to the image function, GIFs are no longer served from the bucket as stored.
- New URL parameters `fit=crop` with `crop` (edges), `fit=fill` and `fit=fillmax`, and `bg` (hex colour, alpha first). New `generateUrl` mutations `coverBox`, `padBox` and `background`, and the `positions` export. `crop` is no longer rejected, `fill` and `fill-color` answer 400 and point to `bg`.
- **Breaking:** JPEG output of transparent PNG and WebP originals is flattened onto white (or `bg`) instead of showing the colour under the transparent pixels.
- The cache policy forwards all query strings (CloudFront allows 10 in an allow list), the viewer request function still removes everything that is not supported.
- `X-Image-Optimizer` has a new value `passthrough; reason=not-smaller; format=gif`.
- Without the native module (no Docker at build time) animations pass through, `fit=crop`, `fit=fill` and `fit=fillmax` answer 501. See the README section Native Module for the build.
