# ADR-017: Serve the Original With `original=1`

## Status

Accepted

## Context

There was no way to get the stored bytes back through the image URL. An empty mutation list gives a URL without a query string, which still goes through the pipeline: the image is sniffed, decoded and re-encoded to WebP when that is smaller. Callers need the exact file for downloads, non-image content under an asset prefix, and originals above `maxSourceBytes`.

## Decision

- `original=1` is its own parameter, like `placeholder`. `original=0` is the default and is dropped by `canonicalizeQuery`, so it shares a cache entry with the plain URL.
- Combined with any other supported parameter, `original=1` answers 400 (`Parameter "original" can not be combined with other parameters, remove w`). The check lives in `canonicalizeQuery`, so the CloudFront Function answers at the edge and the Lambda answers the same when called directly. Parameters that canonicalize to their default (`q=75`, `fit=clip`, `placeholder=0`) are dropped first and do not count. Unsupported parameters such as tracking parameters are dropped as before.
- `processImage` short-circuits after `stat` and before `sniff`. A missing key is still 404. The response streams `source.stream(key)` with the stored `Content-Type`, `Cache-Control: public, max-age={cacheTtl}`, `X-Content-Type-Options: nosniff` and `X-Image-Optimizer: original`. `Vary: Accept` is omitted, because the bytes never depend on `Accept`.
- `maxSourceBytes` and `maxPixels` do not apply, nothing is decoded. No intermediate is read or written.
- The SDK gets an `original` mutation in the output group and `.original()` on the builder. It throws when combined with any other mutation, including `rect` and chains.
- Large files stream through the Lambda. There is no redirect.

## Rationale

### 1. Streaming through the Lambda is the simplest safe option

A streamed Lambda response can be up to 200 MB. Bandwidth is not capped for the first 6 MB and is limited to 2 MBps afterwards, so a 100 MB file needs about 50 seconds. The function `timeout` (default 30 seconds) must cover the transfer, otherwise the response is cut off. Operators who serve large originals raise `timeout`. The construct already derives the CloudFront origin read timeout from it.

A redirect needs a URL the client can reach. The source bucket is private and reached only through the optimizer (ADR-006), so a redirect would need pre-signed URLs (a new credential path, a per-request signature that breaks caching) or a public path (a policy change). Both widen the attack surface for a convenience feature. Non-image files that need to be large and fast already have the extension-based S3 behaviors (ADR-004), which is the documented alternative for such files.

### 2. Difference to an empty mutation list

An empty list re-encodes to WebP when the browser accepts it and the result is smaller, applies EXIF orientation, strips metadata, rejects files above `maxSourceBytes` with 422 and varies on `Accept`. `original=1` returns the stored bytes, metadata included, for any content type, with no limits besides the Lambda response quota.

### 3. 400 instead of ignoring other parameters

Silently ignoring `w=100` would return a full-size file and hide the mistake. Because default-valued parameters are dropped first, generated URLs never trip the check.

### 4. The edge function stays small

The rule is a few lines inside `canonicalizeQuery`. The built CloudFront Function is 8625 bytes of the 10240 byte limit.

## Consequences

- Original bytes keep EXIF data, including location. Callers that expose user uploads must decide whether that is acceptable. The prefix restriction (ADR-014) and signed URLs apply as usual.
- A cached original and a cached optimized image of the same key are separate cache entries (different query string).
- Transfers above the first 6 MB are slow and hold a Lambda for their duration.
- The response has no `Content-Length`, like the other streamed passthrough responses.

## Alternatives Considered

### Redirect to S3

Rejected, see Rationale 1.

### Ignore other parameters

Rejected, see Rationale 3.

### Treat an empty mutation list as original

Rejected, it would change the output of every existing plain URL.
