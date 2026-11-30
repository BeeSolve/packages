# ADR-015: Realtime Authorizer

## Status

Accepted

## Context

`@beesolve/realtime-server` delivers browser updates over IoT Core MQTT/WebSocket behind the app's CloudFront distribution. The browser sends the HttpOnly `__Host-SID` cookie on the WebSocket handshake, and an IoT custom authorizer Lambda must turn it into "who is this user and until when". `realtime-server` owns the IoT-specific parts (policy building, id validation, timing clamps) and only asks an `authorize` function for the identity. auth-service is the first implementation of that function.

## Decision

auth-service ships a prebuilt `dist/realtimeAuthorizer.zip` whose handler is `createRealtimeAuthorizerHandler(authorize)`. `authorize` calls `SessionAuthorizer.verify({ cookieHeader })` and allows with the session's `userId` and `expiresAt`, or denies with a reason. `AuthGateway` and `AuthService` both expose `createRealtimeAuthorizer(scope, id)`, which creates the Lambda with read-only access to the sessions table and returns `{ handler, cookies: ["__Host-SID"] }`.

## Rationale

### 1. Verification is read-only

A WebSocket handshake and an IoT authorizer refresh cannot deliver `Set-Cookie`. If the authorizer rotated the session like `authorize()` does, the browser would keep a cookie for a sid that was already replaced. `verify()` never writes, never rotates and produces no cookie params. The Lambda gets `grantReadData` only, so a bug cannot modify sessions.

### 2. No dependency from realtime-server on auth-service

The arrow points from auth-service to realtime-server. auth-service has `@beesolve/realtime-server` as a devDependency, and the authorizer runtime is bundled into the zip. The CDK helper returns a local structural interface (`handler`, `cookies`), so `realtime-server` needs no auth-service types and consumers who do not use realtime install nothing extra. Other identity providers can implement the same `authorize` contract.

### 3. Impersonation follows the existing mapping

`verify()` uses `toValidSession`, so an impersonated session maps to the impersonated user, the same as `authorize()`. Realtime messages for the target user reach the impersonating admin, consistent with what the admin sees in the UI.

## Consequences

- **Rotation reconnect.** auth-service rotates the sid every `sessionRefreshInterval` (1h by default) and lets the old sid expire after about 30s. IoT refreshes the authorizer with the original handshake headers, so a refresh after a rotation presents a dead sid and is denied. IoT closes the connection and the client reconnects with the new cookie. This happens about once an hour per active connection and is accepted for v1.
- **Revocation latency equals `refreshAfter`.** IoT refreshes lazily, on the first message after `refreshAfterInSeconds`. A signed-out user can keep receiving messages until the next refresh. Lower `refreshAfter` on `Realtime` (down to 5 minutes) when that matters. The cost is one authorizer run and one DynamoDB `GetItem` per active connection per interval.
- **Connection lifetime.** `expiresAt` caps the connection through `disconnectAfterInSeconds`, so a connection never outlives its session.
- **Hard-coded cookie name.** The helper forwards only `__Host-SID`.

## Alternatives Considered

### Reuse `authorize()` with rotation

Rejected. The rotated cookie cannot reach the browser, and the old sid expires after about 30s, which would break the session.

### Put the auth-service authorizer in realtime-server

Rejected. It would make `realtime-server` depend on auth-service and force every consumer to install it.

### Separate Lambda per construct

Rejected. A shared helper keeps `AuthGateway` and `AuthService` identical and avoids drift.
