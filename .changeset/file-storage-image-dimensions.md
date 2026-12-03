---
"@beesolve/file-storage": minor
---

Add `readImageDimensions({ identifier, access })` to the object returned by `createFileStorage`. It reads the pixel size of an uploaded JPEG, PNG, WebP (animated included) or GIF with ranged `GetObject` requests (64 KiB, then 256 KiB, then 1 MiB) and writes nothing to S3. JPEG sizes are after EXIF orientation, which is what the optimizer expects as `source: { width, height }` for `rect` chains. It returns `undefined` for other files and unreadable headers and throws for a missing object. Persist the result yourself, for example in your `onUploaded` handler. New exports: `parseImageDimensions` (pure header parser over bytes), `ImageDimensions`, `ReadImageDimensionsProps`.
