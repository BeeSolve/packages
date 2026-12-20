---
"@beesolve/dmarc-dashboard": patch
---

Internal: the shared dashboard UI, server code and CDK wiring now come from the private `@beesolve/dashboard-kit`, which is bundled at build time. No change to the public API or to the synthesized CloudFormation template. User-visible wording: the invitation e-mail keeps its subject ("You've been invited to DMARC Dashboard"), but the signature separator is now a hyphen instead of an em dash. The first admin created by setup is stored without a `domains` attribute instead of an empty list, because reads default to `[]`.
