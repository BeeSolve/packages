# ADR-001: Why This Package Exists

## Status

Accepted

## Context

Web apps need to receive server-pushed updates in the browser. AWS IoT Core delivers them over MQTT/WebSocket. Using that directly from application code means handling connection setup, lazy connecting, subscribing per channel, resubscribing after a reconnect, retry with backoff and payload validation in every app.

MQTT libraries are also a moving target. `paho-mqtt` works today, but it is not necessarily the library the project will use in the long run, and it should not leak into application code.

## Decision

Ship `@beesolve/realtime-client`, a small browser client with a stable interface: connect, disconnect, subscribe, resubscribe and retry. The MQTT library is hidden behind a transport abstraction:

- `"."` exports `createRealtimeClient`.
- `"./transport"` exports the `RealtimeTransport` interface and the `RealtimeTransportFactory` type.
- `"./paho"` exports `pahoTransport`, the default transport. `paho-mqtt` is loaded with a dynamic `import()` on the first connect.

The client validates every received message against the channel's Standard Schema from `@beesolve/realtime-core`.

Boundaries:

- No offline delivery. Messages sent while the client is disconnected are lost, and the client reports `connected` after every reconnect so apps can refetch state.
- No presence.
- No client-to-client publishing. The client only subscribes.
- No knowledge of AWS, CDK or authorization. It connects to a URL and relies on the cookie that the browser sends with the handshake.

## Rationale

### 1. Realtime behavior belongs in one place

Debounced subscription syncing, retry with jitter, and sharing one MQTT subscription between several handlers are easy to get subtly wrong. A package gives apps one tested implementation.

### 2. A transport abstraction keeps the library replaceable

Swapping `paho-mqtt` for another library means writing one adapter. The client and the apps stay unchanged.

### 3. Standalone instead of inline code

The client is useful to every app that uses `@beesolve/realtime-server`, and it has a different install footprint (browser, with an MQTT library). It must not share a package with the server, which depends on the AWS SDK and CDK.

## Consequences

- The transport interface is a public contract that has to stay small.
- Best-effort delivery means apps must follow the "notify, then refetch" pattern.

## Alternatives Considered

### Use paho-mqtt directly in apps

Every app would repeat the reconnect, resubscribe and validation logic, and `paho-mqtt` would be hard to replace.

### Bundle paho-mqtt statically

Apps that never connect would still download the library. The dynamic import keeps it out of the initial bundle.
