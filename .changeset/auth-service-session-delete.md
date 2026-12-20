---
"@beesolve/auth-service": minor
---

Add SDK command `sessionDelete`. It revokes one session of an account by id (the raw session id or the `id` returned by `sessionList`) and throws `NotFoundError` when the account has no such session, so one account cannot revoke another account's session.
