---
"@beesolve/analytics-dashboard": patch
---

Internal: the shared dashboard UI, server code and CDK wiring now come from the private `@beesolve/dashboard-kit`, which is bundled at build time. No change to the public API, and the existing resources keep their logical ids. The invitation e-mail wording now comes from the shared kit (the subject "You've been invited to Analytics Dashboard" is unchanged in meaning, and the em dashes in the body are now hyphens). New users are stored without a `domains` attribute, because analytics only ever stored `[]`; reads default to `[]`.

The dashboard Lambda now rejects requests that did not come through CloudFront. A generated `OriginToken` secret is set as `ORIGIN_TOKEN` on the handler and sent by CloudFront as the `x-origin-token` header, so direct calls to the `execute-api` URL get `403`. Only new resources are added; existing logical ids are unchanged.
