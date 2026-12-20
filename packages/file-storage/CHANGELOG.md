# @beesolve/file-storage

## 0.5.3

### Patch Changes

- Updated dependencies [e381d58]
  - @beesolve/cdk-constructs@3.0.0

## 0.5.2

### Patch Changes

- Updated dependencies [5bd4502]
  - @beesolve/image-optimizer@0.6.0

## 0.5.1

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0

## 0.5.0

### Minor Changes

- 994213c: Deploy Lambda functions on the Node.js 26 runtime by using `Nodejs26Function` from `@beesolve/cdk-constructs`.

### Patch Changes

- Updated dependencies [994213c]
  - @beesolve/cdk-constructs@1.2.0

## 0.4.2

### Patch Changes

- f24a72c: Optional malware scan with GuardDuty Malware Protection for S3 and a quarantine prefix.

  - `FileStorage` construct: the new `malwareScan` prop (`onThreat`, `onScanUnavailable`, `rejectedFiles`, `rejectedRetention`, `quarantineRetention`, `alarms`) creates a `CfnMalwareProtectionPlan` on the prefix `quarantine/` (tagging disabled), its role, a promoter Lambda and EventBridge rules. The promoter copies clean files to `{access}/{identifier}` with `CopySourceIfMatch` of the scan ETag (multipart `UploadPartCopy` above 5,368,709,120 bytes) and deletes the quarantine copy with `IfMatch` of the scan ETag. Uploads left in `quarantine/` expire after `quarantineRetention` (7 days), scan results reach the promoter through an `SqsWithDlq` queue (five attempts, then the dead-letter queue, reported with the optional `EmailAlarms`). Files with threats move to `rejected/{access}/{identifier}` (expired by a lifecycle rule) or are deleted. New members `promoter`, `malwareProtectionPlan` and `promoterQueue`.
  - SDK: `createFileStorage({ malwareScan: true })` signs single and multipart uploads for `quarantine/{access}/{identifier}`. The flag must match the construct. New `status({ identifier, access })` returns `clean`, `pending`, `rejected` or `unknown` from up to three `HeadObject` requests, it needs `s3:GetObject` and `s3:ListBucket`.
  - New export `parseScanResultEvent({ event })` for `onThreat` handlers, next to `parseUploadedEvent`.
  - Nothing changes without `malwareScan`. Turning it on needs no migration, files in `public/` and `private/` stay valid.
  - With `malwareScan` the image optimizer behind the construct answers 202 `pending-scan` for an image that waits in quarantine.
  - The promoter and the key pair handler are now `Nodejs24Function` constructs, so they run on arm64 with JSON logging. `@beesolve/cdk-constructs` and `@beesolve/cdk-email-alarms` are new dependencies of the package, and it brings `aws-cdk-lib` and `constructs` as peers, which were already peers.

  See ADR-008 and the how-to "Scan Uploads for Malware".

- Updated dependencies [53a38af]
  - @beesolve/image-optimizer@0.5.1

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
