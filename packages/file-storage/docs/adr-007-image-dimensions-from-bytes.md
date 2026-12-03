# ADR-007: Image dimensions are read from the bytes and stored by the consumer

## Status

Accepted

## Context

`generateUrl` from `@beesolve/image-optimizer` needs the size of the original (`source: { width, height }`) to resolve a `rect` that follows a size mutation. The size is measured after EXIF orientation, because that is the pixel space of the optimizer. File storage knows nothing about the pixels, and the consumer needs a way to get them once, after an upload, and keep them with its own record.

## Decision

- `readImageDimensions({ identifier, access })` on the object returned by `createFileStorage` reads the header of the stored object with ranged `GetObject` requests (64 KiB, 256 KiB, 1 MiB) and returns `{ width, height }` or `undefined`. A missing object throws.
- The parser is a pure module (`src/imageDimensions.ts`) over `Uint8Array`, without AWS, Node or Bun imports. It supports JPEG (SOF markers, APPn segments skipped, EXIF orientation 5 to 8 swaps the size), PNG, WebP (lossy, lossless, extended, animated) and GIF. It is exported as `parseImageDimensions`.
- The package writes nothing. The consumer persists the size, typically in its `onUploaded` handler next to the upload status, and passes it to `generateUrl` as `source`.
- The retry sizes follow the optimizer's sniff strategy (ADR-004 of the image optimizer: a JPEG with 256 KB of APP segments needed 256 KB before the frame header). A larger range is requested only when the parser reports a truncated header and the object was longer than the previous range.

## Rationale

### 1. Metadata cannot be changed in place

S3 object metadata is immutable. Adding width and height after the upload needs a `CopyObject` onto itself. That is a write with a new `ETag`, it emits a second `Object Created` event (the rule behind `onUploaded` fires again, so handlers need a loop guard), and it races with the upload confirmation. Setting the values at upload time is not possible, because the browser would have to supply the size and nothing verifies it.

### 2. Tags are too small and change nothing

Object tags allow 10 tags per object with short values and need `PutObjectTagging`, which is another write and another permission. They do not fit the other data a consumer keeps about a file, and the consumer needs the size in its own database to render URLs without an S3 call.

### 3. `generateUrl` stays pure

`generateUrl` builds a URL string from its arguments. It must not call S3, so the size has to come from the caller. A stored value turns a URL build into a lookup in the consumer's own record.

### 4. Reading the bytes is cheap and exact

A ranged read of the first 64 KiB covers almost every file. The size comes from the file itself and not from a client claim. The EXIF rotation is applied in the parser, so the stored value matches what the optimizer produces.

## Consequences

- Each call costs one to three ranged `GetObject` requests and needs `s3:GetObject` on the bucket.
- Only JPEG, PNG, WebP and GIF are understood. Other formats (AVIF, HEIC, TIFF, SVG) return `undefined`.
- A JPEG whose header exceeds 1 MiB returns `undefined`.
- The consumer owns persistence. A file uploaded before the consumer started storing sizes needs a backfill that calls `readImageDimensions`.
- `publicUrl` and `signPrivateUrl` take an optional `source` and pass it to `generateUrl`, so a `rect` after a size mutation works through the SDK. `signPrivateUrl` validates it (positive integers).
- `packages/samples/fileStorage` is not changed by this decision.

## Alternatives Considered

### Write the size into S3 object metadata

Rejected, see rationale 1.

### Write the size into object tags

Rejected, see rationale 2.

### Decode with `Bun.Image#metadata()`

Rejected. The package targets Node.js consumers as well, and a pure parser is testable on bytes.

### Let `generateUrl` fetch the size

Rejected, see rationale 3.

### Trust a size sent by the browser

Rejected. The value is unverified and would drive crop geometry.
