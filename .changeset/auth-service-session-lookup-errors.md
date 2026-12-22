---
"@beesolve/auth-service": patch
---

`authorize` and `verify` no longer treat every session lookup failure as "session not found". Only a missing or malformed session record gives an `invalid` result. Storage errors such as throttling, timeouts or credential failures are now thrown, so a transient DynamoDB error no longer signs the user out and no longer asks the client to clear a valid session cookie.
