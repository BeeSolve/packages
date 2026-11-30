# ADR-002: Transport Abstraction and Lazy paho-mqtt

## Status

Accepted

## Context

The client needs an MQTT-over-WebSocket library in the browser. `paho-mqtt` is the library verified in the spikes against AWS IoT Core behind CloudFront, including cookie authentication on the handshake. It is about 8 KB gzipped, and most pages that include the client never open a connection until a component subscribes.

The library is also an implementation detail. Its callback API, its error codes (it reports `errorCode 8` for both a network drop and a revoked session) and its maintenance status should not shape the public API or the client logic.

## Decision

The client talks to a small `RealtimeTransport` interface (`connect`, `subscribe`, `unsubscribe`, `disconnect`, `onMessage`, `onConnectionLost`), exported from `@beesolve/realtime-client/transport` together with the `RealtimeTransportFactory` type.

`pahoTransport()` from `@beesolve/realtime-client/paho` is the default factory. It loads `paho-mqtt` with `await import("paho-mqtt")` the first time the client needs a transport, so the library is a separate chunk in bundlers that split dynamic imports and is never fetched by pages that do not subscribe.

The client creates a fresh transport for every connection attempt. A transport reports only unexpected drops through `onConnectionLost`. A deliberate `disconnect()` is silent.

## Rationale

### 1. The interface is what the client needs, nothing more

Retry, resubscribe, subscription sharing, validation and status reporting live in the client and are tested against an in-memory fake transport with controllable failures. Tests run without a broker, a browser or paho.

### 2. Replacing the library costs one adapter

A different MQTT library, or a test double, implements six methods. Application code and the client logic stay unchanged.

### 3. A hand-rolled MQTT client is not worth owning

An MQTT 3.1.1 client needs packet encoding, keepalive handling, QoS state machines and WebSocket framing. That is a lot of protocol code to maintain for a use case that subscribes to a few topics. paho handles it, and the interface keeps the option open.

### 4. Lazy loading keeps the initial bundle small

The client core (routing, backoff, registry) is a few KB. paho is roughly twice that. Loading it on the first connect keeps both out of the critical path for pages that subscribe late or never.

## Consequences

- The first connect pays for a dynamic import. Apps that need the fastest possible first connect can call `pahoTransport()` early or pass their own factory.
- The transport interface is a public contract and has to stay small. Adding a method is a breaking change for custom transports.
- The paho adapter hides paho's callback style, but not its limits: it cannot tell a revoked session from a network drop.
- The `transport` prop can only be changed by creating a new client.

## Alternatives Considered

### Use paho-mqtt directly in the client

The client logic would depend on paho types and callbacks, tests would need to mock paho, and replacing it would touch the whole client.

### Hand-rolled MQTT over WebSocket

Smaller bundle, but the packet handling and QoS state would need to be written, tested against IoT Core and maintained.

### mqtt.js

A larger bundle (it targets Node first) and no advantage for a subscribe-only browser client. It remains a candidate adapter behind the same interface.

### Static import of paho-mqtt

Every page that includes the client downloads the library, including pages that never connect.
