---
"@beesolve/email-service-dashboard": patch
---

Internal: the shared dashboard UI, server code and CDK wiring now come from the private `@beesolve/dashboard-kit`, which is bundled at build time. No change to the public API or to the synthesized CloudFormation template. User-visible wording: the invitation e-mail keeps its subject ("You've been invited to Email Dashboard"), but the signature separator and the dash in the body are now hyphens instead of em dashes. The edit-user role control is now a set of radio buttons instead of a select.
