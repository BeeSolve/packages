# How to: Understand Delivery Semantics on the Server

Delivery is best effort. Sessions are clean (`cleanSession: true`), there is no offline queue, and a message sent while a browser is disconnected is lost. The pattern is "notify, then refetch or apply". The client reports `connected` after every reconnect so apps can refetch state. See the [client guide](https://github.com/BeeSolve/packages/tree/main/packages/realtime-client/docs/how-to/delivery-semantics.md).

## Server side facts

- `publish()` sends with QoS 1 and resolves after the IoT broker accepted the message. It does not confirm delivery to a browser.
- A payload above `maxChunkBytes` is published as several chunk messages, in order, one topic at a time. Each chunk is sent twice at most. If a chunk still fails, the remaining chunks of that topic are not sent, the call throws an `AggregateError`, and subscribers drop the partial message after `chunkTimeoutMs`. All topics of one call share the same chunk id.
- A client subscribed with QoS 0 can lose a single chunk. The client then drops the whole message after `chunkTimeoutMs` (default 30s) and reports it through `onInvalid`. Use `qos: 1` on the client, or refetch on `connected`, when large messages must not be lost.
- With several targets the other topics are still sent when one fails. The call then throws an `AggregateError` that names the failed topics.
- **Revocation latency equals `refreshAfter`.** IoT refreshes lazily, on the first message after the interval, using the original handshake headers. With the default of 1 hour a signed-out user can receive messages for up to 1 hour. Lower `refreshAfter` (down to 5 minutes) when that matters. The cost is one authorizer run per active connection per interval.
- **Session rotation causes a reconnect about once an hour with auth-service.** It rotates the session id every `refreshInterval` and lets the old id expire after about 30 seconds. An IoT refresh after a rotation presents a dead id, IoT closes the connection, and the client reconnects with the new cookie.
- The authorizer for auth-service is read-only (`SessionAuthorizer.verify`), because refreshes cannot deliver `Set-Cookie`.

## See Also

- [Getting Started](./getting-started.md)
- [Limits](./limits.md)
