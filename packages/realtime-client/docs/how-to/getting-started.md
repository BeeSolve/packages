# How to: Subscribe to Realtime Updates in the Browser

## Prerequisites

- A deployed `Realtime` construct from `@beesolve/realtime-server` with its WebSocket behavior on your CloudFront distribution (see its getting-started guide)
- The channel definitions shared with the server

## Steps

### 1. Install

```sh
bun add @beesolve/realtime-client @beesolve/realtime-core
```

### 2. Create one client per page

```ts
import { createRealtimeClient } from "@beesolve/realtime-client";

export const realtime = createRealtimeClient({
  scope: "myapp-dev",
  canConnect: () => document.cookie.includes("aSID=1"),
});
```

`scope` must equal the scope passed to `Realtime` on the server. `canConnect` is optional. With auth-service the readable `aSID=1` cookie signals a signed-in user, so signed-out visitors do not open sockets that the authorizer would reject. While it returns `false` the status is `blocked` and the client retries after the maximum backoff delay.

### 3. Subscribe

```ts
import { orderPaid } from "./channels";

const unsubscribe = realtime.subscribe(
  orderPaid,
  (payload) => {
    console.log("paid", payload.orderId);
  },
  { onInvalid: (error) => console.warn(error.issues) },
);
```

Call `unsubscribe()` when the component goes away. When the last handler is removed the client disconnects after `inactivityTimeoutMs` (30s).

### 4. React to status

```ts
const stop = realtime.onStatus((status) => {
  if (status === "connected") void refetchOrders();
});
```

### 5. Replace the transport (optional)

Pass `transport` a `RealtimeTransportFactory` from `@beesolve/realtime-client/transport` to use another MQTT library. The default `pahoTransport()` loads `paho-mqtt` on first use.

## Common Pitfalls

- A failed handshake looks like a network drop (paho error code 8), so the client cannot tell a revoked session from a lost connection. It retries with exponential backoff and jitter.
- `keepAliveSeconds` below 30 throws.
- Handlers that throw are logged with `console.error` and do not affect other handlers.
- The default URL needs `location.host`. Pass `url` outside the browser.

## See Also

- [Delivery Semantics](./delivery-semantics.md)
- [Limits](./limits.md)
