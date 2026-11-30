---
"@beesolve/auth-service": minor
---

Add `createRealtimeAuthorizer(scope, id)` to `AuthGateway` and `AuthService`. It creates a read-only IoT Core custom authorizer Lambda (prebuilt `realtimeAuthorizer.zip`) that verifies the `__Host-SID` cookie via `SessionAuthorizer.verify`, for use with `@beesolve/realtime-server`.
