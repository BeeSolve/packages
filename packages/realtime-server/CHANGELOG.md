# @beesolve/realtime-server

## 0.1.2

### Patch Changes

- 58e032e: upgrade dependencies

## 0.1.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/cdk-constructs@1.1.1
  - @beesolve/realtime-core@0.1.1

## 0.1.0

### Minor Changes

- 51c03f2: Add the realtime packages for server-to-browser updates over AWS IoT Core behind CloudFront. `@beesolve/realtime-core` holds the shared channel and topic protocol, `@beesolve/realtime-client` is the browser client with a paho-mqtt transport, and `@beesolve/realtime-server` provides the `Realtime` CDK construct, `createRealtimeAuthorizerHandler` and `createRealtimePublisher`.

### Patch Changes

- Updated dependencies [51c03f2]
  - @beesolve/realtime-core@0.1.0
