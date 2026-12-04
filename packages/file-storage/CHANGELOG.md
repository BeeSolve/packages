# @beesolve/file-storage

## 0.4.1

### Patch Changes

- Updated dependencies [b85b11d]
- Updated dependencies [b98f9f2]
  - @beesolve/image-optimizer@0.5.0

## 0.4.0

### Minor Changes

- 92da5b9: `publicUrl` and `signPrivateUrl` accept an optional `source: { width, height }` (for example from `readImageDimensions`) and pass it to `generateUrl`, so `rect` chains that cut after a resize work through the SDK. `signPrivateUrl` validates it as positive integers. Without `source` such a chain still throws.

## 0.3.0

### Minor Changes

- f103771: Add `readImageDimensions({ identifier, access })` to the object returned by `createFileStorage`. It reads the pixel size of an uploaded JPEG, PNG, WebP (animated included) or GIF with ranged `GetObject` requests (64 KiB, then 256 KiB, then 1 MiB) and writes nothing to S3. JPEG sizes are after EXIF orientation, which is what the optimizer expects as `source: { width, height }` for `rect` chains. It returns `undefined` for other files and unreadable headers and throws for a missing object. Persist the result yourself, for example in your `onUploaded` handler. New exports: `parseImageDimensions` (pure header parser over bytes), `ImageDimensions`, `ReadImageDimensionsProps`.

### Patch Changes

- Updated dependencies [c838917]
- Updated dependencies [c838917]
- Updated dependencies [c838917]
  - @beesolve/image-optimizer@0.4.0

## 0.2.0

### Minor Changes

- c8258e3: Add `@beesolve/file-storage`: a `FileStorage` CDK construct (private bucket, CloudFront key group, image optimizer behaviors for `public` and `private` prefixes, upload notifications), a server SDK (`createFileStorage`, presigned single and multipart uploads, public, signed private and download URLs, `parseUploadedEvent`) and a browser helper (`uploadFile`, `uploadFileMultipart`).

### Patch Changes

- Updated dependencies [c8258e3]
  - @beesolve/image-optimizer@0.3.0
