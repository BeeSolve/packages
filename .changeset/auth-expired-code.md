---
"@beesolve/auth-service": patch
---

`signInComplete` reports a sign-in token that no longer exists as `ExpiredTokenError` (403, "Token has expired.") instead of an unmapped `TokenDoesNotExistError`, which returned a 500 "Unexpected error." once an expired code had been removed. It also emits the `UnsuccessfulAuth` event for it.
