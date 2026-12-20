---
"@beesolve/dmarc-dashboard": patch
"@beesolve/email-service-dashboard": patch
"@beesolve/analytics-dashboard": patch
"@beesolve/client-errors": patch
---

Require `kit-on-lambda` `^2.4.3`. Earlier 2.4.x releases fail every request on a custom CloudFront origin with `ORIGIN_TOKEN must be set to a non-empty value`.
