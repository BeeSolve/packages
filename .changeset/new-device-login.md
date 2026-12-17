---
"@beesolve/auth-service": minor
---

Detect logins from a new device. A `__Host-DID` cookie identifies the device and a new `Devices` DynamoDB table (created on deploy) stores its SHA-256 per account with an atomically incremented `count`. A new device emits a `NewDeviceLogin` event with `isFirstDevice` and the raw request signals, which are not stored. Add the optional `deviceRetention` prop (default 365 days).
