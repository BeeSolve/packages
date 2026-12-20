---
"@beesolve/client-errors": minor
---

New package for browser error reporting. `reportClientErrors()` captures global errors and unhandled rejections in the browser and posts them to a silent `204` report endpoint. The `ClientErrorsReporter` construct adds that endpoint to an existing CloudFront distribution: it verifies the host app session read-only, rate limits per user and stores errors in DynamoDB with a TTL (90 days by default). The `ClientErrorsDashboard` construct deploys a standalone dashboard that groups errors by fingerprint and tracks a `new`, `inProgress`, `resolved` or `ignored` status per group. The `ClientErrorsDashboard` Lambda rejects requests that did not come through CloudFront: an `OriginToken` secret is set as `ORIGIN_TOKEN` and sent as the `x-origin-token` header, so direct `execute-api` calls get `403`.
