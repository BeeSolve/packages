# Realtime: IoT Core WebSocket updates behind CloudFront

## Status: Complete

## Problem Statement

Web apps built on this repo (SvelteKit via kit-on-lambda, SPAs, auth-service sessions) need
server-to-browser realtime updates: "your order was paid", "a new report arrived", "maintenance
in 5 minutes".

We want three small packages built on AWS IoT Core over MQTT/WebSocket:

- `@beesolve/realtime-core`: the wire protocol shared by client and server. It covers channel
  definitions, the topic layout and Standard Schema payload validation, and has no AWS
  dependencies.

- `@beesolve/realtime-server`: CDK construct, IoT custom authorizer contract and handler
  factory, and a publisher that uses the IoT data-plane SDK.
- `@beesolve/realtime-client`: a browser client with a stable interface (connect, disconnect,
  subscribe, resubscribe, retry). paho-mqtt is hidden behind a transport adapter, so it can be
  swapped later.

The IoT endpoint is served from the app's own CloudFront distribution (`/mqtt`). The browser
therefore sends the HttpOnly session cookie on the WebSocket handshake, and the IoT custom
authorizer reads it directly. No token round trip is needed. Authorization is pluggable. The
first implementation ships inside `@beesolve/auth-service`, and `realtime-server` never depends
on auth-service. Payloads are validated end to end with Standard Schema (valibot in our apps).
Every user is subscribed automatically to their own topic and to broadcast.

## Architecture / Approach

```
Browser ── wss://app.example.com/mqtt (cookie: __Host-SID) ──► CloudFront
                                                                │ /mqtt behavior
                                                                │  viewer-request CF Function adds
                                                                │  ?x-amz-customauthorizer-name=<name>
                                                                │  origin request policy forwards only
                                                                │  allowlisted cookies + Sec-WebSocket-*
                                                                ▼
                                                      IoT Core (iot:Data-ATS endpoint)
                                                                │ custom authorizer (Lambda)
                                                                ▼
                                        createRealtimeAuthorizerHandler(authorize)
                                        authorize = auth-service verify() or user-provided
Backend Lambda ── createRealtimePublisher().publish() ──► IoT data plane ──► browser
```

### Topic layout

`<scope>/<group>/<channel>`:

- `scope` is a per-app constant (for example `myapp-dev`). IoT is shared account-wide, so the
  scope isolates apps and stages.
- `group` is a userId, the broadcast group `__all__`, or an extra group returned by the authorizer
  (for example a team id).
- `channel` is the channel name, 1 to 6 levels. IoT allows 8 topic levels, and scope and group use
  two of them.

The authorizer policy has three parts:

- `iot:Connect` on `*`.
- `iot:Subscribe` on `topicfilter/<scope>/*`. This is broad, and subscribing alone leaks nothing.
- `iot:Receive` on `topic/<scope>/<group>/*` for each granted group. This enforces isolation.

The client subscribes once per channel to `<scope>/+/<channel>`. That single subscription receives
the user's own messages, broadcast, and every extra group. The client never needs to know its
userId. IoT allows 50 subscriptions per connection, which means 50 distinct channels per tab.

### Types and Schemas

Package `@beesolve/realtime-core` (`packages/realtime-core/`), about 80 lines, browser-safe. Its
only dependency is `@standard-schema/spec` (types only). Both other packages depend on it. Apps
import `defineChannel` from it directly. Neither `realtime-client` nor `realtime-server`
re-exports it, so there is exactly one import path for every symbol.

| Export                                 | Client uses it for                  | Server uses it for                   |
| -------------------------------------- | ----------------------------------- | ------------------------------------ |
| `Channel`, `defineChannel`             | `subscribe(channel, ...)`           | `publish({ channel, ... })`          |
| `parsePayload`, `RealtimePayloadError` | Validate received messages          | Validate before publishing           |
| `broadcastGroup`, `isTopicSafeId`      | none (the client never sees groups) | Publisher targets, authorizer policy |
| `toTopic`                              | none                                | Publisher                            |
| `toSubscriptionFilter`, `parseTopic`   | Subscribe and route messages        | none                                 |

An app defines its channels once in a shared module, for example SvelteKit `$lib/channels.ts`.
Its browser and server code import that module.

`index.ts`:

```ts
import type { StandardSchemaV1 } from "@standard-schema/spec";

export const broadcastGroup = "__all__";

export interface Channel<TName extends string, TSchema extends StandardSchemaV1> {
  readonly name: TName;
  readonly schema: TSchema;
}

/** Throws when the name is not 1-6 levels of [A-Za-z0-9_-]. */
export function defineChannel<TName extends string, TSchema extends StandardSchemaV1>(props: {
  readonly name: TName;
  readonly schema: TSchema;
}): Channel<TName, TSchema>;

/** Validates with `schema["~standard"].validate`, throws `RealtimePayloadError` listing issues. */
export function parsePayload<TSchema extends StandardSchemaV1>(props: {
  readonly schema: TSchema;
  readonly value: unknown;
}): Promise<StandardSchemaV1.InferOutput<TSchema>>;

export class RealtimePayloadError extends Error {
  readonly issues: ReadonlyArray<StandardSchemaV1.Issue>;
}

/** [A-Za-z0-9_-]{1,128}. Used for scope, userId and group ids. */
export function isTopicSafeId(value: string): boolean;

export function toTopic(props: { scope: string; group: string; channel: string }): string;
export function toSubscriptionFilter(props: { scope: string; channel: string }): string;
export function parseTopic(props: {
  scope: string;
  topic: string;
}): { group: string; channel: string } | null;
```

Authorizer contract, `@beesolve/realtime-server/authorizer`:

```ts
export interface RealtimeAuthorizeRequest {
  readonly headers: Headers;
  readonly query: URLSearchParams;
  readonly clientId: string;
}

export type RealtimeAuthorizeResult =
  | {
      readonly type: "allow";
      readonly userId: string;
      /** Extra groups beyond the user's own group and broadcast. */
      readonly groups?: ReadonlyArray<string>;
      /** Connection is closed at the earlier of this and the max connection duration. */
      readonly expiresAt?: Date;
    }
  | { readonly type: "deny"; readonly reason: string };

export type RealtimeAuthorize = (
  request: RealtimeAuthorizeRequest,
) => Promise<RealtimeAuthorizeResult>;

export function createRealtimeAuthorizerHandler(
  authorize: RealtimeAuthorize,
): (event: IotCustomAuthorizerEvent, context: Context) => Promise<IotCustomAuthorizerResult>;
```

CDK contract (structural, so auth-service needs no type import):

```ts
export interface RealtimeAuthorizerFunction {
  /** Lambda whose handler was built with `createRealtimeAuthorizerHandler`. */
  readonly handler: IFunction;
  /** Cookie names the origin request policy forwards to IoT. */
  readonly cookies: ReadonlyArray<string>;
}
```

### Public API Surface

`@beesolve/realtime-server`:

- `./cdk`:
  - `Realtime` construct. Props:
    - `scope: string`
    - `authorizer: RealtimeAuthorizerFunction`
    - `path?: string`, default `"/mqtt"`
    - `refreshAfter?: Duration`, default 1h, clamped to 5m..24h
    - `maxConnectionDuration?: Duration`, default 24h, clamped to 5m..24h

    Members:
    - `addToDistribution(distribution: Distribution): void`
    - `grantPublish(fn: IFunction): void`. Grants `iot:Publish` on `topic/<scope>/*` and sets
      `BEESOLVE_REALTIME_ENDPOINT` and `BEESOLVE_REALTIME_SCOPE`.
    - `endpoint: string` (token)
    - `authorizerName: string`

  - `RealtimeLogging` construct. Opt-in account and region singleton. Props:
    - `level?: "ERROR" | "WARN" | "INFO" | "DEBUG"`, default `"ERROR"`
    - `retention?: RetentionDays`, default two weeks
    - `createLogGroup?: boolean`, default `true`
    - `eventOverrides?: ReadonlyArray<{ eventType: string; level: LogLevel }>`. Merged per event
      by IoT, and AWS defaults `Connection.AuthNError` and `Ping` to `DISABLED`.
- `./authorizer`: `createRealtimeAuthorizerHandler` and the contract types above.
- `./publish`: `createRealtimePublisher(props?: { endpoint?: string; scope?: string; client?: IoTDataPlaneClient })`.
  Defaults come from env. It returns:
  - `publish<TSchema>(props: { channel: Channel<string, TSchema>; to: RealtimeTarget; payload: StandardSchemaV1.InferInput<TSchema> }): Promise<void>`.
    It validates the payload against `channel.schema` first and publishes the validated output.
  - `RealtimeTarget = { userId: string } | { userIds: ReadonlyArray<string> } | { group: string } | { broadcast: true }`

`@beesolve/realtime-client`:

- `.`: `createRealtimeClient(props)`. Props:
  - `scope: string`
  - `url?: string`, default `wss://${location.host}/mqtt`
  - `transport?: RealtimeTransportFactory`, default lazy paho
  - `canConnect?: () => boolean | Promise<boolean>`
  - `retry?: { initialDelayMs?: number; maxDelayMs?: number }`, defaults 1s and 30s with jitter
  - `inactivityTimeoutMs?: number`, default 30s after the last unsubscribe

  It returns:
  - `subscribe(channel, handler, options?: { onInvalid?: (error: RealtimePayloadError) => void }): () => void`
  - `onStatus(listener: (status: RealtimeStatus) => void): () => void`
  - `reconnect(): void`
  - `disconnect(): void`

  `RealtimeStatus = "idle" | "connecting" | "connected" | "reconnecting" | "blocked"`, where
  `blocked` means `canConnect` returned false.

- `./transport`: the `RealtimeTransport` interface and the `RealtimeTransportFactory` type.
- `./paho`: `pahoTransport()`. paho-mqtt is loaded with a dynamic `import()` only on the first
  connect.

`@beesolve/auth-service` (new):

- `SessionAuthorizer.verify({ cookieHeader })`: read-only. No rotation and no Set-Cookie.
- `./cdk`: `AuthGateway` and `AuthService` gain `createRealtimeAuthorizer(scope, id): RealtimeAuthorizerFunction`.
  It creates the prebuilt Lambda, grants read-only session table access, and returns
  `{ handler, cookies: ["__Host-SID"] }`.

### Cross-Package Dependencies

- `realtime-core`:
  - dependencies: `@standard-schema/spec` (catalog)
  - devDependencies: `valibot` (tests)
- `realtime-client`:
  - dependencies: `@beesolve/realtime-core` (`workspace:^`), `paho-mqtt` (pinned 1.1.0),
    `@standard-schema/spec` (catalog)
  - devDependencies: `@types/paho-mqtt`, `valibot` (tests)
- `realtime-server`:
  - dependencies: `@beesolve/realtime-core` (`workspace:^`), `@beesolve/cdk-constructs`
    (`workspace:^`), `@standard-schema/spec`, `valibot` (env parsing)
  - peerDependencies: `@aws-sdk/client-iot-data-plane` (add to catalog), `aws-cdk-lib`,
    `constructs`
- `auth-service`: devDependency on `@beesolve/realtime-server` (`workspace:^`). The authorizer
  runtime is bundled into the `realtimeAuthorizer.zip` asset. The CDK helper returns the
  structural `RealtimeAuthorizerFunction` shape, so consumers who don't use realtime install
  nothing extra.

### CDK Constructs

`Realtime` creates:

1. An `AwsCustomResource` that calls `Iot.describeEndpoint({ endpointType: "iot:Data-ATS" })`,
   with a log group that has retention.
2. A `CfnAuthorizer`:
   - `signingDisabled: true`, `enableCachingForHttp: false`, `status: ACTIVE`
   - name `${Names.uniqueResourceName(this, { maxLength: 128 })}`
   - a Lambda permission for `iot.amazonaws.com` with `sourceArn`
3. Authorizer env: `BEESOLVE_REALTIME_SCOPE`, `BEESOLVE_REALTIME_REFRESH_SECONDS`,
   `BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS`.
4. For `addToDistribution`:
   - a CloudFront Function (JS 2.0) that replaces the query string with the authorizer name
   - an `OriginRequestPolicy` with:
     - cookies: allowlist from `authorizer.cookies`
     - headers: `Sec-WebSocket-Key`, `Sec-WebSocket-Version`, `Sec-WebSocket-Protocol`,
       `Sec-WebSocket-Extensions`
     - query string: `x-amz-customauthorizer-name`
   - `HttpOrigin(endpoint, HTTPS_ONLY, readTimeout 60s, keepaliveTimeout 60s)`
   - `CachePolicy.CACHING_DISABLED` and `AllowedMethods.ALLOW_ALL`

`RealtimeLogging` creates:

- An IAM role assumable by `iot.amazonaws.com` that can write to `AWSIotLogsV2`.
- The `AWSIotLogsV2` log group with retention, unless `createLogGroup: false`.
- An `AwsCustomResource` that calls `setV2LoggingOptions`:
  - its `iam:PassRole` is scoped to the role
  - it passes only `roleArn` and `defaultLogLevel`, plus optional `eventOverrides` from props.
    Overrides merge per event and cannot be cleared, so the docs list the AWS defaults.
  - `onDelete` calls `disableAllLogs`

### Key Design Decisions

- **CloudFront in front of IoT, cookie auth.**
  - The spike proved the HttpOnly cookie reaches the authorizer.
  - No token endpoint is needed before connecting.
  - The authorizer name goes in a query string set by a CloudFront Function, because CloudFront
    rejects `x-amz-*` custom origin headers.
- **Broad Subscribe, narrow Receive, `+` wildcard subscriptions.**
  - One subscription per channel covers the user's own topic, broadcast and extra groups.
  - The client doesn't need to know its userId.
  - Verified in the spike.
- **Pluggable authorizer via a function contract.**
  - `realtime-server` owns everything IoT-specific: policy building, chunking into up to 10
    documents of 2048 characters, id validation, and clamping of refresh and disconnect times.
  - An authorizer only answers "who is this, which groups, until when".
  - auth-service implements it with a devDependency and a prebuilt zip.
  - The dependency arrow points from auth-service to realtime-server, never the reverse.
- **The protocol lives in its own package, `realtime-core`.**
  - Client and server never depend on each other, so browser installs never pull in aws-sdk or
    aws-cdk-lib, and the server doesn't install paho.
  - There is one copy of the topic layout and the validation, so the two sides can't drift.
  - The cost is a third package to version and publish. Changesets keep the three in step.
  - A change to the topic layout is a wire-protocol change: bump all three packages together.
- **Read-only `verify()` in auth-service.** Handshakes and IoT refreshes cannot deliver
  Set-Cookie, so rotation inside the authorizer would break the browser's cookie.
- **Best-effort delivery.**
  - `cleanSession: true`, subscription QoS 0 by default (configurable to 1), and no offline queue.
  - Messages sent while a client is disconnected are lost.
  - The client emits `connected` after every reconnect so apps can refetch state.
  - The pattern to document is "notify, then refetch or apply".
- **Revocation latency equals `refreshAfter`.**
  - IoT refreshes lazily, on the first message after the interval, using the original handshake
    headers.
  - With the default of 1h, a signed-out user can receive messages for up to 1h. Lower it (down to
    5m) when that matters. The extra cost is one authorizer run per active connection per
    interval.
- **Session rotation causes a reconnect about once an hour.**
  - auth-service rotates the sid every `refreshInterval` (1h) and lets the old sid expire after
    about 30s.
  - An IoT refresh after a rotation presents a dead sid, and the connection is closed.
  - The client reconnects with the new cookie and resubscribes.
  - Accepted for v1. Measured in the sample.
- **Client can't distinguish revoke from network loss.**
  - paho reports `errorCode 8` for both.
  - The client uses exponential backoff with jitter, plus an optional `canConnect()` hint. For
    auth-service the hint is that the `aSID=1` cookie is present.
- **IoT logging is opt-in and defaults to ERROR.**
  - It's an account and region singleton, and deleting the stack disables it account-wide.
  - INFO logs every Publish-In and Publish-Out and can cost more than the messaging itself.
- **One `Realtime` per app and stage.** At most 32 active custom authorizers per account.
- **Keepalive 60s by default, never below 30s.** IoT does not bill PINGREQ or PINGRESP at 30s
  or more. The spike used 20s, which is billable.
- **Subscriptions use QoS 0 by default.** Delivery is already best effort (`cleanSession: true`).
  With QoS 1 the client's PUBACK may be metered as an extra message, so QoS 0 can halve outbound
  messaging cost. The backend still publishes with QoS 1, so `publish()` resolves only after the
  broker has accepted the message.

## Execution Instructions

This plan is executed by a main session that spawns one subagent per task.
After each task, the user reviews changes and signals "continue" to proceed.

**Check gates** (run after every task):

1. `bun run check` (oxfmt + oxlint)
2. `bun run type-check` (tsc per workspace package)
3. `bun test` (tests across all packages)

**Rules for subagents:**

- Each task must be self-contained
- No commits - leave changes uncommitted for review
- Start with `git pull --rebase origin main` before making any changes (once, at the beginning of the plan)
- Follow the project's code style (see `.kiro/steering/`)
- If check gates fail on unrelated existing issues, note them but don't fix
- Use `workspace:^` for intra-monorepo dependencies
- Use `catalog:` for shared external dependencies
- Run `bun install` after adding dependencies
- Run `bun run recalculate-dependencies` after changing intra-monorepo deps
- Deploys need the user's approval before `cdk deploy`. Two test accounts, both bootstrapped in eu-central-1 and us-east-1 (us-east-1 for auth-service's Lambda@Edge):
  - `iot-test`: Lambda concurrency quota 1000. Holds the spike stacks.
  - `iot-test2`: a clean account for fresh-account checks. Its Lambda concurrency quota increase to 1000 is pending. Until it is approved, auth-service's reserved concurrency fails to deploy there.

**Operational notes:**

- Build tool is bunup - `bun run build` builds all packages; prebuilt Lambda zips follow `packages/lambda-keep-active/build.ts` (`prepublishOnly` script, picked up by `scripts/buildLambdas.ts`)
- Barrel exports (`index.ts`) are used for package public APIs
- ADRs live in `packages/<name>/docs/` - format in `.kiro/steering/adrs.md`
- Package names differ from directory names - always read `package.json` before creating changesets
- All three realtime packages are new, start at `0.0.0` and need the pre-1.0 README banner (`.kiro/steering/versioning.md`). auth-service is `1.0.0`, so its new feature is a `minor` changeset
- No narrating comments, JSDoc only on exported API (`.kiro/steering/typescript.md`)
- CDK tests use `aws-cdk-lib/assertions` like `packages/analytics-processor/tests/cdk.test.ts`
- kit-on-lambda `SvelteKit` has no `environment` prop - call `handler.addEnvironment()` inside `toDefaultOrigin`

## Tasks

### Task 1: Scaffold the three packages and write the motivation ADRs

- [x] Follow `.kiro/skills/add-package/SKILL.md` three times: `bun run add-package realtime-core`, `bun run add-package realtime-client` and `bun run add-package realtime-server`.
- [x] `packages/realtime-core/package.json`:
  - name `@beesolve/realtime-core`, `"sideEffects": false`
  - exports `"."`, `"./package.json"`
- [x] `packages/realtime-client/package.json`:
  - name `@beesolve/realtime-client`, `"sideEffects": false`
  - exports `"."`, `"./transport"`, `"./paho"`, `"./package.json"`
  - deps from "Cross-Package Dependencies"
- [x] `packages/realtime-server/package.json`:
  - name `@beesolve/realtime-server`
  - exports `"./cdk"`, `"./authorizer"`, `"./publish"`, `"./package.json"`
  - deps and peer deps from "Cross-Package Dependencies"
  - add `@aws-sdk/client-iot-data-plane` (`^3.1178.0`) to the root catalog
- [x] `bunup.config.ts` entries for every export. Run `bun install` and `bun run recalculate-dependencies`.
- [x] `docs/adr-001-motivation.md` in each package:
  - **core:** one definition of the wire protocol (topic layout, channel names, payload
    validation) shared by client and server. Record the alternatives considered: duplicating it
    in both packages with a byte-for-byte sync test, or putting it in `realtime-client` and
    having the server depend on the client.
  - **client:** a small browser realtime client, and a transport abstraction so paho can be
    replaced.
  - **server:** IoT Core behind CloudFront with cookie auth, a pluggable authorizer, and a scoped
    publisher.
  - Both state the boundaries: no offline delivery, no presence, no client-to-client publish.
- [x] README stubs with the pre-1.0 banner. Add the three mappings to "Known mappings" in `.kiro/steering/typescript.md`.

**Files:** `packages/realtime-core/*`, `packages/realtime-client/*`, `packages/realtime-server/*`, `bunup.config.ts`, root `package.json`, `dependencies.json`, `.kiro/steering/typescript.md`.

**Acceptance criteria:** `bun install`, `bun run type-check`, `bun run check` pass with the empty packages.

---

### Task 2: Protocol package (`realtime-core`)

- [x] `packages/realtime-core/index.ts`, implementing the "Types and Schemas" protocol:
  - Channel name regex `^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+){0,5}$`.
  - `isTopicSafeId` regex `^[A-Za-z0-9_-]{1,128}$`.
  - `toTopic` throws on unsafe scope or group. `toSubscriptionFilter` returns
    `${scope}/+/${channel}`. `parseTopic` returns null for a foreign scope.
  - The full topic must stay under 256 bytes. Throw if it doesn't.
- [x] `parsePayload` awaits `validate` (it can be sync or async) and throws `RealtimePayloadError` with `issues` and a message joining the issue messages.
- [x] Tests `packages/realtime-core/tests/protocol.test.ts`, using valibot schemas:
  - valid and invalid names, including `+`, `#`, an empty level, 7 levels and unicode
  - inferred output type: a type-level assertion with `satisfies`
  - invalid payload issues
  - `toTopic`, `parseTopic` and filter round trips
  - unsafe ids rejected

**Files:** `packages/realtime-core/{index.ts,tests/protocol.test.ts}`.

**Acceptance criteria:** tests pass, `bun build packages/realtime-core/index.ts --target browser` has no imports left, check gates pass.

---

### Task 3: Authorizer contract and handler factory (`realtime-server/authorizer`)

- [x] `packages/realtime-server/authorizer.ts`, plus `src/policy.ts` for the pure policy builder.
- [x] `createRealtimeAuthorizerHandler(authorize)`:
  1. Parse env with valibot: `BEESOLVE_REALTIME_SCOPE`, `BEESOLVE_REALTIME_REFRESH_SECONDS`,
     `BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS`.
  2. Build the request: a `Headers` from `event.protocolData.http.headers`, `URLSearchParams`
     from `event.protocolData.http.queryString`, and `clientId` from
     `event.protocolData.mqtt.clientId`.
  3. Call `authorize`.
  4. On `allow`:
     - Validate `userId` and every group with `isTopicSafeId`. An invalid id becomes a deny with
       a logged reason.
     - Groups are `[userId, broadcastGroup, ...groups]`, deduplicated.
     - Build the policy from region `AWS_REGION` and the account parsed from
       `context.invokedFunctionArn`.
  5. On `deny` or a thrown error: return `isAuthenticated: false`, log the reason as structured
     JSON, and never log cookies.
- [x] Output timing:
  - `disconnectAfterInSeconds = clamp(min(maxConnection, expiresAt - now), 300, 86400)`.
  - `refreshAfterInSeconds = clamp(refresh, 300, 86400)`.
  - `principalId` is the userId with non-alphanumerics stripped, truncated to 128 characters, and
    `"anonymous"` if empty.
- [x] Policy builder:
  - Statements: Connect `*`, Subscribe `arn:aws:iot:<region>:<account>:topicfilter/<scope>/*`,
    and Receive `.../topic/<scope>/<group>/*` per group.
  - Split Receive resources across documents so each serialized document (whitespace excluded)
    is at most 2048 characters, with at most 10 documents.
  - If more groups don't fit, deny with reason "too many groups".
- [x] Types: `IotCustomAuthorizerEvent` and `IotCustomAuthorizerResult`, defined locally (aws-lambda has no types for them). Use `PolicyDocument` from `aws-lambda`.
- [x] Tests in `tests/authorizer.test.ts` and `tests/policy.test.ts`:
  - allow with no groups
  - allow with 3 groups
  - group dedupe
  - 300 groups of 43 characters: denied
  - 150 groups: split, every document at most 2048 characters
  - clamping: an expiresAt in 10s becomes 300
  - an invalid userId `a/b`: denied
  - a thrown error: denied
  - query and header parsing from a recorded spike event (fixture in `tests/fixtures/iotAuthorizerEvent.json`, with the cookie value replaced)

**Files:** `packages/realtime-server/{authorizer.ts,src/policy.ts,src/env.ts,tests/authorizer.test.ts,tests/policy.test.ts,tests/fixtures/iotAuthorizerEvent.json}`.

**Acceptance criteria:** tests pass, check gates pass.

---

### Task 4: Publisher (`realtime-server/publish`)

- [x] `packages/realtime-server/publish.ts`, `createRealtimePublisher(props?)`:
  - The `IoTDataPlaneClient` uses `endpoint: https://${endpoint}`.
  - The `endpoint` and `scope` defaults come from env (`BEESOLVE_REALTIME_ENDPOINT`,
    `BEESOLVE_REALTIME_SCOPE`), parsed lazily on the first publish so imports don't throw in
    tests.
- [x] `publish`:
  1. Validate the payload with `parsePayload` (from `@beesolve/realtime-core`) against `channel.schema` and serialize the
     validated output with `JSON.stringify`.
  2. Reject payloads larger than 128 KB.
  3. Resolve the target groups. `userIds` are deduplicated, and every id is checked with
     `isTopicSafeId`.
  4. Send a `PublishCommand` with QoS 1 to each topic using `Promise.allSettled`.
  5. If any send failed, throw an `AggregateError` with a message listing the failed topics.
- [x] Tests `tests/publish.test.ts`. Inject a fake `client` with a `send` that records commands.
      Cover:
  - each target shape
  - invalid payload: nothing is sent
  - an oversize payload
  - a partial failure: AggregateError, and the other topics were still sent
  - env defaults

**Files:** `packages/realtime-server/{publish.ts,tests/publish.test.ts}`.

**Acceptance criteria:** tests pass, check gates pass.

---

### Task 5: CDK constructs (`realtime-server/cdk`)

- [x] `packages/realtime-server/cdk.ts`: `Realtime` and `RealtimeLogging`, as described in "CDK Constructs". Clamp durations and throw on an unsafe `scope` (`isTopicSafeId`).
- [x] `grantPublish(fn)`:
  - `iot:Publish` on `arn:aws:iot:<region>:<account>:topic/<scope>/*`
  - env `BEESOLVE_REALTIME_ENDPOINT` and `BEESOLVE_REALTIME_SCOPE`
  - accepts a `Function` (it needs `addEnvironment`), the same signature style as auth-service's
    `grantSessionAccess`
- [x] `addToDistribution(distribution)`:
  - adds the behavior at `path`
  - throws if called twice
- [x] `RealtimeLogging`: when `createLogGroup` is true, the custom resource depends on the log group, so IoT never creates it without retention.
- [x] ADR `packages/realtime-server/docs/adr-002-iot-behind-cloudfront.md`:
  - **Context and decision:** query-string authorizer name, the minimal origin request policy,
    cookie auth on the WebSocket handshake.
  - **Alternatives considered:** default account authorizer, a custom IoT domain configuration
    with its own certificate, a token endpoint.
- [x] ADR `adr-003-topic-layout-and-policy.md`: `<scope>/<group>/<channel>`, broad Subscribe and narrow Receive, `+` subscriptions, policy chunking limits.
- [x] ADR `adr-004-pluggable-authorizer.md`: function contract, structural CDK type, dependency direction, auth-service as the first implementation.
- [x] ADR `adr-005-logging-singleton.md`: why logging is opt-in, the ERROR default, delete behavior.
- [x] Tests `tests/cdk.test.ts` with `Template.fromStack`:
  - authorizer properties
  - Lambda permission source ARN
  - the CloudFront Function code contains the authorizer name
  - origin request policy allowlists
  - publish policy resource scoped to the scope
  - env vars on the authorizer and the publisher
  - logging: role, log group retention, PassRole scoped

**Files:** `packages/realtime-server/{cdk.ts,src/logging.ts,tests/cdk.test.ts,docs/adr-002..005}`.

**Acceptance criteria:** tests pass, check gates pass.

---

### Task 6: Browser client and paho transport (`realtime-client`)

- [x] `transport.ts`. The interface uses only what the client needs:

  ```ts
  export interface RealtimeTransport {
    connect(props: { url: string; clientId: string; keepAliveSeconds: number }): Promise<void>;
    // keepAliveSeconds: client default 60, rejected below 30 (pings under 30s are billed)
    subscribe(props: { filter: string; qos: 0 | 1 }): Promise<void>;
    unsubscribe(filter: string): Promise<void>;
    disconnect(): void;
    onMessage(listener: (message: { topic: string; payload: string }) => void): void;
    onConnectionLost(listener: (error: { code: number; message: string }) => void): void;
  }
  export type RealtimeTransportFactory = () => Promise<RealtimeTransport>;
  ```

- [x] `paho.ts`: `pahoTransport()` returns a factory that does `await import("paho-mqtt")`.
  - Connect with `mqttVersion: 4`, `useSSL: true`, `cleanSession: true` and `timeout`.
  - Map paho callbacks to promises.
  - Ignore `errorCode 0` (a manual disconnect) in `onConnectionLost`.
- [x] `index.ts`, `createRealtimeClient(props)`, written as functions and closures (no classes):
  - A registry of subscriptions keyed by channel name. Multiple handlers share one MQTT
    subscription.
  - Subscriptions are synced with a 50ms debounce: subscribe to new filters, unsubscribe from
    unused ones.
  - The client connects lazily on the first subscribe. It disconnects `inactivityTimeoutMs` after
    the last unsubscribe.
  - Subscriptions use QoS 0 and keepalive is 60s. Expose `keepAliveSeconds` and `qos` as props
    and throw on a keepalive below 30.
  - The clientId is `rt-${crypto.randomUUID()}`, new for every connect attempt, so tabs never
    collide.
  - On connection lost: status `reconnecting`, then exponential backoff with full jitter (initial
    1s, cap 30s). The attempt counter resets after a connection has lasted 60s.
  - Before each attempt, check `canConnect`. If it returns false, set status `blocked` and poll
    again at the max delay.
  - After a successful connect: resubscribe everything, then emit `connected`.
  - Message routing (protocol helpers come from `@beesolve/realtime-core`):
    1. `parseTopic`, then find the channel.
    2. `JSON.parse`. A failure counts as an invalid payload.
    3. `parsePayload`, then call each handler.
    4. On a payload error, call `onInvalid` or, if none is set, `console.error`. Never throw into
       the transport.
  - Debug output through `console.debug` with a `[realtime]` prefix.
- [x] Tests `tests/client.test.ts` with a fake transport (in-memory, controllable failures) and fake timers:
  - lazy connect
  - shared subscription for two handlers on one channel
  - unsubscribe syncs
  - inactivity disconnect
  - reconnect resubscribes and emits `connected`
  - backoff grows and resets
  - `canConnect` false produces `blocked` and no connect
  - invalid payload calls `onInvalid`, and other handlers still run
  - foreign-scope topics are ignored
- [x] ADR `packages/realtime-client/docs/adr-002-transport-abstraction.md`:
  - Why paho behind an interface rather than a hand-rolled MQTT client.
  - Lazy loading (paho is about 8 KB gzipped).

**Files:** `packages/realtime-client/{index.ts,transport.ts,paho.ts,src/*.ts,tests/client.test.ts,docs/adr-002-transport-abstraction.md}`.

**Acceptance criteria:** tests pass, check gates pass, and `bun build packages/realtime-client/index.ts --target browser` doesn't include paho in the main chunk.

---

### Task 7: auth-service realtime authorizer

- [x] `src/authorize.ts`: `verify()` (already drafted in the working tree from the spike, keep or rewrite).
  - It returns `invalid`, `expired` or `valid`, uses the same `toValidSession` mapping
    (impersonation maps to the impersonated user), and never writes.
  - `SessionAuthorizer.verify({ cookieHeader })` in `sessionAuthorizer.ts`.
- [x] `realtimeAuthorizer.ts` (Lambda entry): `export const handler = createRealtimeAuthorizerHandler(authorize)`, where `authorize`:
  - checks the cookie with `SessionAuthorizer.verify`
  - allows with `userId` and `expiresAt` from the session
  - denies with a reason otherwise
- [x] Add `realtimeAuthorizer` to the zip entries in `packages/service-auth/build.ts`. Add `@beesolve/realtime-server` as a devDependency.
- [x] `cdk.ts`: a shared helper used by both `AuthGateway` and `AuthService`, exposed as `createRealtimeAuthorizer(scope, id)`.
  - It creates a `Nodejs24Function` from `dist/realtimeAuthorizer.zip` with handler
    `realtimeAuthorizer.handler`, 256 MB, a 5s timeout, and `logGroupProps`.
  - It grants `grantReadData` (read-only) on the sessions table and sets the
    `BEESOLVE_AUTH_SESSION*` env.
  - It returns `{ handler, cookies: ["__Host-SID"] }`, typed with a local structural interface.
- [x] ADR `packages/service-auth/docs/adr-015-realtime-authorizer.md`:
  - read-only verify
  - no dependency from realtime-server on auth-service
  - the rotation reconnect trade-off
  - revocation latency equals `refreshAfter`
- [x] Tests:
  - `tests/verify.test.ts`, same style as `tests/authorize.test.ts`: valid, expired, missing,
    impersonated, and that no write commands are sent
  - `tests/realtimeAuthorizer.test.ts`: the handler with a fake verify
- [x] Update `README.md` and `DOCS.md` with a realtime section. Changeset `minor` for `@beesolve/auth-service`.

**Files:** `packages/service-auth/{src/authorize.ts,sessionAuthorizer.ts,realtimeAuthorizer.ts,build.ts,cdk.ts,package.json,tests/verify.test.ts,tests/realtimeAuthorizer.test.ts,docs/adr-015-realtime-authorizer.md,README.md,DOCS.md}`, `.changeset/*.md`.

**Acceptance criteria:** tests pass, check gates pass, `bun run build` produces `dist/realtimeAuthorizer.zip`.

---

### Task 8: Sample and end-to-end verification (needs approval before deploying)

- [x] Replace `packages/samples/realtimeSpike/` with `packages/samples/realtime/` (same layout as `authEmailSimple`):
  - **CDK:** `AuthGateway`, `Realtime` with `auth.createRealtimeAuthorizer(...)`,
    `addToDistribution`, `grantPublish(site handler)`, and `RealtimeLogging` at level `INFO`
    (sample only).
  - **Shared module:** `site/src/lib/channels.ts` uses `defineChannel` from `@beesolve/realtime-core` and defines `notification` (valibot object) and
    `announcement` channels.
  - **Services:** following `.kiro/steering/sveltekit-lambda.md` "Service Instantiation Pattern",
    create the publisher in `hooks.server.ts` and expose it as `event.locals.services.realtime`.
  - **Routes:** `/realtime` page with the client, a status indicator, a message log, and buttons
    that call a `+server.ts` endpoint. The endpoint publishes to me, to broadcast, to a fake other
    user, and an invalid payload with `publish` validation bypassed (raw `IoTDataPlane` call, test
    only).
  - **UI:** graffiti components only.
  - **Cleanup:**
    - remove the `NoReservedConcurrency` aspect (the quota is now 1000)
    - remove `paho-mqtt` and `@types/paho-mqtt` from `packages/samples/package.json`
    - keep `@aws-sdk/client-iot-data-plane` only if the invalid-payload route needs it
  - Add `deploy:realtime` script and `SAMPLES_REALTIME_FRONTEND_URI` to `mise.toml.example`.
- [x] Deploy to `iot-test` (after approval) and verify in headless Chrome (chrome-devtools MCP). Record the results in this plan:
  1. sign in, connect, status `connected`
  2. receive own and broadcast messages, never the other user's
  3. invalid payload calls `onInvalid`
  4. two tabs both receive
  5. sign out: within `refreshAfter` (set it to 5m in the sample) the next message is dropped and
     the client goes `blocked`
  6. sign in again: the client reconnects and resubscribes
  7. session rotation: set auth-service `refreshInterval` low if a prop exists, otherwise wait 1h.
     Measure the reconnect gap.
  8. `AWSIotLogsV2` has retention and shows Connect, Publish-In and Publish-Out
- [x] Destroy the old `RealtimeSpike` stack after the new sample works (ask first). `IotCfSpike` stays until the user says otherwise.

**Results (deployed to `iot-test`, headless Chrome):**

1. Sign in and connect: pass. Status reached `connected`; the Connect and Subscribe events appear in IoT logs.
2. Own and broadcast messages arrive, the other user's message does not: pass. IoT logs show `AUTHORIZATION_FAILURE` on Publish-Out for the other user's topic.
3. Invalid payload calls `onInvalid`: pass.
4. Two tabs both receive: pass.
5. Sign out: pass with a deviation. The first publish after `refreshAfter` (5m after connect) was dropped. The tab then went `blocked` only when IoT closed the connection (`AUTH_ERROR`), 2 to 3.5 minutes after the first dropped message. Messages in that window are lost, and the revocation latency is `refreshAfter` plus up to about 3.5 minutes.
6. Sign in again: pass. A page load reconnects and resubscribes. A tab that was already `blocked` (signed out in another tab, `blocked` about 9 minutes after sign-out) recovered on its own without a reload: the next `canConnect` retry (30s `maxDelayMs`) found the cookie again, and the tab was `connected` and resubscribed 21s after signing in again in a second tab. Broadcast and own publishes arrived afterwards. The earlier observation (no self-recovery, `reconnect()` required) did not reproduce. Worst-case recovery is the 30s retry interval.
7. Session rotation: measured with `sessionRefreshInterval` of 1 minute (temporary, not committed). The cookie was rotated at 90s by a site request. The connection was closed at the next refresh and the client reconnected (`reconnecting` to `connected`) in about 2s. The close came about 7 minutes after connect, so the rotation reconnect is also bounded by `refreshAfter` plus the IoT close delay. The 1h default was not measured.
8. `AWSIotLogsV2`: pass. Retention is 14 days; Connect, Publish-In and Publish-Out events are present.

**Findings from the deploy:**

- `RealtimeLogging` fails on first deploy when `AWSIotLogsV2` already exists in the account (created by IoT itself, for example by an earlier stack's logging setup): CloudFormation reports "already exists". The sample deploy worked after deleting that log group by hand. The `realtime-server` docs should mention this.
- Old spike teardown: `RealtimeSpike` deleted cleanly. The Lambda@Edge companion stack in us-east-1 failed on the first attempts because of replicated functions and deleted after about 30 more minutes. Five `RealtimeSpike-*` log groups in eu-central-1 were retained.

**Files:** `packages/samples/realtime/**`, `packages/samples/{app.ts,package.json,mise.toml.example}`, `.kiro/plans/realtime.md`.

**Acceptance criteria:** all 8 checks recorded as passing (or with the observed deviation explained), check gates pass.

---

### Task 9: Documentation and changesets

- [x] Use `.kiro/skills/sync-package-docs/SKILL.md` for all three packages:
  - README: banner, install, quick start
  - A `## Cost` section in the `realtime-server` README (infrastructure is billed there). The
    `realtime-client` and `realtime-core` READMEs link to it. Contents:
    - the per-item price table from "Findings / Cost model", with the region and the date the
      prices were taken
    - the worked example (1,000 users), and how to scale it
    - the cost levers: keepalive of 30s or more (pings are free), QoS 0 subscriptions,
      `refreshAfter` (authorizer runs), and log level (INFO adds about 30%)
    - links to the AWS IoT pricing, metering-details and CloudFront pricing pages
    - a note that prices change, so treat the section as an estimate
  - `DOCS.md` with keywords covering every exported symbol
  - how-to guides:
    - `getting-started.md`: CDK, auth-service authorizer, publish, subscribe
    - `custom-authorizer.md`: a JWT example built with `createRealtimeAuthorizerHandler`
    - `channels-and-validation.md` (in `realtime-core`)
    - `delivery-semantics.md`: best effort, refetch on `connected`, revocation latency, rotation
      reconnect
    - `logging.md`
    - `limits.md`: 50 channels per tab, 128 KB, 8 levels, groups per policy, 32 authorizers per
      account
- [x] Changesets for `@beesolve/realtime-core`, `@beesolve/realtime-client` and `@beesolve/realtime-server` (new, `0.0.0`, minor).

**Files:** `packages/realtime-core/{README.md,DOCS.md,docs/how-to/*}`, `packages/realtime-client/{README.md,DOCS.md,docs/how-to/*}`, `packages/realtime-server/{README.md,DOCS.md,docs/how-to/*}`, `.changeset/*.md`.

**Acceptance criteria:** check gates pass; every exported symbol appears in its `DOCS.md` keywords.

---

### Task 10: Reserve package names and finish

- [x] Follow `.kiro/skills/publish-placeholder-package/SKILL.md` for all three packages. This needs the user's npm access, so stop and hand the exact steps to the user.
- [x] Final run: `bun run build`, `bun run check`, `bun run type-check`, `bun test`.
- [x] Update this plan's `Status`.

**Files:** `.kiro/plans/realtime.md`.

**Acceptance criteria:** all check gates pass and the user has confirmed the placeholders are published.

---

## Findings From Spikes

Spikes ran in `iot-test` (eu-central-1).

- `IotCfSpike`: a static page, code kept outside this repo.
- `RealtimeSpike`: kit-on-lambda 2.0.1 with auth-service, code in
  `packages/samples/realtimeSpike/`.

### Transport and authorization

- **Behavior and origin policy.**
  - A CloudFront `/mqtt` behavior pointing at the `iot:Data-ATS` endpoint passes WebSocket
    upgrades.
  - A minimal origin request policy is enough: cookie allowlist, the four `Sec-WebSocket-*`
    headers, and the `x-amz-customauthorizer-name` query string.
- **Authorizer name.** `x-amz-*` custom origin headers are rejected by CloudFront at synth time,
  so a viewer-request CloudFront Function sets the query string instead.
- **Cookie.** The HttpOnly cookie reaches the authorizer in `protocolData.http.headers.cookie`.
  `document.cookie` stayed empty.
- **Connect without a session.** The socket closes in about 240ms without a CONNACK. paho reports
  `errorCode 8`, the same as a network drop.
- **Refresh is lazy.** IoT re-runs the authorizer only on the first message after
  `refreshAfterInSeconds`, with the original handshake headers. That message is delayed by about
  1s.
- **Revocation.** After sign-out the refresh denied, the message was dropped (logged as a
  Publish-Out failure), and IoT closed the socket about 20s later. paho reported `errorCode 8`.
- **Valid refresh.** A refresh with a still-valid session kept both tabs connected and delivering.
- **Isolation.**
  - `<scope>/+/<channel>` delivered the own and broadcast messages and blocked the other user's.
  - The Receive policy enforces this. Subscribe to a foreign topic is acknowledged but delivers
    nothing.
- **Ids.** auth-service userIds are base64url (43 characters), so they are safe in topics.
  `principalId` must be alphanumeric.

### Publish

- **Publish path.** The publisher in the SvelteKit Lambda reaches the browser in about 50ms.
- **Endpoint.** An `AwsCustomResource` with `describeEndpoint` provides the endpoint, usable as an
  origin domain.

### Logging

- **v2 logging.** `setV2LoggingOptions` through an `AwsCustomResource` works.
- **Log group.** `AWSIotLogsV2` is created by IoT with no retention.
- **Default event overrides.** Checked in a fresh account (iot-test2):
  - before any call, `GetV2LoggingOptions` returns `NotConfiguredException`
  - the first `setV2LoggingOptions` adds the AWS defaults `Connection.AuthNError` and `Ping` as
    `DISABLED`
  - `eventConfigurations` merges per event: passing `[]` or a partial list never removes the
    defaults
  - rejected handshakes are still logged as `Connect` failures with `AUTHORIZATION_FAILURE`
- **Log group creation.** IoT creates `AWSIotLogsV2` only when it writes the first log, so a
  construct that creates it first (with retention) has no race.
- **Disabling.** `disableAllLogs` keeps the role ARN and the overrides. A deleted role is harmless
  while logging stays disabled.

### Validation and bundle size

- Validation with Standard Schema and valibot infers types and lists all issues.
- valibot plus the channel code is about 1.3 KB gzipped. paho is about 8 KB gzipped.

### Account gotchas

- **Concurrency.** A new account has a Lambda concurrency limit of 10, so reserved concurrency
  fails the deploy. The quota was raised to 1000.
- **us-east-1 bootstrap.** auth-service's `edgeBodyHash` is Lambda@Edge, so us-east-1 must be
  bootstrapped.

### Cost model

eu-central-1 list prices, from the AWS Pricing API.

| Item              | Price                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| IoT connectivity  | $0.096 per million connection-minutes                                                                                                                              |
| IoT messaging     | $1.20 per million messages (first 1B), metered in 5 KB increments. A publish counts once inbound and once per delivered connection. Pings at 30s or more are free. |
| Lambda authorizer | Runs on connect and on each refresh while traffic flows, plus one DynamoDB GetItem                                                                                 |
| CloudFront        | 1 request per connection, plus data out for frames                                                                                                                 |
| IoT logs          | CloudWatch ingestion, about 400 B per event at INFO                                                                                                                |

Example: 1,000 users, each connected 8h a day for 22 days, receiving 20 personal and 10 broadcast
messages a day, with QoS 0:

| Item                    | Monthly cost               |
| ----------------------- | -------------------------- |
| Connectivity            | 10.6M minutes, about $1.01 |
| Messages                | 1.1M, about $1.32          |
| Authorizer and DynamoDB | about $0.15                |
| CloudFront              | about $0.10                |
| Logs at ERROR           | about $0                   |
| **Total**               | **about $2.60**            |

Cost scales linearly with users. At INFO logging, add roughly 30%.

## Future Work (out of scope)

- **Session continuity on rotation.** A lineage-aware `verify()` that accepts a just-rotated sid
  when a newer session with the same `sessionId` exists. This removes the hourly reconnect.
- **Parameterized channels.** For example `orders/<orderId>` with a per-resource authorization
  callback.
- **Client-to-server publish.** It would need `iot:Publish` in the client policy and a rule or
  Lambda consumer.
- **Offline delivery.** Persistent sessions (`cleanSession: false`) or a "missed messages" API.
- **Presence and connection events.** `$aws/events/presence/*` with lifecycle rules.
- **More bindings.** A React hook or Svelte store wrapper around `subscribe`.
- **Swappable transport.** A paho replacement behind the same `RealtimeTransport`.
