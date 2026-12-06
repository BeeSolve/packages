# ADR-027: Pending Scan Response

## Status

Accepted

## Context

`@beesolve/file-storage` can hold new uploads in a quarantine prefix of the same bucket until a malware scan is done (file-storage ADR-008). While a file waits, a request for its final key finds nothing. Through CloudFront with origin access control that is a 403 for any missing key, which a viewer cannot tell from a real denial. The optimizer already has `s3:List*` through `bucket.grantRead`, so S3 answers it with `NoSuchKey`, and it is the only component on the request path that can look at the quarantine copy. It does not know file-storage, only path prefixes and bucket keys.

## Decision

- `ImageOptimizerPrefix.pendingScanKeyPrefix` (optional) names the key prefix where the unscanned copy of the files under that path prefix waits, for example `quarantine/public` for `public`. The construct passes the mapping as `PENDING_SCAN_PREFIXES` (JSON), only when a prefix sets it.
- When `stat` of the requested key finds nothing, and a pending key can be derived (the matching path prefix is replaced by its pending prefix), the function runs one more `stat` on it. If it exists the response is `202`, `X-Image-Optimizer: pending-scan`, `Retry-After: 2`, `Cache-Control: no-store`, body `Pending malware scan`. Otherwise 404 as before.
- The pending prefix must not be equal to or inside a served path prefix, the construct throws. It never gets a CloudFront behavior.
- No new permission, no `ListBucket` for the origin access control.
- The existence check is a `HEAD` (`source.stat`), never a read of the bytes. The function role keeps `s3:GetObject` on the quarantine prefix through `bucket.grantRead`, and no IAM deny is added.

## Rationale

### 1. Only the function can tell pending from missing

CloudFront cannot distinguish them and the SDK is not on the path of an `<img>` request. One extra `HEAD` for a key that is missing anyway costs nothing for files that exist.

### 2. 202 and not 404, 423 or 503

A file that is being scanned is not an error, and the request will succeed shortly. 202 Accepted with `Retry-After` says that. It is also the status CloudFront never caches (it caches 200, 203, 204, 206, 300, 301, 404, 405, 410, 414 and 501 by default), and `no-store` is honored with `MinTTL` 0 (measured for the 404 and 422 answers in ADR-024), so the next request after the promotion is served. 5xx would fall under CloudFront's error caching rules and trigger alarms, 404 would hide the state. An `<img>` element treats the plain text body as a load error, so browsers need a retry in script. Measured through a deployed distribution on 2026-12-04: eight consecutive requests for a quarantined image returned `202` with `Retry-After: 2`, `Cache-Control: no-store` and `X-Cache: Miss from cloudfront`, and the first request after the promotion returned `200`.

### 3. A generic mapping, not file-storage knowledge

The optimizer stays independent of file-storage. The key layout of the quarantine (`quarantine/{access}/{identifier}`, file-storage ADR-008) is expressed as a per-prefix replacement, which also works when file-storage uses custom prefixes.

### 4. `HEAD` and not `ListObjectsV2` for the check

`HeadObject` has no permission of its own, it requires `s3:GetObject` (AWS docs, HeadObject, Permissions). The function role therefore keeps the ability to read the bytes of unscanned files in `quarantine/`, and IAM does not prevent it. Only the code does: `pendingKey` is passed to `source.stat` and nowhere else, so no decoder ever sees unscanned bytes. `handleRequest.test.ts` and `pipeline.test.ts` cover the path, there is no test that fails when a later change reads `pendingKey`.

The alternative that removes the exposure is an explicit IAM `Deny` of `s3:GetObject` on the quarantine prefix plus an existence check with `ListObjectsV2` (prefix is the exact key, `MaxKeys` 1), which needs only `s3:ListBucket`, already included in `s3:List*`. It was not chosen because the check is on the path of every pending request and the accepted risk is a code defect, not a permission gap an attacker can use. The price difference is small in absolute terms. From the AWS Price List API (eu-central-1, queried 2026-12-04):

| Request                                                | Usage type            | Price per 1,000 | Price per 1 million |
| ------------------------------------------------------ | --------------------- | --------------- | ------------------- |
| `HEAD` (billed as "GET and all other requests")        | `EUC1-Requests-Tier2` | $0.00043        | $0.43               |
| `ListObjectsV2` (billed as "PUT, COPY, POST, or LIST") | `EUC1-Requests-Tier1` | $0.0054         | $5.40               |

A list request costs about 12.6 times a `HEAD`. It would be paid only on the missing-key path.

## Consequences

- A missing image costs one more `HEAD` when a pending prefix is set.
- The function role can read unscanned objects. Reading them is prevented by code only, a change that reads `pendingKey` would silently bypass the scan.
- Files that are not JPEG, PNG or WebP do not reach the function and stay a 403 while pending. The SDK `status` call answers for them.
- The 202 body is not an image, so a browser shows a broken image until the next successful request.

## Alternatives Considered

### 404 with a header

Clients and monitoring treat 404 as final, and `no-store` 404 answers cannot carry the meaning.

### CloudFront custom error response for 403 and 404

It cannot tell a missing file from a pending one without asking an origin, and would apply to every behavior.

### Deny `s3:GetObject` on the quarantine prefix and check with `ListObjectsV2`

Closes the permission gap, because the role could no longer read unscanned bytes, and also stops reading the metadata of unscanned files. Costs about 12.6 times more per check (table above) and one more IAM statement with a test. Deferred, it can be adopted later without changing the response contract.

### Grant `s3:ListBucket` to the origin access control

Turns the 403 into a 404 for every file type, still says nothing about pending, and risks exposing key listings of the origin bucket.

## References

- `packages/file-storage/docs/adr-008-quarantine-and-malware-scan.md`
- ADR-024 (error caching of `no-store` answers)
