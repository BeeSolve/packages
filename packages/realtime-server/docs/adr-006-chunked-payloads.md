# ADR-006: Chunked Payloads Above the IoT Message Limit

## Status

Accepted

## Context

AWS IoT Core rejects an MQTT publish payload above 128 KB. This is a fixed quota that cannot be raised. `publish()` used to throw above it, so no feature could send larger data over realtime. We own the publisher and the browser client, so both ends can agree on a framing.

## Decision

`publish()` splits a JSON body above `maxChunkBytes` (default 100 KiB) into chunk envelopes: `{"$rt":1,"id","seq","total","len","data"}`. `data` is a slice of the body text, `len` is the UTF-8 byte length of the whole body. The client buffers chunks per topic and id, and once all arrive checks `len`, parses the JSON and validates it with the channel schema. Bodies at or below the limit keep the plain format. A top-level object with a `$rt` key is always wrapped in a chunk. The overall body limit is `maxPayloadBytes` (default 16 MiB, at most 32 MiB). The helpers live in `@beesolve/realtime-core`, which both sides already share.

## Rationale

### 1. Backward compatible wire format

Small messages are byte-identical to before. A published object with `$rt` is wrapped, so a raw message that starts with `{"$rt":` is always a chunk and detection needs no JSON parse.

### 2. Byte-accurate limits

The chunk size is measured on the serialized envelope in UTF-8 bytes, including JSON escaping of the slice, and slices never split a surrogate pair. This keeps every publish below 128 KB.

### 3. Bounded client memory

The client validates `seq`, `total` and `len`, caps chunk count (4096), body size (32 MiB), concurrent incomplete messages (64) and buffered bytes, and drops an incomplete message after `chunkTimeoutMs` (default 30s) and on disconnect.

## Consequences

- A large payload costs one publish call per chunk. Each chunk is metered in 5 KB increments, so a full 100 KiB chunk is billed as about 20 messages, and the delivery to each subscriber is billed again. A 1 MiB payload is about 205 metered messages per direction.
- With QoS 0 client subscriptions a lost chunk drops the whole message after the timeout. Clients that need certainty use QoS 1 or refetch.
- Old clients show a chunk as a schema error through `onInvalid`. Upgrade clients before publishing large payloads.
- Chunks of one topic are sent sequentially, so large publishes are slower than a single message. Order across chunks is not required for reassembly.

## Alternatives Considered

### Store the payload in S3 and send a link

Needs a bucket, presigned URLs and a second fetch path. It adds infrastructure and an authorization surface for what is a framing problem.

### Compress the payload

Helps only for compressible data, and the limit still applies to the result. It can be added later on top of chunking.

### Raise the limit

The 128 KB quota is fixed by AWS.

## References

- [AWS IoT Core message broker limits](https://docs.aws.amazon.com/general/latest/gr/iot-core.html#message-broker-limits)
