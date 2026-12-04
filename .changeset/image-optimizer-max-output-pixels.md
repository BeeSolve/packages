---
"@beesolve/image-optimizer": minor
---

Requests for very large outputs are limited by the new `maxOutputPixels` prop, and WebP stills of 40 million pixels and more are encoded by the native module.

- **Behavior change:** `maxOutputPixels` (default `25000000`, 5000x5000) limits `width * height` of the response after `dpr`, `fit`, `crop` and `pad`. A request over the limit answers 400 before any pixel work, with the body `Output would have 33177600 pixels, more than the limit of 25000000 set by maxOutputPixels`. It applies to stills and to every frame of animations, not to `placeholder=1` and `original=1`. With the default, `w=8192` of a 3:2 photo (8192x5461, 44.7 million pixels) is no longer served. Raise the prop to keep serving such outputs, and `timeout` with it.
- libwebp restarts its encoder pass until the 512 KB mode partition fits, which makes WebP outputs above about 38 million pixels (and above about 25 million at quality 90) 3 to 4 times slower per pixel on Lambda (`w=8000` took 17 to 20 seconds). WebP stills of 40 million pixels and more now go through the native module, which sets libwebp's `partition_limit` from the pixel count so that the encoder runs once: 48 million pixels take 6 to 7 seconds and 67 million pixels 8 to 9 seconds on a 2048 MB function, at the same PSNR and 1 to 8 percent larger files. Outputs below 40 million pixels, which includes everything the default `maxOutputPixels` allows, are encoded as before.
- The native module exports a new `encodeWebp`. Without the native module, large WebP stills are encoded by `Bun.Image` as before.
- The construct validates `maxOutputPixels` as a positive integer. `generateUrl` does not know the construct configuration and does not enforce the limit.

See ADR-026.
