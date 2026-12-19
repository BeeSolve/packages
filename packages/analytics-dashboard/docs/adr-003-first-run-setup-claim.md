# ADR-003: First-run setup claim

## Status

Accepted

## Context

`/setup` is a public route. While the `setup` item is missing, it creates the auth account and an admin user for any email address. `markComplete` ran last, so two concurrent requests both created an admin, and anyone who reached a fresh deployment before the owner could register their own address as admin (security audit finding 1, first fixed in `dmarc-dashboard` and `email-service-dashboard`).

Removing the route in favor of a deploy-time admin email or secret would change the construct API and the first-run flow. The owner chose to keep the route and make the claim atomic and bound to one browser.

## Decision

- The first submit writes `system#config` / `setup-pending` with a conditional put (`attribute_not_exists(pk) AND attribute_not_exists(sk)`). The item holds the SHA-256 (base64url) of a `randomBytes(32)` token and `startedAt`.
- The token is set in the `__Host-SETUP` cookie (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, 7 days). In `vite dev` the name is `SETUP` and the cookie is not `Secure`, because browsers reject `__Host-` cookies over plain HTTP.
- A later submit proceeds only when its cookie hashes to the stored value (`timingSafeEqual`). Otherwise it tries to claim again, and a failed claim returns 403.
- Only after the claim does the handler create the auth account and the admin user, then write the `setup` item (the existing completion marker) and delete the cookie.
- A failure after the claim leaves the pending item. The same browser submits again. "Already exists" results from the auth account and the user are treated as success on that retry.
- The page `load` and `isComplete`/`get` keep checking only the `setup` item, so nothing else changes for completed installations.

## Rationale

### 1. The conditional put is the lock

DynamoDB serializes the conditional put, so exactly one request wins the claim. This closes the race in which two admins were created.

### 2. Hash the token at rest

This follows the `__Host-DID` device cookie in `@beesolve/auth-service`, which stores only the SHA-256 of the cookie value. A read of the table (backup, export, a role with read access) cannot be replayed as the setup cookie. The token has 256 bits of entropy, so a fast unsalted hash is sufficient.

### 3. Completion is written after the admin exists

Writing the `setup` item before the admin would make `isComplete()` true and lock out the retry. The pending item serves as the "marker first" step: it is written before any admin or account exists, and it is what excludes other requests.

### 4. Recoverability

A failed attempt is retried from the same browser without operator action. If the cookie is lost, expires or was set by someone else, the operator deletes the pending item.

## Consequences

- Concurrent setups can no longer create two admins.
- First come, first served is unchanged: whoever submits first on a fresh deployment holds the claim. The owner notices because their own submit gets a 403, and the remedy is deleting the pending item (plus any admin or account the claimant created). The mitigation is to run setup right after deploy.
- An abandoned claim stays until it is deleted by hand. It has no TTL, because the table's TTL attribute is not guaranteed to exist for this item.
- A browser holding the claim can submit a different email on retry, which can create a second admin. Only the claimant can do this.
- The logic is duplicated from `@beesolve/dmarc-dashboard` (ADR-006) and `@beesolve/email-service-dashboard`, as the `Setup` class was before.

## Alternatives Considered

### Env-provided admin email or deploy-time secret

Removes the public route and the first-come race entirely. It needs a construct prop and a CDK change in each dashboard and the samples, so it was left out. It remains the stronger option if the residual risk is not acceptable.

### Write the completion item first

Closes the race but cannot be retried after a failed admin creation, and leaves an installation with no admin that reports setup as complete.

### Store the token in plain text

Simpler, but a table read would reveal a usable cookie value while setup is pending.
