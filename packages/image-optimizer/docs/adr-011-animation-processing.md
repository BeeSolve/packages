# ADR-011: Animated image processing

## Status

Accepted

## Context

`Bun.Image` decodes only the first frame of a GIF and cannot decode animated WebP (ADR-009). Before this decision both were passed through unchanged. Animated GIFs are among the largest images on many sites, and animated WebP is the better format for them.

## Decision

- GIF and animated WebP are processed by `transformAnimation` in the native module. Every frame is composited (disposal and transparency applied), put through the same steps as a still (rotate, flip, resize, crop, pad, background) and encoded again with frame delays and loop count.
- Format: without `fm`, animated WebP when the request accepts WebP, otherwise the original format. `fm=webp` always gives WebP. `fm=jpg`, `fm=png` and `placeholder=1` use the first frame, which the module returns as PNG and `Bun.Image` encodes. A single frame GIF becomes a regular still WebP.
- `.gif` is routed to the Lambda like the other image extensions (lowercase and uppercase behaviors). GIFs under the assets prefix are therefore no longer served from the bucket as stored.
- No `fm=gif` and no GIF mutation in `generateUrl`: GIF stays the fallback for clients without WebP only.
- Limits are checked from the file header before any pixel is decoded: `maxAnimationFrames` (300) and `maxAnimationPixels` (frames times source pixels, 300 million) answer 422, and the module also refuses output over 100 million frame pixels. All native entry points validate sizes first, because an allocation failure would abort the Lambda process (ADR-009).
- Frames are resized as they are decoded, so memory is the canvas plus the resized frames, not all source frames.
- GIF writing: opaque animations store only the changed rectangle of each frame, animations with transparency are written as full frames with background disposal. When nothing was requested that changes the image, the output has the format of the input and is not smaller, the original is returned with `X-Image-Optimizer: passthrough; reason=not-smaller; format=...`.
- Size buckets and intermediates do not apply to animations.

## Rationale

### 1. One pipeline

Running animations through the same geometry as stills keeps the URL protocol uniform: every parameter works on every image type.

### 2. WebP by default

An animated WebP was 3 to 10 times smaller than the GIF in the measurements (ADR-009), and every browser that sends `Accept: image/webp` plays it.

### 3. Safe limits

Limits from the header make cost predictable. Measured: 30 frames of 2000x2000 take 3 seconds and 670 MB, a 24 frame 800x450 animation 0.5 seconds and 150 MB.

Note 2026-12-03: ADR-022 measured the 30 frame 2000x2000 animation again on the deployed function (2048 MB) at 1.7 seconds and 156 MB. The 3 seconds and 670 MB above were measured with a setup that was not recorded and are kept as the original reasoning. Use the ADR-022 figures.

## Consequences

- Cache keys, headers and URLs of GIFs change (new behaviors, `Vary: Accept`, different bytes), which is a breaking change for 0.x consumers that relied on GIFs being served as stored.
- A GIF is slower to serve on the first request than a file from S3, and costs Lambda time.
- GIF output of animations with transparency can be larger than the input, the not-smaller rule only covers unchanged requests.
- Animation frame count may differ after re-encoding: libwebp merges identical frames and keeps the duration.

## Alternatives Considered

### Keep passing animations through

No cost, no benefit, and large GIFs stay large.

### Convert only when asked (`fm=webp`)

Predictable, but the common case (an `<img>` pointing at a GIF) would not improve without changing every URL.

### Cache GIF to WebP conversions as intermediates

Size buckets work on stills. Animations are decoded once per cache miss, which the limits bound.
