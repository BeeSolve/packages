# ADR-024: Short negative cache for platform errors (`failureCacheTtl`)

## Status

Accepted. Supersedes the `DefaultTTL` 0 part of ADR-023. The rest of ADR-023 (handler sets `Cache-Control` on every response, `MaxTTL` = `cacheTtl`, no custom error responses) stays.

## Context

ADR-023 set `DefaultTTL` to 0 so that a Lambda timeout (HTTP 200, body `Sandbox.Timedout`, no `Cache-Control`) is not cached for a year. The price is that every repeat of an expensive failing URL, for example a `rect` over a 48 megapixel original that hits the 30 second timeout, runs the full timeout again. A client or crawler that retries such a URL multiplies the cost.

The responses without `Cache-Control` are exactly the ones the platform produces itself (timeout, runtime error, out-of-memory kill). Every handler response carries `Cache-Control` (`public, max-age={cacheTtl}` or `no-store`), so the cache policy `DefaultTTL` only applies to platform errors.

## Decision

- New construct prop `failureCacheTtl` (`Duration`, default 5 minutes). It is the `DefaultTTL` of the image cache policy. `MinTTL` stays 0, `MaxTTL` stays `cacheTtl`.
- `Duration.seconds(0)` disables it (ADR-023 behavior). The value must be a whole number of seconds and must not exceed `cacheTtl`, otherwise the construct throws.
- 4xx and 5xx statuses are not governed by it. CloudFront applies its error caching rules to them (see Rationale).

## Rationale

### 1. It only touches responses without `Cache-Control`

CloudFront documents that with `MinTTL` 0 an origin response that has no `Cache-Control: max-age` is cached for `DefaultTTL`, and that `no-cache`, `no-store` and `private` are respected. Responses with `max-age` use it, capped by `MaxTTL`. Measured on the sample stack, see Verification.

### 2. Negative caching per cache key is a throttle for repeats only

The entry is per cache key (canonical query string and `Accept`) and per edge location. It stops the same URL from being processed again for 5 minutes. It does not limit distinct URLs, a client that varies `q` or `w` still gets a miss for each. Limiting distinct URLs is the job of `reservedConcurrentExecutions` and, for rates per client, AWS WAF rate-based rules. Neither is part of this change.

### 3. The cost is a transient failure sticking for 5 minutes

A timeout caused by a cold start or a load spike, not by the URL, is served to every viewer of that edge location for the TTL, with `Content-Type: application/octet-stream` and the JSON error body, status 200. The entry expires without invalidation. A deployment that has to clear it can invalidate the path. The default is a compromise, lower it or set 0 if transient failures are more likely than repeated heavy requests.

### 4. The TTL can not distinguish failures

A cache policy has one default TTL. It can not be shorter for timeouts than for out-of-memory kills, and it can not be conditional on the body.

## Consequences

- A repeat of a timed-out URL within the TTL is `x-cache: Hit from cloudfront` with an `age` header and takes tens of milliseconds, no invocation.
- A transient platform error is visible to viewers for up to `failureCacheTtl`.
- Existing distributions get the new policy on deploy.
- The status of such a cached response is 200, so monitoring based on status codes does not see repeats.

## Alternatives Considered

### Keep `DefaultTTL` 0 (ADR-023)

Every repeat costs the full timeout. Rejected as the default, still available with `0`.

### Custom error response for the timeout

CloudFront matches status codes, the timeout is a 200.

### Make the handler fail fast before the timeout

Would bound the cost but not the repeat rate, and it needs a time budget inside the pipeline. Not decided here.

### WAF rate limiting

Limits distinct URLs per client, but needs a WAF web ACL on the distribution, which is outside the construct. Recommended in addition, not instead.

## Verification

Redeployed `SamplesImageOptimizer` (cache policy updated in place) and used a 8000x6000 JPEG (6.4 MB) under `assets/measure/neg/` with a unique cache key.

- `rect=0,0,8000,6000&q=61`: first request HTTP 200, 30.16 s, `x-cache: Miss from cloudfront`, 139 byte `Sandbox.Timedout` body, no `Cache-Control`. 11 repeats over 276 s: `x-cache: Hit from cloudfront`, 38 to 89 ms, `age` 25, 50, 75 ... 276. The request 331 s after the first (age would have been about 301) was `Miss`, 27.8 s, HTTP 200 with a 2.5 MB image and `Cache-Control: public, max-age=31536000`. The entry expired after 300 s as configured, and the URL that had timed out succeeded on the retry, which is the transient failure trade-off in practice.
- `w=400&q=61` on the same file: `Cache-Control: public, max-age=31536000`, `Miss` then `Hit` (53 ms), `x-image-optimizer: optimized`.
- Handler errors with `no-store`: a missing file (404) requested 5 times within 20 seconds, including at 12 s after the previous one, produced 5 Lambda `REPORT` lines. A corrupt JPEG (422) requested 3 times produced 3. So `no-store` is honored with `MinTTL` 0. The CloudFront documentation lists 404 as a cached status code, with a minimum of 10 seconds, which this did not show. The claim in ADR-023 and the README that handler errors are cached for 10 seconds despite `no-store` was therefore wrong for 404 and 422 and was removed. A 400 for an invalid query is answered by the CloudFront Function and never reaches the origin.
- 429, measured 2026-12-03 (`SamplesImageOptimizer`, POP VIE50-P1, reserved concurrency 0 set with `put-function-concurrency` and removed with `delete-function-concurrency`, the sample sets none): a fresh URL returned `429` with `x-amzn-errortype: TooManyRequestsException` and `x-cache: Error from cloudfront`, no `age` header, no `Cache-Control`. After the concurrency limit was removed (a fresh URL answered 200 after 2 s), the same URL requested at 3 s returned `200 Miss from cloudfront`, and again `200 Miss` at 16 s. So the 429 was not cached for 10 seconds. The documentation lists no 429 among the cached statuses, which matches. The README no longer claims a 10 second cache for 429. (The second `Miss` at 16 s is an unrelated edge cache node.)
- 502 and 504 not provoked, they stay documentation only. The Function URL runs in `RESPONSE_STREAM` mode: with the function timeout set to 1 second the log shows `Duration: 1000.00 ms` and the viewer still got `200` (headers are sent before the work ends, the body is cut), and with 128 MB of memory a 7000x7000 `rect` (49 megapixel, 2.7 MB JPEG) finished without an out-of-memory kill. A 502 would need a failure before the first byte, a 504 needs the origin read timeout (30 s default) to expire while the function is still allowed to run. The function configuration (timeout 30, memory 2048, no reserved concurrency) was restored and checked.
- `bun imageOptimizer/verify.ts`: 114 passed, 0 failed.
