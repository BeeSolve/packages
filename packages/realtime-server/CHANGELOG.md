# @beesolve/realtime-server

## 0.2.2

### Patch Changes

- Updated dependencies [e381d58]
  - @beesolve/cdk-constructs@3.0.0

## 0.2.1

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0

## 0.2.0

### Minor Changes

- 70b010e: Publish payloads above the 128 KB AWS IoT Core message limit. `publish()` splits a JSON body above `maxChunkBytes` (default 100 KiB) into chunks with an id, sequence number, chunk count and byte length. `createRealtimeClient` reassembles them, validates the result with the channel schema and drops incomplete messages after `chunkTimeoutMs` (default 30s), reporting them through `onInvalid`. `publish()` now throws only above `maxPayloadBytes` (default 16 MiB, at most 32 MiB). `@beesolve/realtime-core` exports `splitIntoChunks`, `parseChunk` and `ChunkEnvelope`. Upgrade clients before publishing large payloads, because an old client reports a chunk as an invalid payload.

### Patch Changes

- Updated dependencies [70b010e]
  - @beesolve/realtime-core@0.2.0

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
