---
"@beesolve/dmarc-dashboard": patch
"@beesolve/email-service-dashboard": patch
"@beesolve/analytics-dashboard": patch
"@beesolve/client-errors": patch
---

The Content Security Policy restricts `frame-src`, `media-src`, `worker-src` and `manifest-src` to `'self'`. `strictCsp()` from kit-on-lambda sets no `default-src`, so these directives had no restriction since the move to the strict policy. The dashboards load frames (the email preview), media, workers and manifests only from their own origin, so nothing changes for them.
