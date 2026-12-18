---
"@beesolve/dmarc-dashboard": minor
"@beesolve/email-service-dashboard": minor
"@beesolve/analytics-dashboard": patch
---

Security hardening.

- `dmarc-dashboard` and `email-service-dashboard`: `/setup` now claims the setup with a conditional put of a `setup-pending` item and binds it to the submitting browser through a `__Host-SETUP` cookie (SHA-256 of the token stored). Other browsers get 403, and concurrent requests can no longer create two admins. A failed admin creation can be retried from the same browser. See the getting-started guide for recovery.
- All three dashboards send a `Content-Security-Policy` header through SvelteKit `kit.csp` (nonces for inline scripts). `email-service-dashboard` allows `https:` images and inline styles because its sandboxed email preview inherits the policy.
- `dmarc-dashboard`: HTML-escape domain names in the invite email.
