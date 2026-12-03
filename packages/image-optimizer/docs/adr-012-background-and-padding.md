# ADR-012: Background, padding and the transport to the native module

## Status

Accepted. The transport stays PNG, but ADR-025 writes it uncompressed in both directions (`compressionLevel: 0` in Bun, `NoCompression` in the module), which made the transport 20 to 30 times faster.

## Context

JPEG has no alpha channel, so a transparent PNG converted to JPEG showed the colour stored under the transparent pixels, usually black. imgix offers `fit=fill` and `fit=fillmax` to pad an image to an exact box and `bg` for the background colour. `Bun.Image` has no padding, flatten or raw pixel access (ADR-007).

## Decision

- New parameter `bg`: hex colour with 3, 4, 6 or 8 digits. Alpha comes first in the 4 and 8 digit forms, as in imgix. It is canonicalized to `rrggbb` or `aarrggbb` (alpha `ff` dropped).
- New `fit` values `fill` and `fillmax`. They need `w` and `h` and always produce exactly that box. `fill` fits inside the box and may enlarge, `fillmax` never enlarges. The image is centred, or placed at the edge named by `crop` (an extension, imgix always centres).
- `fill` and `fill-color` stay unsupported and answer 400 with a pointer to `bg`. Padding is always solid, there is no blurred fill.
- Colour rules: the padding and transparent pixels take the `bg` colour. Without `bg`, padding is transparent for WebP and PNG and white for JPEG, and transparent pixels of a PNG or WebP original turn white when the output is JPEG.
- Images that cannot be transparent (JPEG originals, PNG without alpha, WebP without the alpha flag, read from the first bytes) are not flattened. PNG palette images and lossless WebP are treated as possibly transparent.
- `generateUrl`: `background` (own group) and `padBox`.
- Transport between `Bun.Image` and the module for stills is PNG both ways: Bun resizes (from the size bucket intermediate) and encodes PNG, the module decodes it, applies crop, pad and background, and encodes PNG with the fastest setting, Bun encodes the final format.
- Without the module, `fit=fill` and `fit=fillmax` answer 501 and a background that would need flattening is ignored.

## Rationale

### 1. imgix names

`bg` and the `fit` names exist in imgix with the same meaning, so its documentation applies.

### 2. Transport measured

Measured on a 4032x3024 photo (macOS arm64, `Bun.Image` 1.4.5, module `compose` with pad and white background):

| Box       | Lossless WebP in and out (Bun + module) | PNG in and out (Bun + module) |
| --------- | --------------------------------------- | ----------------------------- |
| 500x500   | 97 + 93 ms                              | 43 + 4 ms                     |
| 1000x1000 | 245 + 253 ms                            | 106 + 16 ms                   |
| 1500x1500 | 525 + 590 ms                            | 224 + 31 ms                   |

On Lambda the lossless WebP version took 1.6 s for 1500x1500 (ADR-009). The PNG files are larger (3.2 MB against 2.1 MB at 1500x1500) but they never leave the process. The `png` crate adds about 200 KB to the binary.

### 3. Alpha from the header

Flattening costs a PNG round trip, so it only runs when the original can have alpha. Reading that from the header avoids decoding.

## Consequences

- JPEG output of transparent originals changes from the colour under the pixels (black) to white. That is a behavior change.
- `bg` and `crop` are new cache key parameters, a cache policy allows 10 query strings and there are now 11, so the cache policy forwards all query strings (the viewer request function already removes everything that is not a supported parameter, so the cache key is unchanged).
- Padding and flattening cost one PNG round trip, about 0.3 s for a 1500x1500 result at the measured speed.

## Alternatives Considered

### Lossless WebP transport

The first prototype (ADR-008). Four times slower, see the table.

### BMP output from the module

`Bun.Image` decodes BMP, so the module could write raw pixels. Bun would still need to encode something to hand the pixels over, and BMP alpha support in `Bun.Image` was not verified.

### Supporting `fill=solid&fill-color`

The imgix spelling, but two parameters for what `bg` already does, and `bg` is also needed for flattening.
