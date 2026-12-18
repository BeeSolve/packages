---
"@beesolve/auth-service": minor
---

Add opt-in `allowedOrigins` prop. When set, POST auth endpoints reject a request with a present `Origin` header that is not in the list with 403. Unset by default, so existing deployments are unchanged.
