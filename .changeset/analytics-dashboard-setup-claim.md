---
"@beesolve/analytics-dashboard": patch
---

Security hardening: `/setup` now claims the setup with a conditional put of a `setup-pending` item and binds it to the submitting browser through a `__Host-SETUP` cookie (SHA-256 of the token stored). Other browsers get 403, and concurrent requests can no longer create two admins. A failed admin creation can be retried from the same browser. See the getting-started guide for recovery.
