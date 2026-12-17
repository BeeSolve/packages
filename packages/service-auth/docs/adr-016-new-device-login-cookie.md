# ADR-016: New Device Login Detection With a Device Cookie

## Status

Accepted

## Context

Security-conscious apps email users when their account is used from a browser they have not used before. `service-auth` knows when a login happens, so it can detect this and emit an event for a downstream service to send the email. The raw request details (IP, user agent, location) are useful in that email but should not be stored.

## Decision

1. Recognize a device by a `__Host-DID` cookie: 32 random bytes, base64url, `HttpOnly; Secure; SameSite=Lax; Path=/`, `Max-Age` 365 days, re-issued on every login.
2. Store devices in a new DynamoDB table `Devices`: `pk = accountId`, `sk = SHA-256(cookie)`, attributes `count`, `firstSeenAt`, `lastSeenAt`, `expiresAt` (TTL). Querying `pk` lists all devices of an account.
3. On each login run one `UpdateItem` (`ADD count 1`, `SET lastSeenAt`, `expiresAt`, `firstSeenAt = if_not_exists(...)`) with `ReturnValues: ALL_OLD`. No old item, or an old item whose `expiresAt` has passed (TTL deletes lag up to 48 hours), means the device is new.
4. A `Query` with `Limit 1` on `pk` before the update tells whether the account had any device. It becomes `isFirstDevice` on the event.
5. A new device emits `NewDeviceLogin` with `accountId`, `emailAddress`, `occurredAt`, `method` (`emailCode` or `passkey`), `isFirstDevice`, `deviceHash` and the raw signals from request headers. Consumers filter on `isFirstDevice`.
6. Tracking is non-blocking. Errors are caught and logged without request data, and the login proceeds. The write happens before the emit, so a failure between them loses one alert.

## Rationale

### 1. A cookie is simpler and more accurate than a fingerprint

A hash of IP, geo and user agent changes whenever the user moves networks or the browser updates, producing false alerts, and needs a secret to resist guessing. A random cookie needs no secret, no user agent parsing and no dependency on CloudFront headers for the key. CloudFront forwards cookies with `ALL_VIEWER_EXCEPT_HOST_HEADER`, so no distribution change is needed.

### 2. Hashing the token in storage

The table holds only `SHA-256(token)`. A table leak does not yield cookies that could be replayed to look like a known device.

### 3. Keyed by account id

A cookie from another account's browser, or a forged one, has no row under this `accountId`, so the device is new for this account.

### 4. Atomic write with ALL_OLD

One conditional-free `UpdateItem` increments `count` atomically and tells new from known in the same round trip. `ConsistentRead` on the `Query` keeps `isFirstDevice` correct for two quick logins.

## Consequences

- Deploying adds a `Devices` table and a `deviceRetention` prop (default 365 days). Every user is "new" on each browser the first time after deploy.
- Clearing cookies, private windows and new browsers count as new devices. Cookie theft (copying `__Host-DID`) is not detected.
- Each login costs one `Query` and one `UpdateItem` on the Devices table, plus one `Query` on the Accounts table for passkey logins on a new device (to find the email).
- `isFirstDevice` can be `false` when the only existing rows are expired but not yet deleted by TTL.
- `ip` and `asn` depend on CloudFront forwarding `CloudFront-Viewer-Address` and `CloudFront-Viewer-ASN`. The AWS docs list them as viewer headers, but it was not confirmed that `ALL_VIEWER_EXCEPT_HOST_HEADER` forwards them, so they are nullable. Country, region and city are already read from CloudFront headers for sessions.
- Failures are logged, not alarmed on, because they are swallowed by design.
- Retention of the raw data is the consumer's responsibility.

## Alternatives Considered

### Fingerprint hash of IP, geo and user agent

Rejected: unstable across networks and browser updates, and needs an HMAC secret and user agent parsing.

### Failing the login when tracking fails

Rejected: an auxiliary security signal must not lock users out.

### Storing raw signals in the table

Rejected: the requirement is to keep only an identifier.
