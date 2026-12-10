---
"@beesolve/realtime-core": minor
"@beesolve/realtime-server": minor
"@beesolve/realtime-client": minor
---

Publish payloads above the 128 KB AWS IoT Core message limit. `publish()` splits a JSON body above `maxChunkBytes` (default 100 KiB) into chunks with an id, sequence number, chunk count and byte length. `createRealtimeClient` reassembles them, validates the result with the channel schema and drops incomplete messages after `chunkTimeoutMs` (default 30s), reporting them through `onInvalid`. `publish()` now throws only above `maxPayloadBytes` (default 16 MiB, at most 32 MiB). `@beesolve/realtime-core` exports `splitIntoChunks`, `parseChunk` and `ChunkEnvelope`. Upgrade clients before publishing large payloads, because an old client reports a chunk as an invalid payload.
