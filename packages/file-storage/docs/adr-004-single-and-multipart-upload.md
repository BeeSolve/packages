# ADR-004: Single and Multipart Presigned Upload

## Status

Accepted

## Context

Browsers must upload files straight to S3 without the bytes passing through the consumer's backend. Files range from a few KiB to many GiB. The SDK runs inside the consumer's authenticated backend and hands the browser everything it needs to upload.

## Decision

- Small and medium files use a presigned `PUT` (`createUpload`). The result is `{ url, httpMethod: "PUT", headers }` where `headers` are exactly the signed headers the uploader must send.
- Large files use S3 multipart upload. `createMultipartUpload` creates the upload server-side (with `ContentType` and `ContentDisposition`), computes the part layout and presigns `UploadPart` URLs. `completeMultipartUpload` and `abortMultipartUpload` run in the consumer's backend with its own credentials.
- Limits: a single PUT is at most 5 GiB, a multipart upload has at most 10000 parts, every part except the last is at least 5 MiB. `partSizeBytes = max(requested ?? 8 MiB, 5 MiB, ceil(size / 10000))`, `size` is required, `partSizeBytes` is at most 5 GiB.
- Expiry covers the whole transfer. The default for a single PUT with known `size` is `ceil(size / 1 MiB/s)` seconds, at least 60 and at most 604800. With unknown size the default is 3600 s. The caller can pass `expiresInSeconds` (1 to 604800).
- Each part URL defaults to 300 s (maximum 604800). `createMultipartUpload` returns URLs for the first `initialParts` parts (default 10), `signUploadParts` issues fresh URLs for any subset shortly before those parts start or when a retry needs a new URL. It is stateless, the ranges are recomputed from `size` and `partSizeBytes`.
- No presigned POST. Completion is not presigned.

## Rationale

### 1. Presigned PUT plus multipart with server-side completion

PUT has a simple response shape and signs `Content-Type`, `Content-Disposition` and, when `size` is known, `Content-Length` (`signableHeaders` includes `content-type`, see ADR-003). Multipart is the only way past 5 GiB and gives per-part retries and parallelism in the browser.

### 2. No presigned POST

A POST policy would allow a size range instead of an exact size, but it needs a form-data body and a different response shape (`url` plus `fields`) for the browser helper. Presigned PUT with a signed `Content-Length` binds the size exactly, and one `{ url, httpMethod, headers }` shape serves single uploads.

### 3. Completion is not presigned

`CompleteMultipartUpload` needs the ETags the browser collected, and it makes the object visible. Presigning it would let the browser finish an upload with arbitrary parts. The browser sends the ETags to the consumer's backend, which completes with its own credentials and can run its own checks first.

### 4. Expiry covers the whole transfer

The Task 2 spike showed that an upload must FINISH before the URL expires. With a 10 s expiry an 8 s upload succeeded and a 14 s upload was cut off at about 13 s with 403 "Request has expired". `UploadPart` behaves the same. A request started after the expiry is also rejected. A single PUT URL therefore has to live as long as the transfer takes, which is why the default is derived from `size`. For multipart each part (8 MiB by default) has to finish within its own window, so short windows (300 s) combined with `signUploadParts` keep leaked URLs short-lived while slow connections still work. A browser uploads parts in waves, so the URL of a late part is signed late instead of at creation.

### 5. Credentials lifetime

A URL presigned with temporary credentials stops working when the credentials expire, even if `X-Amz-Expires` is longer. In the spike credentials with a 900 s session and a 3600 s URL returned 200 at the start and 400 "The provided token has expired" after 15 minutes. A URL is valid until the earlier of its expiry and the credentials expiry. Lambda role credentials do not expose their expiry through the SDK, so the effective lifetime of Lambda-role URLs was not measured. For long windows use long-lived credentials or request URLs shortly before use.

### 6. Part URLs sign only the host

`UploadPart` URLs sign `host` only, so the browser sends no extra headers and the URL does not bind a body size. A holder of a part URL can upload any body size to that part during the window (up to the S3 part limit). The consumer should call `HeadObject` after completion and compare `ContentLength` with the expected size before trusting the file. Part size cannot be enforced by signature, which is the price for the simple, header-free part request.

## Consequences

- The consumer needs three backend endpoints for multipart: create, sign parts, complete (plus abort). The browser helper in a later task drives them.
- `createUpload` with unknown `size` gets a 3600 s URL, which is longer than the 60 s default of an earlier draft. Passing `size` gives a tighter window and a size-bound signature.
- Callers must verify the final object size after multipart completion.
- Abandoned multipart uploads are cleaned up by the bucket lifecycle abort rule (7 days, in the CDK construct), `abortMultipartUpload` ends them early.

## Alternatives Considered

### Presigned POST

Rejected, see Rationale 2.

### Long-lived part URLs for the whole upload

Rejected. A 100 GiB upload would need URLs valid for days, and a leaked URL stays usable for that long. Fresh URLs per wave limit exposure.

### Presigned completion

Rejected, see Rationale 3.

### Stateful part tracking in the SDK

Rejected. The SDK holds no state, `signUploadParts` recomputes ranges from `size` and `partSizeBytes`, so any backend instance can serve any request.

## References

- Findings From Task 2 Spikes in `.kiro/plans/file-storage.md`
