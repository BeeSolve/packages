---
"@beesolve/dmarc-consumer": minor
"@beesolve/dmarc-dashboard": minor
"@beesolve/email-service-dashboard": minor
"@beesolve/auth-service": minor
---

Live job status in the DMARC dashboard. `DmarcDashboard` accepts `realtime: { scope }`, which adds an IoT Core WebSocket behind CloudFront so the domain page refreshes when an IP backfill or DNS refresh finishes. `DmarcConsumer.grantRealtime(realtime)` lets the tasks worker publish the new `jobRunChanged` channel, exported from `@beesolve/dmarc-consumer/realtime`. The realtime authorizer of `@beesolve/auth-service` now hashes a session `userId` that is not a valid realtime id (an email address, for example) instead of denying the connection. `EmailServiceDashboard` accepts the same `realtime: { scope }` prop and pushes message changes to the overview, messages list and message detail pages.
