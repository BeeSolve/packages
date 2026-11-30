# How to: Stay Within the Limits

| Limit                        | Value                                       | Where it applies                                                                                              |
| ---------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Subscriptions per connection | 50 (AWS IoT quota)                          | One MQTT subscription per distinct channel, so at most 50 channels per tab. The client does not enforce this. |
| Payload size                 | 128 KB                                      | Enforced by `publish()`. Messages are metered in 5 KB increments.                                             |
| Topic length                 | under 256 bytes                             | Enforced by `toTopic` and `toSubscriptionFilter`.                                                             |
| Topic levels                 | 8 (scope, group and up to 6 channel levels) | IoT allows 8 levels. `defineChannel` allows 1-6 channel levels.                                               |
| Keepalive                    | at least 30s                                | Enforced by the client. Pings of 30s or more are not billed.                                                  |
| Connection lifetime          | 5m to 24h                                   | Set by `Realtime` (`maxConnectionDuration`).                                                                  |

See the server [limits guide](https://github.com/BeeSolve/packages/blob/main/packages/realtime-server/docs/how-to/limits.md) for policy and account limits.
