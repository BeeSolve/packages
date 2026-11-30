# How to: Stay Within the Limits

| Limit                          | Value                                    | Notes                                                                                                                                                   |
| ------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Channels per browser tab       | 50                                       | AWS IoT allows 50 subscriptions per connection. The client uses one per channel.                                                                        |
| Payload size                   | 128 KB                                   | `publish()` throws above it. Messages are metered in 5 KB increments.                                                                                   |
| Topic length                   | under 256 bytes                          | `<scope>/<group>/<channel>`.                                                                                                                            |
| Topic levels                   | 8                                        | Scope and group take 2, a channel takes 1 to 6.                                                                                                         |
| Ids (scope, user, group)       | `[A-Za-z0-9_-]{1,128}`                   | Validated by the authorizer handler and publisher.                                                                                                      |
| Groups per connection          | policy size bound                        | Policies are chunked into up to 10 documents of 2048 characters. About 150 short groups fit and 300 do not. The authorizer denies when they do not fit. |
| Refresh and disconnect times   | 5 minutes to 24 hours                    | `refreshAfter` and `maxConnectionDuration` are clamped.                                                                                                 |
| Custom authorizers per account | 32 active                                | Use one `Realtime` per app and stage.                                                                                                                   |
| IoT logging                    | one configuration per account and region | See the logging guide.                                                                                                                                  |

## See Also

- [Getting Started](./getting-started.md)
- [Logging](./logging.md)
