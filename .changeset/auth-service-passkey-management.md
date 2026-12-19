---
"@beesolve/auth-service": minor
---

Add SDK commands `passkeyList` and `passkeyDelete`. `passkeyList` returns public passkey metadata (`credentialId`, `createdAt`, `updatedAt`, `backedUp`, `transports`, `aaguid`) and never key material. `passkeyDelete` removes one passkey of an account and cannot delete an email account or another account's credential.
