# ADR-016: New Device Login Detection With a Device Cookie

## Status

Accepted

## Context

Security-conscious apps email users when their account is used from a browser they have not used before. `service-auth` knows when a login happens, so it can detect this and emit an event for a downstream service to send the email. The raw request details (IP, user agent, location) are useful in that email but should not be stored.

## Decision

1. Recognize a device by a `__Host-DID` cookie: 32 random bytes, base64url, `HttpOnly; Secure; SameSite=Lax; Path=/`, `Max-Age` 365 days, re-issued on every login.
2. Store devices in a new DynamoDB table `Devices`: `pk = accountId`, `sk = SHA-256(cookie)`, attributes `count`, `firstSeenAt`, `lastSeenAt`, `expiresAt` (TTL). Querying `pk` returns all devices of an account plus one marker row per account (decision 4). Listings query every row of the `pk` without a sort key condition and separate the marker in memory: it supplies `firstSeenAt`, every other sort key is a device hash.
3. On each login run one `UpdateItem` (`ADD count 1`, `SET lastSeenAt`, `expiresAt`, `firstSeenAt = if_not_exists(...)`) with `ReturnValues: ALL_OLD`. No old item, or an old item whose `expiresAt` has passed (TTL deletes lag up to 48 hours), means the device is new.
4. Only when the device is new, one more `UpdateItem` writes a permanent marker row in the same table: `pk = accountId`, `sk = "#account"` (reserved, device hashes use only `A-Za-z0-9-_` so they cannot collide), `SET firstDeviceAt = if_not_exists(firstDeviceAt, :now)`, `ReturnValues: ALL_OLD`, and no `expiresAt`. No old item means `isFirstDevice` is `true`. If the marker write fails, the event is still emitted with `isFirstDevice: false`, so the alert is sent instead of suppressed. Delete the marker row together with the account's other data when an account is deleted.
5. A new device emits `NewDeviceLogin` with `accountId`, `emailAddress`, `occurredAt`, `method` (`emailCode` or `passkey`), `isFirstDevice`, `deviceHash` and the raw signals from request headers. Consumers filter on `isFirstDevice`.
6. The SDK exposes the data to consumers. The `deviceList` command (run by the SDK handler Lambda, which has `dynamodb:Query` on the Devices table only) runs one paginated `Query` on `pk = accountId` and returns `{ firstSeenAt, deviceIds }`. `firstSeenAt` is the marker's `firstDeviceAt` as an ISO date, or `null` when the marker is missing. `parseDeviceHash(cookieHeader)` in `@beesolve/auth-service/sdk` returns SHA-256 of the `__Host-DID` token, equal to the event `deviceHash` and to an entry of `deviceIds`, or `null` when the cookie is absent or not 43 base64url characters. Per-device `count` and `lastSeenAt` are not returned.
7. Tracking is non-blocking. Errors are caught and logged without request data, and the login proceeds. The write happens before the emit, so a failure between them loses one alert.

## Rationale

### 1. A cookie is simpler and more accurate than a fingerprint

A hash of IP, geo and user agent changes whenever the user moves networks or the browser updates, producing false alerts, and needs a secret to resist guessing. A random cookie needs no secret, no user agent parsing and no dependency on CloudFront headers for the key. CloudFront forwards cookies with `ALL_VIEWER_EXCEPT_HOST_HEADER`, so no distribution change is needed.

### 2. Hashing the token in storage

The table holds only `SHA-256(token)`. A table leak does not yield cookies that could be replayed to look like a known device.

### 3. Keyed by account id

A cookie from another account's browser, or a forged one, has no row under this `accountId`, so the device is new for this account.

### 4. Atomic write with ALL_OLD

One conditional-free `UpdateItem` increments `count` atomically and tells new from known in the same round trip. `ALL_OLD` on the marker `UpdateItem` is atomic too, so of two racing first logins exactly one gets `isFirstDevice: true`. The marker never expires, so `isFirstDevice` stays correct after all device rows have expired.

## Consequences

- Deploying adds a `Devices` table and a `deviceRetention` prop (default 365 days). Every user is "new" on each browser the first time after deploy.
- Clearing cookies, private windows and new browsers count as new devices. Cookie theft (copying `__Host-DID`) is not detected.
- A login from a known device costs one `UpdateItem` on the Devices table. A new device costs a second `UpdateItem` for the marker, plus one `Query` on the Accounts table for passkey logins on a new device (to find the email).
- Accounts that exist before deploy have no marker, so their next new-device login reports `isFirstDevice: true` once.
- If the marker write fails, `isFirstDevice` is `false` for that login even for a first device, and the next new-device login would then report `true`.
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
