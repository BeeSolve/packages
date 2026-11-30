# How to: Set Up Realtime Updates

## Prerequisites

- A CloudFront `Distribution` that serves your app
- An authorizer: auth-service (below) or your own (see the custom authorizer guide)
- Channels defined with `@beesolve/realtime-core`

## Steps

### 1. Install

```sh
bun add @beesolve/realtime-server @beesolve/realtime-core
bun add @beesolve/realtime-client @beesolve/realtime-core
```

The first line is for the backend, the second for the browser app.

### 2. Define channels

```ts
import { defineChannel } from "@beesolve/realtime-core";
import * as v from "valibot";

export const orderPaid = defineChannel({
  name: "orders/paid",
  schema: v.object({ orderId: v.string() }),
});
```

### 3. Add the construct

```ts
import { Realtime } from "@beesolve/realtime-server/cdk";

const realtime = new Realtime(this, "Realtime", {
  scope: "myapp-dev",
  authorizer: auth.createRealtimeAuthorizer(this, "RealtimeAuthorizer"),
});
realtime.addToDistribution(distribution);
realtime.grantPublish(appFunction);
```

`auth.createRealtimeAuthorizer` comes from `@beesolve/auth-service` (see its [realtime guide](https://github.com/BeeSolve/packages/tree/main/packages/service-auth/docs/how-to/realtime.md)). It returns `{ handler, cookies: ["__Host-SID"] }`. `grantPublish` gives the Lambda `iot:Publish` on the scope and sets `BEESOLVE_REALTIME_ENDPOINT` and `BEESOLVE_REALTIME_SCOPE`.

`addToDistribution` takes a CloudFront `Distribution` and adds a `/mqtt` behavior with a CloudFront Function that sets the authorizer name query string, plus an origin request policy that forwards only the listed cookies, the four `Sec-WebSocket-*` headers and that query string.

### 4. Publish

```ts
import { createRealtimePublisher } from "@beesolve/realtime-server/publish";

const publisher = createRealtimePublisher();

await publisher.publish({ channel: orderPaid, to: { userId }, payload: { orderId } });
await publisher.publish({ channel: orderPaid, to: { broadcast: true }, payload: { orderId } });
```

Targets: `{ userId }`, `{ userIds }`, `{ group }`, `{ broadcast: true }`. Extra groups come from the authorizer result.

### 5. Subscribe in the browser

```ts
import { createRealtimeClient } from "@beesolve/realtime-client";

const realtime = createRealtimeClient({ scope: "myapp-dev" });
realtime.subscribe(orderPaid, ({ orderId }) => console.log(orderId));
```

## Common Pitfalls

- The authorizer `handler` must be a `lambda.Function`, not an `IFunction` import. The construct adds environment variables to it.
- `addToDistribution` can be called once per `Realtime`.
- Use one scope per app and stage. The client `scope` must match.
- A new account needs enough Lambda concurrency and, with auth-service, a bootstrapped us-east-1 (Lambda@Edge).
- First deploy: the CloudFront URL does not exist yet. Deploy, read the URL, then configure anything that needs it.

## See Also

- [Custom Authorizer](./custom-authorizer.md)
- [Delivery Semantics](./delivery-semantics.md)
- [Limits](./limits.md)
