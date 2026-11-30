# How to: Define Channels and Validate Payloads

## Prerequisites

- A Standard Schema library such as valibot

## Steps

### 1. Install

```sh
bun add @beesolve/realtime-core valibot
```

### 2. Define a channel in a shared module

```ts
import { defineChannel } from "@beesolve/realtime-core";
import * as v from "valibot";

export const maintenance = defineChannel({
  name: "system/maintenance",
  schema: v.object({ startsAt: v.string(), minutes: v.number() }),
});
```

A channel name has 1 to 6 levels of `[A-Za-z0-9_-]` separated by `/`. `defineChannel` throws on anything else, so a bad name fails at module load.

### 3. Know the topic layout

Every message travels on `<scope>/<group>/<channel>`:

- `scope` is one prefix per app and stage, for example `myapp-dev`.
- `group` is a user id, a custom group id, or `broadcastGroup` (`"__all__"`).
- `channel` is the channel name, which may contain `/`.

```ts
import { parseTopic, toSubscriptionFilter, toTopic } from "@beesolve/realtime-core";

toTopic({ scope: "myapp-dev", group: "u1", channel: "orders/paid" });
// "myapp-dev/u1/orders/paid"
toSubscriptionFilter({ scope: "myapp-dev", channel: "orders/paid" });
// "myapp-dev/+/orders/paid"
parseTopic({ scope: "myapp-dev", topic: "myapp-dev/u1/orders/paid" });
// { group: "u1", channel: "orders/paid" }
```

The client subscribes to the `+` filter. The server policy decides which groups the connection may receive, so the client never needs to know its user id.

### 4. Validate a payload

```ts
import { RealtimePayloadError, parsePayload } from "@beesolve/realtime-core";

try {
  const payload = await parsePayload({ schema: maintenance.schema, value: input });
} catch (error) {
  if (error instanceof RealtimePayloadError) console.log(error.issues);
}
```

The publisher and the client call `parsePayload` for you. Payloads are JSON, so schemas should describe JSON values (strings for dates).

## Common Pitfalls

- Ids (scope, user id, group) must match `[A-Za-z0-9_-]{1,128}`. `toTopic` throws otherwise.
- A topic must stay under 256 bytes. Keep channel names short.
- Changing the topic layout is a wire-protocol change. Upgrade client and server packages together.

## See Also

- [@beesolve/realtime-server](https://github.com/BeeSolve/packages/tree/main/packages/realtime-server)
- [@beesolve/realtime-client](https://github.com/BeeSolve/packages/tree/main/packages/realtime-client)
