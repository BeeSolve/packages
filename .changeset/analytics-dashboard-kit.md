---
"@beesolve/analytics-dashboard": patch
---

Internal: the shared dashboard UI, server code and CDK wiring now come from the private `@beesolve/dashboard-kit`, which is bundled at build time. No change to the public API or to the synthesized CloudFormation template. The invitation e-mail wording now comes from the shared kit (the subject "You've been invited to Analytics Dashboard" is unchanged in meaning, and the em dashes in the body are now hyphens). New users are stored without a `domains` attribute, because analytics only ever stored `[]`; reads default to `[]`.
