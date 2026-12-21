---
"@beesolve/auth-service": patch
---

Keep session device data across rotations. `SessionAuthorizer.authorize` (used by the SvelteKit handle and `withSession`) now passes the request headers to rotation, and a rotation whose request carries no CloudFront viewer data keeps the previous record's data instead of storing an empty object. Previously every session rotated in-process lost its device type and location after the first refresh interval.

`Sessions.listMany` (and so the SDK `sessionList` command) now drops records past their expiry and returns only the newest record per logical session, so a record still in its post-rotation drain window is no longer listed as a second session. `Session` returned by `getOne` now includes the optional `data`.
