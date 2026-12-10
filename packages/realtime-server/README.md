# Realtime Server

AWS IoT Core behind your CloudFront distribution for server-to-browser realtime updates: a CDK construct, a pluggable custom authorizer handler and a scoped publisher.

> [!WARNING]
> **Pre-1.0 - unstable API.** This package is `0.x` and under active
> development. Breaking changes can land in any `0.x` release without a major
> version bump. Pin an exact version and review the changelog before upgrading.
> Once the API stabilizes and the package reaches `1.0.0`, it follows semantic
> versioning and this notice is removed.

## Installation

```bash
bun add @beesolve/realtime-server @beesolve/realtime-core
```

(or `npm install @beesolve/realtime-server @beesolve/realtime-core`)

`@aws-sdk/client-iot-data-plane`, `aws-cdk-lib` (2.278.0 or newer) and `constructs` are peer dependencies.

## Quick Start

CDK, with the session-cookie authorizer from `@beesolve/auth-service`:

```ts
import { AuthService } from "@beesolve/auth-service/cdk";
import { Realtime } from "@beesolve/realtime-server/cdk";

const realtime = new Realtime(this, "Realtime", {
  scope: "myapp-dev",
  authorizer: auth.createRealtimeAuthorizer(this, "RealtimeAuthorizer"),
});
realtime.addToDistribution(distribution);
realtime.grantPublish(appFunction);
```

Publish from the Lambda:

```ts
import { createRealtimePublisher } from "@beesolve/realtime-server/publish";

const publisher = createRealtimePublisher();
await publisher.publish({ channel: orderPaid, to: { userId }, payload: { orderId, amount } });
```

Subscribe in the browser with `@beesolve/realtime-client`.

## API

### `@beesolve/realtime-server/cdk`

| Export                                                                                          | Description                                                                                      |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `Realtime`                                                                                      | Construct: IoT endpoint lookup, custom authorizer, CloudFront WebSocket behavior, publish grant. |
| `RealtimeProps`                                                                                 | Props of `Realtime`.                                                                             |
| `RealtimeAuthorizerFunction`                                                                    | `{ handler: IFunction, cookies: string[] }`. `handler` must be a `Function`.                     |
| `RealtimeLogging`                                                                               | Opt-in IoT v2 logging. See the logging guide.                                                    |
| `RealtimeLoggingProps`, `RealtimeLogLevel`, `RealtimeLogEventLevel`, `RealtimeLogEventOverride` | Logging types.                                                                                   |

`RealtimeProps`:

| Prop                    | Default   | Description                                                             |
| ----------------------- | --------- | ----------------------------------------------------------------------- |
| `scope`                 | required  | Topic prefix per app and stage. `[A-Za-z0-9_-]{1,128}`.                 |
| `authorizer`            | required  | `RealtimeAuthorizerFunction`.                                           |
| `path`                  | `"/mqtt"` | CloudFront path pattern of the WebSocket behavior.                      |
| `refreshAfter`          | 1 hour    | How often IoT re-runs the authorizer. Clamped to 5 minutes to 24 hours. |
| `maxConnectionDuration` | 24 hours  | Maximum connection lifetime. Clamped to 5 minutes to 24 hours.          |

`Realtime` members: `endpoint` (IoT data host, a token), `authorizerName`, `scope`, `addToDistribution(distribution)` (call once), `grantPublish(fn)` (allows `iot:Publish` on `topic/<scope>/*` and sets `BEESOLVE_REALTIME_ENDPOINT` and `BEESOLVE_REALTIME_SCOPE`). The construct sets `BEESOLVE_REALTIME_SCOPE`, `BEESOLVE_REALTIME_REFRESH_SECONDS` and `BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS` on the authorizer function. Create one `Realtime` per app and stage: an account has at most 32 active custom authorizers.

### `@beesolve/realtime-server/authorizer`

| Export                                                                     | Description                                                     |
| -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `createRealtimeAuthorizerHandler(authorize)`                               | Returns the Lambda handler. Builds policies and clamps timings. |
| `RealtimeAuthorize`, `RealtimeAuthorizeRequest`, `RealtimeAuthorizeResult` | The `authorize` contract.                                       |
| `IotCustomAuthorizerEvent`, `IotCustomAuthorizerResult`                    | IoT event and response shapes.                                  |

### `@beesolve/realtime-server/publish`

| Export                                                | Description                                                                                                                                                                                                                         |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createRealtimePublisher(props?)`                     | Returns a `RealtimePublisher`. `endpoint` and `scope` default to the environment variables.                                                                                                                                         |
| `RealtimePublisher.publish({ channel, to, payload })` | Validates, then publishes with QoS 1 to each target group. Throws `AggregateError` if any topic fails. Bodies above `maxChunkBytes` (default 100 KiB) are split into chunks. Bodies above `maxPayloadBytes` (default 16 MiB) throw. |
| `RealtimeTarget`                                      | `{ userId }`, `{ userIds }`, `{ group }` or `{ broadcast: true }`.                                                                                                                                                                  |
| `RealtimePublisherProps`, `RealtimePublisherClient`   | Props (`endpoint`, `scope`, `client`, `maxPayloadBytes`, `maxChunkBytes`) and the client interface for tests.                                                                                                                       |

## Cost

Estimated for `eu-central-1` list prices from the AWS Pricing API, taken in November 2026. Prices change, so treat this section as an estimate and check the current pages.

| Item              | Price                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| IoT connectivity  | $0.096 per million connection-minutes                                                                                                                              |
| IoT messaging     | $1.20 per million messages (first 1B), metered in 5 KB increments. A publish counts once inbound and once per delivered connection. Pings at 30s or more are free. |
| Lambda authorizer | Runs on connect and on each refresh while traffic flows, plus one DynamoDB GetItem                                                                                 |
| CloudFront        | 1 request per connection, plus data out for frames                                                                                                                 |
| IoT logs          | CloudWatch ingestion, about 400 B per event at INFO                                                                                                                |

Example: 1,000 users, each connected 8 hours a day for 22 days, receiving 20 personal and 10 broadcast messages a day, with QoS 0:

| Item                    | Monthly cost               |
| ----------------------- | -------------------------- |
| Connectivity            | 10.6M minutes, about $1.01 |
| Messages                | 1.1M, about $1.32          |
| Authorizer and DynamoDB | about $0.15                |
| CloudFront              | about $0.10                |
| Logs at ERROR           | about $0                   |
| **Total**               | **about $2.60**            |

Cost scales linearly with users. Double the users and the total roughly doubles.

Cost levers:

- **Keepalive of 30s or more.** Pings at 30s or more are not billed. The client default is 60s and it refuses less than 30s.
- **QoS 0 subscriptions.** With QoS 1 the client's PUBACK may be metered as an extra message, so QoS 0 can halve outbound messaging cost. This is the client default.
- **`refreshAfter`.** Each refresh is one authorizer run per active connection. A shorter interval revokes sooner and costs more.
- **Log level.** INFO logs every publish in and out and adds about 30%. Keep ERROR unless you debug.

Pricing pages: [AWS IoT Core pricing](https://aws.amazon.com/iot-core/pricing/), [AWS IoT Core metering details](https://docs.aws.amazon.com/iot/latest/developerguide/metering-details.html) and [Amazon CloudFront pricing](https://aws.amazon.com/cloudfront/pricing/).

## Further Reading

- [DOCS.md](./DOCS.md) - Agent-oriented index
- [Architecture Decision Records](https://github.com/BeeSolve/packages/tree/main/packages/realtime-server/docs) (GitHub only)
