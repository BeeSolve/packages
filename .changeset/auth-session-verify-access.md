---
"@beesolve/auth-service": minor
---

Add `grantSessionVerifyAccess(handler)` to `AuthService` and `AuthGateway`. It grants read-only access to the sessions table and sets the session environment variables, so a Lambda that only calls `SessionAuthorizer.verify` (for example a custom realtime authorizer) no longer needs the read and write access of `grantSessionAuthorizerAccess`.
