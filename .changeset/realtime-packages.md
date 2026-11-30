---
"@beesolve/realtime-core": minor
"@beesolve/realtime-client": minor
"@beesolve/realtime-server": minor
---

Add the realtime packages for server-to-browser updates over AWS IoT Core behind CloudFront. `@beesolve/realtime-core` holds the shared channel and topic protocol, `@beesolve/realtime-client` is the browser client with a paho-mqtt transport, and `@beesolve/realtime-server` provides the `Realtime` CDK construct, `createRealtimeAuthorizerHandler` and `createRealtimePublisher`.
