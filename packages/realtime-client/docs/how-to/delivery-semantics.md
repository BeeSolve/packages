# How to: Handle Best-Effort Delivery

Delivery is best effort. The client uses `cleanSession: true` and there is no offline queue. Treat a message as a notification and fetch authoritative state from your API.

## Rules

- A message sent while a client is disconnected is lost.
- The client reports `connected` after the first connection and after every reconnect. Refetch on it.
- Subscriptions use QoS 0 by default. Set `qos: 1` in `createRealtimeClient` for broker acknowledgements. It can raise outbound messaging cost.
- Large payloads arrive as several chunks. When a chunk is missing (QoS 0 can lose one), the whole message is dropped after `chunkTimeoutMs` (default 30s) and reported through `onInvalid`. Incomplete messages are also discarded on disconnect and reconnect.
- The backend publishes with QoS 1, so `publish()` resolves after the broker accepted the message. It does not mean a browser received it.

## Pattern: notify, then refetch or apply

```ts
realtime.onStatus((status) => {
  if (status === "connected") void refetchOrders();
});

realtime.subscribe(orderPaid, ({ orderId }) => {
  void refetchOrder(orderId);
});
```

## Reconnects you should expect

- **Revocation latency.** IoT re-runs the authorizer lazily, on the first message after `refreshAfter` (default 1h) using the original handshake headers. A user who signed out can keep receiving messages until then. Lower `refreshAfter` on `Realtime` (minimum 5m) when that matters. Each refresh costs one authorizer run per active connection.
- **Session rotation.** With `@beesolve/auth-service` the session id rotates about every hour and the old id expires after about 30s. The next IoT refresh then presents a dead session id, IoT closes the socket and the client reconnects with the new cookie and resubscribes. Expect one reconnect per hour and refetch on `connected`.
- **Maximum connection duration.** IoT closes the connection at the earlier of the session expiry and `maxConnectionDuration` (default 24h).
- **Backoff.** `retry` bounds the delay (default 1s to 30s, full jitter). The attempt counter resets after a connection stayed up for 60s.

## See Also

- [Getting Started](./getting-started.md)
- [Limits](./limits.md)
