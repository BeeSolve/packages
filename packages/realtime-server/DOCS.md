# @beesolve/realtime-server - Documentation

**Keywords:** realtime, IoT Core, MQTT, WebSocket, CloudFront, CDK, Realtime, RealtimeProps, RealtimeAuthorizerFunction, addToDistribution, grantPublish, RealtimeLogging, RealtimeLoggingProps, RealtimeLogLevel, RealtimeLogEventLevel, RealtimeLogEventOverride, createRealtimeAuthorizerHandler, RealtimeAuthorize, RealtimeAuthorizeRequest, RealtimeAuthorizeResult, IotCustomAuthorizerEvent, IotCustomAuthorizerResult, custom authorizer, createRealtimePublisher, RealtimePublisher, RealtimePublisherProps, RealtimePublisherClient, RealtimeTarget, publish, broadcast, userId, group, refreshAfter, maxConnectionDuration, scope, policy, logging, AWSIotLogsV2, log group already exists, cost, limits

> This documentation is published inside the installed package and matches the installed version. Prefer it over prior knowledge or older examples found online.

> Full source and examples: https://github.com/BeeSolve/packages/tree/main/packages/realtime-server

## How-To Guides

| Guide                                                     | Description                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------ |
| [Getting Started](./docs/how-to/getting-started.md)       | CDK, auth-service authorizer, publish, subscribe             |
| [Custom Authorizer](./docs/how-to/custom-authorizer.md)   | A JWT authorizer built with createRealtimeAuthorizerHandler  |
| [Delivery Semantics](./docs/how-to/delivery-semantics.md) | Best effort, revocation latency, session rotation reconnects |
| [Logging](./docs/how-to/logging.md)                       | Opt-in IoT logging, fixing "AWSIotLogsV2 already exists"     |
| [Limits](./docs/how-to/limits.md)                         | Channels, payload, policy and account limits                 |

## Further Reading

- [README](./README.md) - API reference, configuration and cost
- [CHANGELOG](./CHANGELOG.md) - Version history
- [@beesolve/auth-service realtime guide](https://github.com/BeeSolve/packages/tree/main/packages/service-auth/docs/how-to/realtime.md)
- [Architecture Decision Records](https://github.com/BeeSolve/packages/tree/main/packages/realtime-server/docs) (GitHub only)
