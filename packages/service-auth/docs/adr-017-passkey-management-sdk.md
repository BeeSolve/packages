# ADR-017: Passkey Management Through SDK Commands

## Status

Accepted

## Context

Passkey credentials are stored in the accounts table (`id = accountId`, `username = credentialId`, `type = "passkey"`). Apps need to show a user their passkeys and let them remove one. Without SDK support, an app would need read and write access to the accounts table and knowledge of its key schema.

## Decision

1. Add two SDK commands: `passkeyList` (`{ accountId }`) and `passkeyDelete` (`{ accountId, credentialId }`).
2. `passkeyList` returns `credentialId`, `createdAt`, `updatedAt`, `backedUp`, `transports` and `aaguid`. It never returns `publicKey`, `counter` or `algorithm`.
3. `passkeyDelete` deletes `{ id: accountId, username: credentialId }` with the condition `type = "passkey"`. A missing credential, a credential of another account, or an email account raises `BadRequestError`.
4. No rename. Passkeys store no display name.
5. No CDK change. The SDK handler already has read and write access to the accounts table, and consumers only need `grantSdkAccess`.

## Rationale

The accounts table is an internal detail of the package. Exposing it to apps couples them to the key schema and widens their permissions. The SDK handler already owns that access, so two commands keep the surface small. The delete condition prevents the command from removing the email account that the user signs in with.

## Consequences

- Deleting the last passkey is allowed. The email code method remains.
- Sessions created with a removed passkey stay valid until they expire. Use `deleteAllSessions` to end them.
