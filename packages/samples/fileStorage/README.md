# fileStorage sample

Deploys `@beesolve/file-storage` behind `@beesolve/auth-service` with a small upload page.

- One CloudFront distribution serves the page, `/api/*`, `/auth/*`, `/public/*` and `/private/*`, so the browser talks to a single origin.
- The page signs in with an email address and a code, uploads a file straight to S3 with `uploadFile` (below 16 MiB) or `uploadFileMultipart` (16 MiB and above) from `@beesolve/file-storage/client`, and shows a gallery. Images are shown through the image optimizer as a 200 px thumbnail with a 1200 px variant behind the "Open" link, other files are plain links, and every file has a "Download" button (S3 presigned GET with `Content-Disposition: attachment`). Private files use CloudFront signed URLs and show how long the signature is still valid.
- After a browser upload the page polls `GET /api/files/{identifier}/status` and shows "uploaded and confirmed" once the upload notification (EventBridge `Object Created` through `storage.onUploaded`, parsed with `parseUploadedEvent`) reached the consumer Lambda. For images the consumer also calls `readImageDimensions` (ranged `GetObject`, so it has `s3:GetObject` on the bucket) and stores `width` and `height` on the ownership item. The gallery shows a centre crop of every image next to the thumbnail.

## Why the API sits behind the auth gateway

The SDK signs uploads with the credentials of the Lambda that calls it, and the package ships no upload endpoint. An open upload API lets anyone store files in the bucket, so every route here is behind the session authorizer (`auth.addAuthorizedEndpoint`).

Ownership is the consumer's job. The `Files` table (`pk = identifier`) holds `userId`, `access`, `filename`, `contentType`, `size`, `status` and, for images, `width` and `height` (size after EXIF orientation). `POST /api/uploads` creates the item with `attribute_not_exists(pk)`, every other route loads the item and answers 404 when `userId` differs, so one user cannot sign URLs for another user's private files.

## Routes

| Route                                     | Purpose                                                                                                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/uploads`                       | `createUpload` or `createMultipartUpload` (16 MiB threshold). Optional `partSizeBytes`, `initialParts`                                                                                                             |
| `POST /api/uploads/{identifier}/parts`    | `signUploadParts` for the stored multipart upload                                                                                                                                                                  |
| `POST /api/uploads/{identifier}/complete` | `completeMultipartUpload`                                                                                                                                                                                          |
| `GET /api/files`                          | Own files                                                                                                                                                                                                          |
| `GET /api/files/{identifier}?w=&crop=`    | `publicUrl` or `signPrivateUrl` (exact-URL policy, `expiresInSeconds` up to 3600, default 300). `crop=x,y,width,height` cuts a `rect` out of the image after the `w` resize, the stored size is passed as `source` |
| `GET /api/files/{identifier}/download`    | `signDownloadUrl`                                                                                                                                                                                                  |
| `GET /api/files/{identifier}/status`      | `pending` until the upload notification arrived, then `uploaded`                                                                                                                                                   |

The Lambda loads the CloudFront private key from the generated Secrets Manager secret once per cold start.

## Deploy

The bucket CORS and the Lambda `BASE_URL` need the CloudFront URL, which does not exist before the first deploy (the distribution cannot be referenced without a circular dependency). Follow the first-deployment steps:

1. Set `SAMPLES_FILE_STORAGE_FRONTEND_URI` in `mise.toml` to a placeholder such as `https://placeholder.example.com`.
2. `mise exec -- bun run deploy:fileStorage`, then read the `Url` output.
3. Put that URL into `SAMPLES_FILE_STORAGE_FRONTEND_URI` and deploy again.

The stack uses the generated key pair, `RemovalPolicy.DESTROY` for the bucket and `multiPageApplication` with `customErrorPage: false` for the site. The default single page application mode answers every 404 of every behavior with `index.html` and status 200, which hides the API's 404 answers and missing images.

The auth gateway adds an `edge-lambda-stack-*` stack in us-east-1 with a Lambda@Edge function. Deleting it fails with "replicated function" until CloudFront has removed the replicas, which takes hours after the distribution is gone. Run the destroy again later. The replicas also write a log group `/aws/lambda/us-east-1.edge-lambda-stack-...` in the regions that served requests, delete it by hand.

The CloudFront distribution limits (10 public keys and 10 key groups per account) apply, so destroy test stacks with `bun run integ:fileStorage:destroy`.

## Sign-in

The auth service generates a random one-time code and delivers it as an `EmailCodeAuth` event. This sample sends no email: the `AuthCodes` Lambda writes the code to the `DevCodes` table (output `DevCodesTableName`) and logs it. Read it there after requesting the code.

## Verification

| File              | Purpose                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `app.ts`          | CDK app with only this stack (`FILE_STORAGE_STACK_NAME` sets the stack name)                                                    |
| `verify.ts`       | Checks against a deployed stack: `bun run verify:fileStorage <url> [dev codes table]`, needs AWS credentials to read `DevCodes` |
| `browserCheck.ts` | Drives the page in Chrome with `Bun.WebView`: signs in, uploads a small file and a 17 MiB file, `verify:fileStorage:browser`    |

`verify.ts` covers: the stored size of uploaded JPEGs (also one with EXIF orientation 6, stored as 600x800), `rect` chains after `?w=` returning the cropped size through CloudFront (public, signed private and on the rotated JPEG), an API call without a cookie is rejected, a public image mutated to WebP, a private URL without signature (403), with a valid signature (200), tampered, with a changed mutation and expired (403), a PDF served inline, an HTML file served as an attachment with `nosniff`, an upload with a wrong `Content-Type` rejected by S3, a second user getting 404 for the first user's file, a 20 MiB multipart upload (5 MiB parts, one initial part, the rest through `signUploadParts`) downloaded with identical content, and the status of every uploaded file becoming `uploaded` while a never performed upload stays `pending`.

`browserCheck.ts` also uploads a PNG drawn in the browser and waits for the cropped variant in the gallery (200x150 of an 800x600 original). It confirms in a real browser that the CORS configuration of the bucket works from the CloudFront origin and that the `ETag` of a part is readable.
