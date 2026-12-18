---
"@beesolve/lambda-function-url-protection": major
---

Breaking: `protectFetch` and `protectHandler` now throw when called while `ORIGIN_TOKEN` is unset or empty, instead of passing requests through. Handlers shared with non-token origins must not be wrapped for those deployments.
