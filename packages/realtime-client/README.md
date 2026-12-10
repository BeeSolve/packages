# Realtime Client

A small browser client for server-to-browser realtime updates over MQTT/WebSocket (AWS IoT Core), with a transport abstraction so the MQTT library can be replaced.

> [!WARNING]
> **Pre-1.0 - unstable API.** This package is `0.x` and under active
> development. Breaking changes can land in any `0.x` release without a major
> version bump. Pin an exact version and review the changelog before upgrading.
> Once the API stabilizes and the package reaches `1.0.0`, it follows semantic
> versioning and this notice is removed.

## Installation

```bash
bun add @beesolve/realtime-client @beesolve/realtime-core
```

(or `npm install @beesolve/realtime-client @beesolve/realtime-core`)

The server side is `@beesolve/realtime-server`. The client connects to `wss://<your host>/mqtt`, a CloudFront behavior that forwards the session cookie to the IoT authorizer.

## Quick Start

```ts
import { createRealtimeClient } from "@beesolve/realtime-client";

import { orderPaid } from "./channels"; // defined with defineChannel from @beesolve/realtime-core

const realtime = createRealtimeClient({ scope: "myapp-dev" });

realtime.onStatus((status) => {
  if (status === "connected") void refetchOrders();
});

const unsubscribe = realtime.subscribe(orderPaid, (payload) => {
  console.log(payload.orderId);
});
```

The client connects lazily on the first `subscribe`, shares one MQTT subscription per channel, validates each payload against the channel schema and reconnects with backoff.

## API

### `createRealtimeClient(props)`

| Prop                  | Default                                       | Description                                                                   |
| --------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| `scope`               | required                                      | Topic scope shared with the server. Messages of other scopes are ignored.     |
| `url`                 | `wss://${location.host}/mqtt`                 | WebSocket URL.                                                                |
| `transport`           | `pahoTransport()`                             | A `RealtimeTransportFactory`. See the transport export below.                 |
| `canConnect`          | none                                          | Checked before every attempt. Returning `false` sets the status to `blocked`. |
| `retry`               | `{ initialDelayMs: 1000, maxDelayMs: 30000 }` | Exponential backoff bounds with full jitter.                                  |
| `chunkTimeoutMs`      | `30000`                                       | How long an incomplete chunked message waits for its missing chunks.          |
| `inactivityTimeoutMs` | `30000`                                       | Delay between the last unsubscribe and the disconnect.                        |
| `keepAliveSeconds`    | `60`                                          | MQTT keepalive. Values under 30 throw, because shorter pings are billed.      |
| `qos`                 | `0`                                           | Subscription QoS. `1` asks for broker acknowledgements and may cost more.     |

### `RealtimeClient`

| Method                                  | Description                                                                                                                                                                              |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subscribe(channel, handler, options?)` | Registers a handler and returns a function that removes it. `options.onInvalid` receives `RealtimePayloadError` for bad JSON, schema failures and broken or incomplete chunked messages. |
| `onStatus(listener)`                    | Listens to status changes and returns an unsubscribe function.                                                                                                                           |
| `reconnect()`                           | Drops the connection and connects again right away.                                                                                                                                      |
| `disconnect()`                          | Closes the connection. A later `subscribe` or `reconnect` connects again.                                                                                                                |

`RealtimeStatus` is `"idle" | "connecting" | "connected" | "reconnecting" | "blocked"`. The status becomes `connected` after every reconnect, so use it to refetch state.

### Subpath exports

| Import                                | Exports                                                    |
| ------------------------------------- | ---------------------------------------------------------- |
| `@beesolve/realtime-client`           | `createRealtimeClient` and the types above                 |
| `@beesolve/realtime-client/transport` | `RealtimeTransport`, `RealtimeTransportFactory` types      |
| `@beesolve/realtime-client/paho`      | `pahoTransport()`, loads `paho-mqtt` with a dynamic import |

## Cost

See the [Cost section of `@beesolve/realtime-server`](https://github.com/BeeSolve/packages/tree/main/packages/realtime-server#cost). The client defaults (keepalive 60s, QoS 0) are chosen to keep it low.

## Further Reading

- [DOCS.md](./DOCS.md) - Agent-oriented index
- [Architecture Decision Records](https://github.com/BeeSolve/packages/tree/main/packages/realtime-client/docs) (GitHub only)
