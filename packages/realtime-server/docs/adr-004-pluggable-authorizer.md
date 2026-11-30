# ADR-004: Pluggable Authorizer

## Status

Accepted

## Context

The IoT authorizer must answer who is connecting. That depends on the app's authentication system. The first system is `@beesolve/auth-service`, but `realtime-server` must be usable with others, and it must not pull auth-service into apps that do not use it.

## Decision

Authorization is a function contract in `@beesolve/realtime-server/authorizer`:

- `RealtimeAuthorize` receives `{ headers, query, clientId }` and returns `{ type: "allow", userId, groups?, expiresAt? }` or `{ type: "deny", reason }`.
- `createRealtimeAuthorizerHandler(authorize)` builds the Lambda handler. It validates ids, builds and chunks the policy, clamps durations and logs denials.

The CDK side takes a structural type, `RealtimeAuthorizerFunction`: `{ handler: IFunction, cookies: ReadonlyArray<string> }`. `handler` must be a CDK `Function`, because `Realtime` sets its environment (`BEESOLVE_REALTIME_SCOPE` and the two duration variables). `cookies` lists the cookie names to forward through CloudFront.

The dependency points from auth-service to realtime-server. auth-service has a devDependency on `@beesolve/realtime-server`, bundles the runtime into a prebuilt Lambda zip, and exposes `createRealtimeAuthorizer(scope, id)` that returns the structural shape.

## Rationale

### 1. IoT details are written once

Policy shape, size limits, id validation and clamping live in `realtime-server`. An authorizer implementation only answers who, which groups and until when, and cannot build an unsafe policy.

### 2. Structural CDK type

auth-service returns an object literal that satisfies the type, so it needs no import from `realtime-server`. Consumers who do not use realtime install nothing extra.

### 3. Read-only verification

IoT handshakes and refreshes cannot carry Set-Cookie. An authorizer must verify without rotating the session, so the implementation provides a read-only `verify`.

## Consequences

- Authorizer implementations are plain async functions and can be tested without IoT.
- A handler that is not a CDK `Function` instance (for example an imported `IFunction`) is rejected with an error, because its environment cannot be set.
- One `Realtime` per app and stage, since an account has at most 32 active custom authorizers.

## Alternatives Considered

### Implement the authorizer inside realtime-server for auth-service

It would make `realtime-server` depend on auth-service and force every consumer to install it.

### Pass the policy builder to the app

Apps would build IoT policies themselves, which risks isolation mistakes.

### A class-based plugin interface

A function is enough, composes simply and needs no registration.
