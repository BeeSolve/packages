# ADR-023: Cache only responses with an explicit Cache-Control

## Status

Accepted. Fixes problem 1 of ADR-022. The `DefaultTTL` 0 part is superseded by ADR-024 (`failureCacheTtl`, default 5 minutes). The claims about CloudFront error caching of handler errors below were corrected by ADR-024 and measured.

## Context

The image cache policy used `DefaultTTL` = `cacheTtl` (one year by default). CloudFront applies the default TTL to every origin response without `Cache-Control`. When the Lambda exceeds its timeout, the Function URL answers HTTP 200 with the body `{"errorType":"Sandbox.Timedout",...}` and no `Cache-Control`, so the failure was cached for a year (ADR-022, reproduced on the sample stack with `rect=0,0,8000,6000` on a 48 megapixel original).

Audit of the handler: every response it produces sets `Cache-Control`. Optimized, passthrough (unsupported format, not smaller), `original=1` and placeholder responses send `public, max-age={cacheTtl}`. Every error (400, 404, 405, 422, 501) goes through `textResponse`, which sends `no-store`. Only the platform produces responses without it: timeouts, out-of-memory kills and runtime errors.

## Decision

- The image cache policy has `DefaultTTL` 0, `MinTTL` 0 and `MaxTTL` = `cacheTtl`. Responses are cached for the `max-age` they carry, capped by `cacheTtl`. Responses without `Cache-Control` are not cached.
- The `/{prefix}/*` behavior for other bucket files keeps `CachingOptimized` (default TTL one day). S3 objects have no `Cache-Control` by default, so a zero default would make every file a miss.
- CloudFront error caching is not configured. The minimum TTL of 10 seconds applies to 4xx and 5xx answers, including the 502 and 504 CloudFront generates when the Function URL fails or exceeds the read timeout. It limits the repeat rate of a failing URL to one invocation per 10 seconds and edge location, and no custom error response is needed.
- `tests/handleRequest.test.ts` asserts `Cache-Control` on every response path and `tests/cdk.test.ts` asserts the TTLs.

## Rationale

The handler is the authority on what may be cached. Making the policy default fail closed means a response the handler did not mark cacheable never sticks, whatever produced it. Alternatives that detect the timeout body are not possible in a cache policy.

## Consequences

- A timeout is no longer cached. Each request for such a URL invokes the function again and runs to the timeout, so a client that retries a too-heavy `rect` pays every time (reserved concurrency and a timeout well above the heaviest request limit the impact).
- Existing distributions get the new policy on deploy. Responses cached earlier stay until they expire or are invalidated.
- A handler change that drops `Cache-Control` from a response now results in no caching instead of a year, which is visible in `x-cache: Miss`.

## Alternatives Considered

### Keep `DefaultTTL` and invalidate by hand

Does not prevent the broken image, only repairs it after someone notices.

### Short default TTL (for example 60 seconds)

Still caches the timeout body for that time and adds a second TTL to document. Zero is simpler.

### Custom error response for the timeout body

CloudFront matches status codes, and the timeout is a 200.

## Verification

Redeployed `SamplesImageOptimizer` and requested a rect that exceeds the timeout on a fresh URL. The Sandbox.Timedout body was returned twice, both times without a hit, and normal responses were still `x-cache: Hit from cloudfront` on repeat. Details are in the changeset and the work report for this change.
