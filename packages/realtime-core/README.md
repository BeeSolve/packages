# Realtime Core

The wire protocol shared by `@beesolve/realtime-client` and `@beesolve/realtime-server`: channel definitions, topic layout and Standard Schema payload validation.

> [!WARNING]
> **Pre-1.0 - unstable API.** This package is `0.x` and under active
> development. Breaking changes can land in any `0.x` release without a major
> version bump. Pin an exact version and review the changelog before upgrading.
> Once the API stabilizes and the package reaches `1.0.0`, it follows semantic
> versioning and this notice is removed.

## Installation

```bash
bun add @beesolve/realtime-core
```

(or `npm install @beesolve/realtime-core`)

The package has no AWS dependencies and is safe to import in the browser. Its only runtime dependency is the type package `@standard-schema/spec`. Use any Standard Schema library (valibot, zod, arktype) for payloads.

## Quick Start

Define channels once in a module that both the browser and the server import:

```ts
import { defineChannel } from "@beesolve/realtime-core";
import * as v from "valibot";

export const orderPaid = defineChannel({
  name: "orders/paid",
  schema: v.object({ orderId: v.string(), amount: v.number() }),
});
```

Publish with `@beesolve/realtime-server/publish` and subscribe with `@beesolve/realtime-client`. Both validate against the same schema.

## API

| Export                                           | Description                                                                                                                        |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `defineChannel({ name, schema })`                | Returns a `Channel`. Throws unless the name is 1-6 levels of `[A-Za-z0-9_-]` separated by `/`.                                     |
| `Channel<TName, TSchema>`                        | `{ name, schema }`.                                                                                                                |
| `parsePayload({ schema, value })`                | Validates with the schema and returns the output. Throws `RealtimePayloadError`.                                                   |
| `RealtimePayloadError`                           | Error with an `issues` array of Standard Schema issues.                                                                            |
| `toTopic({ scope, group, channel })`             | Builds `<scope>/<group>/<channel>`. Throws on unsafe ids or a topic of 256 bytes or more.                                          |
| `toSubscriptionFilter({ scope, channel })`       | Builds `<scope>/+/<channel>`, which matches every group of a channel.                                                              |
| `parseTopic({ scope, topic })`                   | Returns `{ group, channel }`, or `null` for a foreign scope or malformed topic.                                                    |
| `isTopicSafeId(value)`                           | True for `[A-Za-z0-9_-]{1,128}`. Used for scope, user ids and group ids.                                                           |
| `splitIntoChunks({ body, maxChunkBytes?, id? })` | Splits a JSON body into serialized chunk envelopes of at most `maxChunkBytes` (default 100 KiB). Used by the publisher.            |
| `parseChunk(payload)`                            | Returns the `ChunkEnvelope` of a chunk message, `null` for any other message. Throws `RealtimePayloadError` for a malformed chunk. |
| `broadcastGroup`                                 | `"__all__"`, the group every connected client receives.                                                                            |

## Cost

The infrastructure behind these packages is billed by AWS IoT Core, CloudFront, Lambda and DynamoDB. See the [Cost section of `@beesolve/realtime-server`](https://github.com/BeeSolve/packages/tree/main/packages/realtime-server#cost).

## Further Reading

- [DOCS.md](./DOCS.md) - Agent-oriented index
- [Architecture Decision Records](https://github.com/BeeSolve/packages/tree/main/packages/realtime-core/docs) (GitHub only)
