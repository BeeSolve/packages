# File Storage

Upload files straight to S3 with presigned requests, serve them publicly or with CloudFront signed URLs, and mutate images through `@beesolve/image-optimizer`.

> [!WARNING]
> **Pre-1.0 - unstable API.** This package is `0.x` and under active
> development. Breaking changes can land in any `0.x` release without a major
> version bump. Pin an exact version and review the changelog before upgrading.
> Once the API stabilizes and the package reaches `1.0.0`, it follows semantic
> versioning and this notice is removed.

The package has three parts. Each one has its own entry point:

| Entry point                     | Runs in      | What it does                                                                        |
| ------------------------------- | ------------ | ----------------------------------------------------------------------------------- |
| `@beesolve/file-storage/cdk`    | CDK app      | `FileStorage` construct: bucket, key group, image optimizer behaviors, notification |
| `@beesolve/file-storage`        | your backend | `createFileStorage` SDK: presigned uploads, URLs for public and private files       |
| `@beesolve/file-storage/client` | browser      | `uploadFile` and `uploadFileMultipart`, no AWS SDK needed                           |

There is no HTTP endpoint. Your backend authenticates the user, calls the SDK and hands the result to the browser.

## Install

```sh
bun add @beesolve/file-storage
```

`npm install @beesolve/file-storage` works as well. The SDK needs `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` and `@aws-sdk/cloudfront-signer`, the construct needs `aws-cdk-lib` and `constructs`. They are peer dependencies. The browser helper has no dependencies.

## Quick Start

Infrastructure:

```ts
import { FileStorage } from "@beesolve/file-storage/cdk";
import { createImageOptimizerDistribution } from "@beesolve/image-optimizer/cdk";
import { Bucket } from "aws-cdk-lib/aws-s3";

const distribution = createImageOptimizerDistribution({
  scope: this,
  id: "Distribution",
  bucket: new Bucket(this, "DefaultOrigin"),
});

const storage = new FileStorage(this, "Files", {
  distribution,
  allowedOrigins: ["https://app.example.com"],
});
```

Backend. `privateKey` is the PEM stored in `storage.privateKeySecret` and is only needed for private files, see [Getting Started](./docs/how-to/getting-started.md):

```ts
import { S3Client } from "@aws-sdk/client-s3";
import { createFileStorage } from "@beesolve/file-storage";

const files = createFileStorage({
  s3: new S3Client(),
  bucketName: process.env.BUCKET_NAME,
  baseUrl: `https://${process.env.DISTRIBUTION_DOMAIN}`,
  cloudFront: { keyPairId: process.env.KEY_PAIR_ID, privateKey },
});

const { identifier, uploadRequest } = await files.createUpload({
  filename: "avatar.png",
  contentType: "image/png",
  size: 48_213,
});
const url = files.publicUrl({
  identifier,
  mutations: [{ type: "fitBox", width: 200, height: 200, enlarge: false }],
});
```

Browser:

```ts
import { uploadFile } from "@beesolve/file-storage/client";

await uploadFile({ file, uploadRequest, onProgress: ({ loaded, total }) => {} });
```

Step by step: [Getting Started](./docs/how-to/getting-started.md).

## Identifiers and Key Layout

`createUpload` returns an `identifier`, `{43 random base64url characters}.{extension}`. The extension comes from the content type and falls back to the filename, then `bin`. The object key is `{prefix}/{identifier}` with prefix `public` or `private`. Store the identifier (and the access level) in your database, build every URL from them. Malformed identifiers are rejected before any key is built.

## Construct Props

`FileStorage` from `@beesolve/file-storage/cdk`:

| Prop             | Default                | Description                                                                                                                             |
| ---------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `distribution`   | required               | Distribution from `createImageOptimizerDistribution`. Only the `public` and `private` prefixes are served, everything else answers 404  |
| `allowedOrigins` | required, not empty    | Browser origins allowed to upload, used for the bucket CORS rule                                                                        |
| `publicPrefix`   | `"public"`             | Path prefix of public files                                                                                                             |
| `privatePrefix`  | `"private"`            | Path prefix of private files                                                                                                            |
| `publicKeys`     | a generated key pair   | `IPublicKey` list of the key group. The first key is the signing key, its id is `keyPairId`. Pass your own keys to manage them yourself |
| `optimizer`      | optimizer defaults     | `ImageOptimizerProps` without `bucket`, `distribution`, `prefixes` and `assetsPathPrefix` (for example `sizeBuckets`, `memorySize`)     |
| `removalPolicy`  | `RemovalPolicy.RETAIN` | The bucket holds user data. `DESTROY` also empties the bucket and deletes the generated private key secret                              |
| `malwareScan`    | no scan                | Scans new uploads with GuardDuty Malware Protection for S3 before they are served, see [Malware Scan](#malware-scan)                    |

Members: `bucket`, `optimizer`, `keyGroup`, `keyPairId`, `privateKeySecret` (PEM private key, only when the key pair is generated), `promoter` and `malwareProtectionPlan` (only with `malwareScan`) and `onUploaded(id, { target, access? })`, see [Upload Notifications](./docs/how-to/upload-notifications.md).

What it creates: a private bucket (all public access blocked, S3 managed encryption, SSL only, EventBridge notifications on, CORS for `PUT`, `GET`, `HEAD` with `ETag` exposed, incomplete multipart uploads abort after 7 days), a CloudFront key group, a response headers policy with `X-Content-Type-Options: nosniff`, and an `ImageOptimizer` with an open `public` prefix and a `private` prefix restricted to the key group. Without `publicKeys`, a custom resource generates an RSA 2048 key pair at deploy time and writes the private key to Secrets Manager. Updating the resource does not rotate the key.

## SDK Functions

`createFileStorage(props)` reads no environment variables and returns a `FileStorage`:

| Prop                  | Default                                    | Description                                                                    |
| --------------------- | ------------------------------------------ | ------------------------------------------------------------------------------ |
| `s3`                  | required                                   | `S3Client` used for presigning                                                 |
| `bucketName`          | required                                   | Bucket of the construct                                                        |
| `baseUrl`             | required                                   | Origin of the distribution, `https://xyz.cloudfront.net`                       |
| `prefixes`            | `{ public: "public", private: "private" }` | Must match `publicPrefix` and `privatePrefix` of the construct                 |
| `cloudFront`          | none                                       | `{ keyPairId, privateKey }`, needed for `signPrivateUrl` only                  |
| `inlineContentTypes`  | images, PDF, audio and video (see below)   | Content types stored with `inline`, everything else `attachment`               |
| `allowedContentTypes` | any type                                   | Restrict uploads to these types, exact or `type/*`                             |
| `malwareScan`         | `false`                                    | `true` when the construct has `malwareScan`, see [Malware Scan](#malware-scan) |

| Function                                  | Returns                                 | Description                                                                                                                                                                                                                              |
| ----------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createUpload(props)`                     | `CreateUploadResult`                    | Presigned single `PUT`. `{ filename, contentType, access?, expiresInSeconds?, size? }`                                                                                                                                                   |
| `createMultipartUpload(props)`            | `CreateMultipartUploadResult`           | Starts a multipart upload and signs the first parts. `size` is required                                                                                                                                                                  |
| `signUploadParts(props)`                  | `Array<MultipartPart>`                  | Signs more parts later                                                                                                                                                                                                                   |
| `completeMultipartUpload(props)`          | `void`                                  | Completes the upload with the part numbers and ETags                                                                                                                                                                                     |
| `abortMultipartUpload(props)`             | `void`                                  | Aborts the upload and frees the stored parts                                                                                                                                                                                             |
| `publicUrl(props)`                        | `string`                                | Unsigned CloudFront URL of a public file, optional image `mutations`                                                                                                                                                                     |
| `signPrivateUrl(props)`                   | `string`                                | CloudFront signed URL of a private file, optional `mutations`, `expiresInSeconds` (default 3600), `allowAnyMutation`                                                                                                                     |
| `signDownloadUrl(props)`                  | `Promise<string>`                       | S3 presigned `GET` with `attachment`, any file type, bypasses CloudFront. `expiresInSeconds` defaults to 60                                                                                                                              |
| `readImageDimensions(props)`              | `Promise<ImageDimensions \| undefined>` | `{ identifier, access }`. Pixel size of an uploaded JPEG, PNG, WebP or GIF from the first 64 KiB to 1 MiB of the object. JPEG sizes are after EXIF orientation. `undefined` for other files, throws for a missing object. Writes nothing |
| `status({ identifier, access })`          | `Promise<FileStatus>`                   | `clean`, `pending`, `rejected` or `unknown` from up to three `HeadObject` requests, see [Malware Scan](#malware-scan)                                                                                                                    |
| `parseImageDimensions(bytes)`             | `ImageDimensions \| undefined`          | The pure header parser behind `readImageDimensions`, exported on its own                                                                                                                                                                 |
| `parseUploadedEvent({ event, prefixes })` | `UploadedFile \| undefined`             | Parses the EventBridge `Object Created` event, exported on its own                                                                                                                                                                       |
| `parseScanResultEvent({ event })`         | `ScanResult \| undefined`               | Parses the GuardDuty scan result event that `onThreat` receives into `identifier`, `access`, `scanStatus`, `scanResultStatus`, `threats` and `etag`, exported on its own                                                                 |

Default inline content types: `image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/avif`, `application/pdf`, `video/mp4`, `video/webm`, `video/ogg`, `video/quicktime` and the common audio types. Everything else, SVG and HTML included, is stored with `Content-Disposition: attachment`.

Expiry defaults: `createUpload` derives the lifetime from `size` (1 MiB/s assumed, at least 60 s, at most 604800 s) and uses 3600 s when `size` is not set. Each multipart part URL lives 300 s. All expiries are 1 to 604800 seconds.

## Security Defaults

- **Bucket**: private, public access blocked, only CloudFront (through the optimizer) reads it.
- **Content type is enforced.** `createUpload` signs `Content-Type`, `Content-Disposition` and, with `size`, `Content-Length`. The uploader must send exactly `uploadRequest.headers`, any other value is rejected by S3 with 403. `uploadFile` does this for you.
- **Inline allow list.** Only the listed content types are served `inline`. Everything else downloads, so an uploaded HTML or SVG file cannot run in your origin.
- **`nosniff`** on every response through a response headers policy.
- **Exact-URL signatures.** `signPrivateUrl` signs exactly the URL it returns, query string included. A holder cannot add `&w=...` to request another size. `allowAnyMutation: true` signs `{baseUrl}/{privatePrefix}/{identifier}*` instead.
- **Credentials lifetime.** A presigned S3 URL (uploads and `signDownloadUrl`) stops working when the temporary credentials that signed it expire, even if its own expiry is later. CloudFront signed URLs depend only on the key pair.
- **Multipart limits are not enforced by S3 per part.** A holder of a part URL can send any body to that part. Check the final size with the upload notification or `HeadObject` if it matters.
- A signed URL cannot be revoked before it expires, except by rotating the key.
- Deleting a file does not purge CloudFront. A cached copy stays reachable until the cache entry expires or you invalidate it.
- A missing private file that is not an image answers 403, not 404. A missing image answers 404 (202 `pending-scan` while its malware scan runs, see below).
- Uploads are not scanned unless `malwareScan` is on. Without it a file is served as soon as it is uploaded.

## Images and the Optimizer

`publicUrl` and `signPrivateUrl` take the same `mutations` and the same optional `source: { width, height }` (from `readImageDimensions`, needed for a `rect` after a resize) as `generateUrl` from `@beesolve/image-optimizer` and are limited to `jpg`, `jpeg`, `png` and `webp` identifiers (others throw, because the bucket behavior would ignore the query). Signature parameters are not part of the optimizer cache key, so one cached image serves every valid signature.

## Image Dimensions

`readImageDimensions({ identifier, access })` returns `{ width, height }` of an uploaded JPEG, PNG, WebP (including animated) or GIF without downloading the file. It sends ranged `GetObject` requests for the first 64 KiB, then 256 KiB, then 1 MiB, and stops at the first range that holds the header. It writes nothing to S3 (no metadata, no tags), so it creates no new `Object Created` event. Persist the result yourself, for example in your `onUploaded` handler, see [Upload Notifications](./docs/how-to/upload-notifications.md).

- JPEG sizes are after EXIF orientation (orientations 5 to 8 swap width and height). That is the size the optimizer expects as `source: { width, height }` in `generateUrl`, which needs it to resolve a `rect` that follows a size mutation.
- Returns `undefined` for other file types, garbage and headers that stay unreadable within 1 MiB. Throws `File not found: {key}` when the object does not exist and rejects a malformed `identifier`.
- `parseImageDimensions(bytes)` is the same parser on bytes you already have. It has no dependencies.
- The `packages/samples/fileStorage` sample is not changed and does not call `readImageDimensions`.

## Malware Scan

Optional. `new FileStorage(this, "Files", { malwareScan: {} })` and `createFileStorage({ malwareScan: true })` make every new upload wait in `quarantine/{access}/{identifier}` until [GuardDuty Malware Protection for S3](https://docs.aws.amazon.com/guardduty/latest/ug/gdu-malware-protection-s3.html) has scanned it. A promoter Lambda then copies a clean file to `{access}/{identifier}` and deletes the quarantine copy, so the identifier never changes. Files already in `public/` and `private/` stay where they are and count as accepted: turning it on later needs no migration. GuardDuty itself does not have to be enabled.

| `malwareScan` prop    | Default             | Description                                                                                                                                           |
| --------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onThreat`            | none                | `IRuleTarget` that receives the GuardDuty scan result event of every upload with `THREATS_FOUND`                                                      |
| `onScanUnavailable`   | `"reject"`          | `"reject"` or `"accept"` for files the scanner cannot judge (`UNSUPPORTED` such as password protected archives, `ACCESS_DENIED`, `FAILED`, `SKIPPED`) |
| `rejectedFiles`       | `"keep"`            | `"keep"` moves rejected files to `rejected/{access}/{identifier}`, `"delete"` removes them                                                            |
| `rejectedRetention`   | `Duration.days(30)` | Lifecycle expiry of `rejected/`, at least one day                                                                                                     |
| `quarantineRetention` | `Duration.days(7)`  | Lifecycle expiry of uploads still in `quarantine/` (no scan result or a promoter that keeps failing), at least one day                                |
| `alarms`              | none                | `EmailAlarms` from `@beesolve/cdk-email-alarms`, reports messages in the dead-letter queue of `promoterQueue`                                         |

What it adds: a `CfnMalwareProtectionPlan` on the prefix `quarantine/` (tagging disabled) with its role, the promoter Lambda (256 MB, 15 minutes, `CopySourceIfMatch` with the ETag of the scan so an object overwritten after the scan is never promoted, multipart `UploadPartCopy` above 5,368,709,120 bytes), an EventBridge rule for the scan result, a second one for `onThreat`, the lifecycle rules and `promoterQueue`, an `SqsWithDlq` between the rule and the promoter (batch size 1, five attempts before the dead-letter queue). The quarantine copy is deleted with `IfMatch` of the scan ETag, so a newer upload to the same key is never removed. CloudFront serves only `public/` and `private/`, `quarantine/` and `rejected/` are never routed. `onUploaded` handlers run once, on the promoted file, because the promoter's copy creates that `Object Created` event.

`status({ identifier, access })` finds where the file is with up to three `HeadObject` requests (final key, then quarantine, then rejected) and needs `s3:GetObject` and `s3:ListBucket` on the bucket, without list S3 answers 403 for a missing key and the call throws. A file is `pending` for about one to four seconds for typical sizes (measured: scan results 0.3 to 0.7 s after the upload for files up to 18 MiB, 2.8 to 3.3 s for 100 MiB). Through CloudFront a pending file is a 403, except for JPEG, PNG and WebP: the image optimizer answers 202 with `X-Image-Optimizer: pending-scan` and `Retry-After`. See the how-to [Malware Scan](./docs/how-to/malware-scan.md) for costs, limits and what is not covered.

## Limits

- Single `PUT`: 5 GiB. Larger files use multipart.
- Multipart: at most 10000 parts, each part at least 5 MiB (except the last) and at most 5 GiB. `partSizeBytes` defaults to 8 MiB and is raised automatically so the part count stays at or below 10000.
- CloudFront quotas apply to the key group: 5 public keys per group, 4 key groups per distribution.
- Browser uploads need a CORS-readable `ETag` for multipart. The construct configures it.
- Malware scan: 25 protected buckets per account and Region, 100 GB per scanned object, no scan of SSE-C or archive storage classes. See [Malware Scan](./docs/how-to/malware-scan.md).

See [DOCS.md](./DOCS.md) for how-to guides.
