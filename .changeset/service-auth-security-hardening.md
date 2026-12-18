---
"@beesolve/auth-service": major
---

Security hardening.

- `redirectTo` on `signInComplete`, `passkeyAuthComplete`, `signOut` and `endImpersonation` is validated by one shared schema. It is no longer URL-decoded before the check (so a value that clients percent-encoded is now used as sent), and rejects `/\host`, `//host`, control characters and anything not a same-origin path with `400`. Malformed input no longer causes a `500`.
- Passkey registration endpoints now resolve the session with `verify()`, so expired and rotated-out sessions are rejected.
- New optional `hashSessionIds` prop on `AuthGateway` and `AuthService` (and `hashIds` on `Sessions`) stores `sha256(sessionId)` in DynamoDB instead of the raw id. Default off; toggling it invalidates existing sessions.
- Cookie parsing splits on the first `=` only.
- Documented authorizer `Allow` semantics and caching, OTP limits and the passkey user-verification behavior in a new "Security Notes" guide.
