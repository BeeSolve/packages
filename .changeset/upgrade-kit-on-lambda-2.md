---
"@beesolve/analytics-dashboard": patch
"@beesolve/dmarc-dashboard": patch
"@beesolve/email-service-dashboard": patch
"@beesolve/dmarc-parser": patch
"@beesolve/lambda-keep-active": patch
"@beesolve/lint-config": patch
---

Upgrade dependencies. The dashboards now use `kit-on-lambda` 2.0.1 with `@sveltejs/kit` 3.4.1 (all dashboards deploy on the Node.js runtime, so the Bun runtime changes do not apply).
