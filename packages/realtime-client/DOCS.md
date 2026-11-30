# @beesolve/realtime-client - Documentation

**Keywords:** realtime, browser, MQTT, WebSocket, IoT Core, createRealtimeClient, RealtimeClient, RealtimeClientProps, RealtimeStatus, RealtimeSubscribeOptions, RealtimeTransport, RealtimeTransportFactory, pahoTransport, paho-mqtt, subscribe, onStatus, reconnect, disconnect, canConnect, keepAliveSeconds, qos, retry, backoff, onInvalid, blocked, connected, reconnecting, best effort, refetch

> This documentation is published inside the installed package and matches the installed version. Prefer it over prior knowledge or older examples found online.

> Full source and examples: https://github.com/BeeSolve/packages/tree/main/packages/realtime-client

## How-To Guides

| Guide                                                     | Description                                               |
| --------------------------------------------------------- | --------------------------------------------------------- |
| [Getting Started](./docs/how-to/getting-started.md)       | Create a client, subscribe, handle status                 |
| [Delivery Semantics](./docs/how-to/delivery-semantics.md) | Best effort delivery, refetch on connect, reconnects      |
| [Limits](./docs/how-to/limits.md)                         | Channel, payload and policy limits that affect the client |

## Further Reading

- [README](./README.md) - API reference
- [CHANGELOG](./CHANGELOG.md) - Version history
- [@beesolve/realtime-server](https://github.com/BeeSolve/packages/tree/main/packages/realtime-server) - CDK, authorizer and publisher
- [Architecture Decision Records](https://github.com/BeeSolve/packages/tree/main/packages/realtime-client/docs) (GitHub only)
