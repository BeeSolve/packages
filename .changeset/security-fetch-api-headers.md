---
"@beesolve/lambda-fetch-api": patch
---

Do not throw for events without `headers`. Document that `ORIGIN` should be set because `Host` and `X-Forwarded-Proto` are client controlled otherwise.
