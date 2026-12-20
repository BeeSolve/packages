---
"@beesolve/auth-service": minor
---

Add SDK command `sessionDelete`. It revokes one session of an account by the `id` returned by `sessionList`. It is a single conditional delete on the account's `userId`, so one account cannot revoke another account's session. An unknown session throws `NotFoundError`.
