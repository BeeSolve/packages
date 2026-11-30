# ADR-001: Why This Package Exists

## Status

Accepted

## Context

Server-to-browser realtime updates ("your order was paid", "a new report arrived") are built on AWS IoT Core over MQTT/WebSocket. The browser subscribes to topics and the backend publishes to them. Both sides must agree on the same things:

- the topic layout `<scope>/<group>/<channel>` and the rules for what a safe scope, group and channel name is
- the channel definition, which pairs a channel name with a Standard Schema
- how payloads are validated and which error is raised when validation fails

If the two sides define these separately, a change on one side silently breaks the other. A topic that the publisher builds but the client's subscription filter does not match is lost without any error.

## Decision

Ship `@beesolve/realtime-core` as a small, browser-safe package that owns the wire protocol:

- `defineChannel`, `Channel` and `broadcastGroup`
- `toTopic`, `toSubscriptionFilter`, `parseTopic` and `isTopicSafeId`
- `parsePayload` and `RealtimePayloadError`

Its only dependency is `@standard-schema/spec` (types only). `@beesolve/realtime-client` and `@beesolve/realtime-server` depend on it, and apps import `defineChannel` from it directly. Neither of the other two packages re-exports it.

Boundaries:

- It contains no transport, no AWS SDK, no CDK and no authorization.
- It does not offer offline delivery, presence or client-to-client publishing. Those are outside the protocol.

## Rationale

### 1. One definition of the protocol

Topic building and parsing, name rules and payload validation exist exactly once. The client and the server cannot drift apart.

### 2. Neither side pulls in the other

A browser install of the client must not bring in `aws-sdk` or `aws-cdk-lib`, and the server must not install an MQTT library. A shared package is the only place both can depend on without depending on each other.

### 3. A standalone package instead of inline code

Apps define their channels once in a shared module and import it from browser and server code. That module needs an import path that works in both environments, which a package provides.

## Consequences

- A third package has to be versioned and published. Changesets keep the three realtime packages in step.
- A change to the topic layout is a wire-protocol change. All three packages must be bumped together.

## Alternatives Considered

### Duplicate the protocol in client and server with a byte-for-byte sync test

Avoids a third package, but the code is still copied, and the sync test only detects drift after the fact. Every protocol change would be made twice.

### Put the protocol in `realtime-client` and let the server depend on the client

The server would install the client and its MQTT dependency. The dependency direction also suggests that the server is a consumer of the client, which it is not.
