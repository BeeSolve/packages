# ADR-001: Why This Package Exists

## Status

Accepted

## Context

Apps on this repo (SvelteKit via kit-on-lambda, SPAs, auth-service sessions) need to push updates to browsers. AWS IoT Core handles the connections and fan-out, but using it for browser realtime requires several pieces that must agree with each other:

- an IoT custom authorizer Lambda that turns a handshake into an IoT policy
- the IoT endpoint, reachable from the app's own CloudFront distribution at `/mqtt`, so the browser sends the HttpOnly session cookie on the WebSocket handshake
- a CloudFront Function and an origin request policy that make that path work
- a publisher that validates payloads and publishes to the right topics

The IoT policy depends on the topic layout. The publisher depends on the same layout. Wiring these separately in every app is error-prone, and a mistake in the policy leaks messages between users.

## Decision

Ship `@beesolve/realtime-server`, which owns everything IoT-specific on the server side:

- `"./cdk"` exports the `Realtime` construct and the opt-in `RealtimeLogging` construct.
- `"./authorizer"` exports `createRealtimeAuthorizerHandler` and the authorizer contract types. The handler builds the IoT policy, clamps the refresh and disconnect times and validates ids.
- `"./publish"` exports `createRealtimePublisher`, which validates the payload against the channel schema and publishes with the IoT data-plane SDK.

Authorization is pluggable through a function contract. `realtime-server` never depends on `@beesolve/auth-service`. The first implementation lives in auth-service.

Boundaries:

- No offline delivery. Delivery is best effort with `cleanSession: true`.
- No presence.
- No client-to-client publishing. Browsers can only subscribe. Only backend code with `iot:Publish` publishes.
- It does not decide who a user is. The authorizer function answers who the caller is, which groups they belong to and until when.

## Rationale

### 1. Policy and publisher share one topic layout

Both use `@beesolve/realtime-core`, so the `iot:Receive` isolation in the policy always matches the topics the publisher writes to.

### 2. IoT details stay out of apps

Policy chunking into several documents, id validation, duration clamping, endpoint lookup and the CloudFront wiring are written and tested once.

### 3. Standalone instead of inline code

The construct, the authorizer runtime and the publisher form one unit that is versioned together. It must not live in `@beesolve/cdk-constructs`, because it carries IoT-specific runtime code and its own peer dependencies. It must not live in the client, because browsers must not install the AWS SDK or CDK.

## Consequences

- Peer dependencies are `@aws-sdk/client-iot-data-plane`, `aws-cdk-lib` and `constructs`.
- One `Realtime` is meant per app and stage, because an account has at most 32 active custom authorizers.
- A change to the topic layout requires bumping `realtime-core`, `realtime-client` and `realtime-server` together.

## Alternatives Considered

### Implement the authorizer inside auth-service

The IoT policy logic would be tied to one authentication system, and apps with their own authentication could not reuse it.

### Let each app wire IoT Core directly

Every app would repeat the CloudFront and policy wiring, and a mistake in the policy would break isolation between users.
