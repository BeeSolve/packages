---
"@beesolve/lambda-fetch-api": minor
---

The request URL is no longer built from the attacker-controlled `Origin` header. That made `url.origin` always equal the request `Origin`, which disabled SvelteKit's CSRF check. The URL now uses the `ORIGIN` environment variable when set (a canonical origin such as `https://example.com`), and otherwise the `Host` header. Set `ORIGIN` when the function runs behind a CDN that does not forward the viewer `Host`. The streaming handler now returns `400 Bad Request` for malformed request URLs instead of failing with a stack trace.
