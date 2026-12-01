# How to: Upload Large Files

A single presigned `PUT` allows 5 GiB. Larger files, or uploads that must survive flaky connections, use multipart upload: the file is cut into parts that upload in parallel and retry on their own. Your backend starts the upload, signs more parts on request and completes the upload. The browser never holds credentials.

## Prerequisites

- The construct and SDK from [Getting Started](./getting-started.md). The construct exposes the `ETag` header through bucket CORS, which the browser helper needs to read each part's ETag.

## Steps

### 1. Start the upload in the backend

```ts
const upload = await files.createMultipartUpload({
  filename: "recording.mp4",
  contentType: "video/mp4",
  size: 2_400_000_000,
  access: "private",
});
```

`size` is required. The result is `{ identifier, uploadId, partSizeBytes, partCount, parts }`. `partSizeBytes` is 8 MiB by default and is raised so `partCount` stays at or below 10000 (minimum 5 MiB, maximum 5 GiB). `parts` holds URLs for the first 10 parts (`initialParts`), each with its `start` and `end` byte range (end exclusive). Part URLs live 300 seconds by default (`expiresInSeconds`), a part must finish within that window.

Return the result to the browser, and keep `identifier`, `uploadId` and `access` in your session or database.

### 2. Sign further parts

Expose an endpoint that the browser calls for parts beyond the first batch:

```ts
const parts = await files.signUploadParts({
  identifier,
  access: "private",
  uploadId,
  size: 2_400_000_000,
  partSizeBytes: upload.partSizeBytes,
  partNumbers: [11, 12, 13, 14],
});
```

It returns `Array<MultipartPart>`, `{ partNumber, url, start, end }`. Verify on the server that the caller owns this upload before signing.

### 3. Upload in the browser

```ts
import { uploadFileMultipart } from "@beesolve/file-storage/client";

const uploadedParts = await uploadFileMultipart({
  file,
  upload,
  signParts: (partNumbers) => api.signParts({ uploadId: upload.uploadId, partNumbers }),
  concurrency: 4,
  onProgress: ({ loaded, total }) => console.log(loaded / total),
  signal: controller.signal,
});
```

`signParts` is called for parts beyond `upload.parts`, in batches of `concurrency * 2`. Each part is tried up to 3 times and a retry asks `signParts` for a fresh URL. The result is `Array<UploadedPart>` (`{ partNumber, etag }`), sorted by part number. `concurrency` defaults to 4.

### 4. Complete the upload in the backend

```ts
await files.completeMultipartUpload({
  identifier,
  access: "private",
  uploadId,
  parts: uploadedParts,
});
```

The object appears in the bucket only now. Part numbers must be unique, they are sorted for S3.

### 5. Abort when the user cancels

```ts
await files.abortMultipartUpload({ identifier, access: "private", uploadId });
```

Abort frees the stored parts. The construct also aborts incomplete uploads after 7 days.

## Common Pitfalls

- **`has no readable ETag header`**: the bucket CORS does not expose `ETag`. The construct sets it, a hand-made bucket needs `exposedHeaders: ["ETag"]`.
- **Parts expire during a slow transfer**: part URLs live 300 seconds. Lower `partSizeBytes` or raise `expiresInSeconds` so one part fits the window on your slowest expected connection.
- **Part size is not enforced per part**: a holder of a part URL can send any body to that part. Check the final size after completion (the upload notification carries `size`) when it matters.
- **Do not send extra headers** on part requests, `uploadFileMultipart` sends none.
- **Small files**: below the part minimum of 5 MiB use `createUpload`, multipart is for files that need it.

## See Also

- [Getting Started](./getting-started.md)
- [Upload Notifications](./upload-notifications.md)
