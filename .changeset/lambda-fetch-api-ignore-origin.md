---
"@beesolve/lambda-fetch-api": minor
---

The request URL is no longer built from the attacker-controlled `Origin` header. That made `url.origin` always equal the request `Origin`, which disabled SvelteKit's CSRF check. The URL now uses the `ORIGIN` environment variable when set (a canonical origin such as `https://example.com`), and otherwise the `Host` header.

**Action required behind CloudFront without a forwarded viewer `Host` (for example `kit-on-lambda`):** set `ORIGIN` on the function to the public origin. Without it, `url.origin` is the Function URL host and SvelteKit rejects every `POST` (remote functions, forms) with 403. See the README section "Request URL and the `ORIGIN` environment variable".

The streaming handler now returns `400 Bad Request` for malformed request URLs instead of failing with a stack trace.
