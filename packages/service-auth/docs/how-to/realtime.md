# Realtime updates with `@beesolve/realtime-server`

auth-service ships a read-only IoT Core custom authorizer that turns the `__Host-SID` session cookie into realtime access. Use it as the `authorizer` of the `Realtime` construct from `@beesolve/realtime-server/cdk`.

## CDK

```ts
import { AuthService } from "@beesolve/auth-service/cdk";
import { Realtime } from "@beesolve/realtime-server/cdk";

const auth = new AuthService(this, "Auth", {/* ... */});

const realtime = new Realtime(this, "Realtime", {
  scope: "myapp-dev",
  authorizer: auth.createRealtimeAuthorizer(this, "RealtimeAuthorizer"),
});
realtime.addToDistribution(distribution);
```

`AuthGateway` exposes the same `createRealtimeAuthorizer(scope, id)`.

The helper creates a Lambda from the prebuilt `realtimeAuthorizer.zip` (256 MB, 5s timeout), grants read-only access to the sessions table and returns `{ handler, cookies: ["__Host-SID"] }`.

## Custom authorizer with read-only session access

When the authorizer must add its own data, for example the groups a user may receive, write it with `createRealtimeAuthorizerHandler` and verify the session with `SessionAuthorizer.verify`. Give the Lambda `auth.grantSessionVerifyAccess(handler)` (also on `AuthGateway`). It grants read-only access to the sessions table and sets the session environment variables. `grantSessionAuthorizerAccess` and `grantSessionAccess` also grant writes, which the verify-only path does not need.

## Behavior

- The authorizer calls `SessionAuthorizer.verify`. It never rotates the session and never writes.
- A valid session is allowed with the session `userId`. The connection closes at the session `expiresAt` at the latest. An impersonated session maps to the impersonated user.
- A missing, unknown or expired session is denied.
- Revocation latency equals `refreshAfter` on `Realtime` (default 1h, minimum 5m).
- Session rotation (every `sessionRefreshInterval`, 1h by default) makes IoT's next refresh present a dead sid. IoT closes the connection and the client reconnects with the new cookie.

See ADR-015 in the repository for the reasoning.
