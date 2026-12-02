# ADR-005: Private access with CloudFront signed URLs

The image optimizer package has its own, unrelated ADR-005 about HMAC signed URLs. This one belongs to `@beesolve/file-storage`.

## Status

Accepted

## Context

Private files must be viewable (and, for images, mutable through the optimizer) only by holders of a URL the backend issued, and that URL must expire. The backend is already authenticated, so the package ships no auth surface. Downloads of private files should also work for any file type.

## Decision

- Private files live under the `private` prefix, which the distribution protects with a CloudFront trusted key group. The SDK signs URLs with `@aws-sdk/cloudfront-signer` and a private key the consumer loads (from Secrets Manager).
- `signPrivateUrl` signs the exact URL it returns (canned policy, mutations included). `allowAnyMutation: true` signs a wildcard custom policy `{baseUrl}/{privatePrefix}/{identifier}*`.
- `signDownloadUrl` returns an S3 presigned GET with `response-content-disposition: attachment`. It bypasses CloudFront.
- `publicUrl` and `signPrivateUrl` reject mutations for identifiers that are not `jpg`, `jpeg`, `png` or `webp`, because the S3 behavior would ignore the query silently.

## Rationale

### 1. Trusted key group instead of HMAC

The HMAC scheme in the optimizer's ADR-005 protects the optimizer from arbitrary mutation requests (denial of wallet). It is checked in code at the edge or in the Lambda and does not protect the original. A trusted key group answers a different threat: who may read this file at all. CloudFront validates the signature and expiry natively before any of our code runs (verified in the spikes: the viewer-request function sees only validated requests), there is no edge code to maintain, and the edge holds only the public key. Unsigned requests are rejected by CloudFront and never invoke the Lambda.

### 2. Exact versus wildcard policy

With the exact policy the signature covers the query string, so a holder cannot request other sizes (a URL extended with `&w=200` returns 403). This is the safe default and protects optimizer cost. The wildcard policy fits clients that choose sizes themselves (responsive layouts), at the price that the holder can request any mutation until expiry.

### 3. Shared cache across signatures

Signature parameters (`Expires`, `Policy`, `Signature`, `Key-Pair-Id`) are not in the optimizer cache key, so one cached object serves every valid signature. A signature is validated before the cache lookup, so sharing the entry does not weaken access control.

### 4. Download can bypass CloudFront

A CloudFront URL cannot force `Content-Disposition: attachment` per request without response header policies per file. S3 presigning supports `response-content-disposition` directly, works for any file type and needs no distribution. The cost is that it is a separate mechanism and expiry is bound to the signing credentials.

## Consequences

- A leaked URL grants access to that file until it expires. An exact-policy URL grants only the exact mutation, a wildcard URL grants every mutation of that file. Keep `expiresInSeconds` short for sensitive files.
- A missing private object returns 403 (not 404) for non-images, because S3 with OAC and no `s3:ListBucket` hides existence. Missing images return 404 from the Lambda with `no-store`.
- Deleting a file does not purge CloudFront. A cached copy stays reachable with any valid signature until the cache entry expires or an invalidation runs.
- Key rotation: add a second public key to the key group, deploy, switch the signing key in the consumer, then remove the old key. A group holds up to 5 keys.
- A signed URL created with temporary credentials for S3 (download) stops working when those credentials expire. CloudFront signed URLs depend only on the key pair.
- Revoking one URL before its expiry is not possible without rotating the key.

## Alternatives Considered

### HMAC token checked at the edge

Needs code at the edge, a shared secret there and a key value store for rotation. CloudFront already offers native verification.

### Signed cookies

Better for galleries with many files, not for sharing one file as a link, and cookies need a shared domain. Listed as future work.

### Lambda authorizer or endpoint that streams private files

Adds an auth surface and a hot path to every request, contrary to the SDK-not-endpoint decision.

## References

- CloudFront trusted key groups and custom policies, AWS documentation
- `packages/image-optimizer/docs` ADR-005 (HMAC)
