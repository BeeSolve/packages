---
"@beesolve/dmarc-dashboard": patch
"@beesolve/email-service-dashboard": patch
"@beesolve/analytics-dashboard": patch
"@beesolve/client-errors": patch
---

`cdk synth` now fails with "auth.frontendUri is missing - the dashboard needs @beesolve/auth-service >= 2.4.0" when the `AuthGateway` passed as `auth` comes from an older `@beesolve/auth-service`. Before, the handler was deployed without `ORIGIN`, and SvelteKit rejected every form and remote function call with `403` ("Cross-site remote requests are forbidden").
