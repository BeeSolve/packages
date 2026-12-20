---
"@beesolve/auth-service": minor
---

`AuthGateway` exposes the `frontendUri` it was created with. SSR handlers behind its HTTP API can set it as `ORIGIN`, so `@beesolve/lambda-fetch-api` builds request URLs from the public origin instead of the API Gateway host.
