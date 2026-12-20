---
"@beesolve/email-service-dashboard": patch
---

Internal: the shared dashboard UI, server code and CDK wiring now come from the private `@beesolve/dashboard-kit`, which is bundled at build time. No change to the public API, and the existing resources keep their logical ids. User-visible wording: the invitation e-mail keeps its subject ("You've been invited to Email Dashboard"), but the signature separator and the dash in the body are now hyphens instead of em dashes. The edit-user role control is now a set of radio buttons instead of a select.

The dashboard Lambda now rejects requests that did not come through CloudFront. A generated `OriginToken` secret is set as `ORIGIN_TOKEN` on the handler and sent by CloudFront as the `x-origin-token` header, so direct calls to the `execute-api` URL get `403`. Only new resources are added; existing logical ids are unchanged.
