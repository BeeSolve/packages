# How to: Stay Within the Limits

| Limit                          | Value                                    | Notes                                                                                                                                                        |
| ------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Channels per browser tab       | 50                                       | AWS IoT allows 50 subscriptions per connection. The client uses one per channel.                                                                             |
| MQTT message size              | 128 KB (fixed AWS quota)                 | `publish()` splits bodies above `maxChunkBytes` (default 100 KiB) into chunks. A full chunk is metered in 5 KB increments, so it bills as about 20 messages. |
| Payload size                   | 16 MiB (`maxPayloadBytes`)               | `publish()` throws above it. At most 32 MiB, the largest body the client reassembles.                                                                        |
| Topic length                   | under 256 bytes                          | `<scope>/<group>/<channel>`.                                                                                                                                 |
| Topic levels                   | 8                                        | Scope and group take 2, a channel takes 1 to 6.                                                                                                              |
| Ids (scope, user, group)       | `[A-Za-z0-9_-]{1,128}`                   | Validated by the authorizer handler and publisher.                                                                                                           |
| Groups per connection          | policy size bound                        | Policies are chunked into up to 10 documents of 2048 characters. About 150 short groups fit and 300 do not. The authorizer denies when they do not fit.      |
| Refresh and disconnect times   | 5 minutes to 24 hours                    | `refreshAfter` and `maxConnectionDuration` are clamped.                                                                                                      |
| Custom authorizers per account | 32 active                                | Use one `Realtime` per app and stage.                                                                                                                        |
| IoT logging                    | one configuration per account and region | See the logging guide.                                                                                                                                       |

## Large payloads

A JSON body above `maxChunkBytes` is split into chunk messages that carry an id, a sequence number, the chunk count and the byte length of the whole body. The client reassembles them and validates the result with the channel schema. Small payloads keep the plain wire format. A body that is a top-level object with a `$rt` key is always sent as a chunk so it cannot be mistaken for one.

Chunks are sent in order per topic with QoS 1, so a payload of N chunks costs N publish calls per target and about 20 N metered messages per direction. Prefer the notify-then-refetch pattern for payloads beyond a few hundred KB. See [Delivery Semantics](./delivery-semantics.md) for loss behavior.

## See Also

- [Getting Started](./getting-started.md)
- [Logging](./logging.md)
