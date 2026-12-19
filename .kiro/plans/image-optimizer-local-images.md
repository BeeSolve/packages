# Image Optimizer: serve local images through the deployed optimizer (`@beesolve/image-optimizer`, new `@beesolve/image-optimizer-local`)

## Status: In progress (protocol, dev variant Lambda and CDK prop implemented, CLI and docs pending). Revisions: per-request ack instead of a heartbeat, IoT cost corrected, the extra Lambda is called the dev variant of the image optimizer Lambda.

## Problem Statement

A developer wants to see local images (a folder on their machine, not in the S3 bucket) processed by the image optimizer that is deployed in AWS, with no upload step and no manual setup.

The deployed Lambda cannot reach the laptop, so the laptop opens an outbound connection to AWS IoT Core and the Lambda asks it for the original when needed ("reverse channel", option 3 of the discussion). The result must be:

- Automated: one CDK prop on the dev stack and one CLI command. The developer never invents or pastes a secret.
- Secure: the folder is scoped to one session, traversal and escaping symlinks are rejected, nothing is fetched from client-supplied URLs, sessions expire.
- Zero idle cost: no Secrets Manager, no authorizer Lambda, no always-on resource. Only S3 storage (lifecycle expired) and pay-per-use calls while the CLI runs.
- Dev only. Production stacks never contain it unless someone sets the prop.

## Current state (verified in the code, 2026-12)

- `packages/image-optimizer/src/handler.ts`: builds `config`, `source = createBunImageSource({ bucket })`, `store = createBunIntermediateStore(...)`, then `handleRequest({ request, config, source, store, native })`. Streaming Function URL handler wrapped by `keptActiveStreaming`.
- `src/source.ts`: `ImageSource` has `stat`, `readRange`, `read`, `stream`. `src/pipeline.ts` calls `stat` first (line 123), then `readRange` for sniffing (line 177), then `read` or `stream`. `maxSourceBytes` is checked against `stat.size` (line 136), so the client can report the size and skip the upload.
- `src/handleRequest.ts`: `pathToKey` already rejects `.`, `..`, empty segments and encoded slashes, and only serves keys under an assets prefix. `pendingKey` is `undefined` when `PENDING_SCAN_PREFIXES` is empty.
- `src/intermediates.ts`: intermediate key is `v1/<sourceKey>/<etag>/<bucket>`, so a new etag never reads an old intermediate. A content hash as etag is therefore correct.
- `cdk.ts`: `ImageOptimizer` creates the Lambda (`BunFunction`, entrypoint `handler/handler.js`), a Function URL (`AWS_IAM`, `RESPONSE_STREAM`) with CloudFront OAC, the edge function, one cache policy, and per prefix behaviors `/<prefix>/*.<ext>`. `build.ts` bundles `handler/handler.js` and `edge/function.js` into `dist/`.
- `packages/realtime-server/cdk.ts` and `publish.ts`: precedent for IoT in this repo. Endpoint via `AwsCustomResource` (`iot:DescribeEndpoint`, `iot:Data-ATS`), publish via `@aws-sdk/client-iot-data-plane` (`PublishCommand`, 128 KB limit), IAM grant `iot:Publish` on `arn:aws:iot:<region>:<account>:topic/<scope>/*`. It uses a custom authorizer for browsers. We do not need that here.
- `packages/aws-env-loader`: precedent for a published CLI (`bin` in `package.json`, resolves CloudFormation outputs).
- Conventions: ADRs in `packages/<name>/docs/adr-NNN-*.md` (image-optimizer is at ADR-027, next is 028), `.kiro/steering/*.md` (minimal implementation, ADR format, 0.x versioning), changesets in `.changeset/`, plans in `.kiro/plans/`, tests run on built `dist` (`docs/adr-001`), per package process (`docs/adr-003`).

## AWS facts used (from [IoT Core quotas](https://docs.aws.amazon.com/general/latest/gr/iot-core.html), checked now)

- MQTT payload max 128 KB, topic max 256 bytes and 7 slashes. A request message is below 1 KB.
- WebSocket connection lifetime 24 h, so the CLI must reconnect.
- 1 CONNECT per second per client ID, 100 publishes per second per connection, 512 KB/s throughput per connection. Image bytes never travel over MQTT, so only the 100 publishes/s per connection matters (a page with hundreds of images is queued on the client).
- QoS 1 messages to a connected subscriber are redelivered until acked. Non-persistent sessions queue nothing while the client is offline.
- Inbound publish 2,000 to 20,000 per second per account depending on region. Not a constraint.
- Billing: connection minutes, per message (5 KB units), and nothing while no client is connected.

## Decisions

### 1. Reply path: Lambda publishes over HTTPS, the client answers through S3, the Lambda polls S3

Compared:

| Option                                                                      | Latency                                                                                                     | Complexity                                                                                          | Idle cost                                        | Verdict                                                                                                                         |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Lambda subscribes over MQTT (WSS, SigV4) and waits for a reply topic        | Connect plus subscribe per invocation, roughly 150 to 400 ms, or a connection that must survive freeze/thaw | MQTT client in the Lambda, per-request response topic, subscribe-before-publish ordering            | none                                             | Rejected. Most code, worst cold path, and the bytes still need S3 because of the 128 KB limit.                                  |
| Lambda `iot:Publish` (HTTPS), client replies via S3 object, Lambda polls S3 | Publish about 30 to 80 ms, poll granularity 50 to 250 ms                                                    | Reuses the S3 access the Lambda already has. No MQTT in the Lambda.                                 | none                                             | **Chosen.**                                                                                                                     |
| AppSync Events API (WebSocket)                                              | Similar to IoT                                                                                              | New service, auth mode to configure, the Lambda still needs a subscription or polling for the reply | none (pay per operation)                         | Rejected. Same shape as IoT with more to set up.                                                                                |
| API Gateway WebSocket                                                       | Similar                                                                                                     | Needs connection id registry (DynamoDB or S3) to push from Lambda to the right client               | none (pay per message and connection minute)     | Rejected. Needs state IoT gives for free with topics.                                                                           |
| No push. Client polls an S3 `requests/` prefix once a second                | 0 to 1 s extra                                                                                              | Simplest, no IoT at all                                                                             | about $0.0014/hour of polling while the CLI runs | Documented fallback if IoT turns out to be a problem. Not chosen because the user chose the reverse channel and push is faster. |

The Lambda publishes with `PublishCommand` from `@aws-sdk/client-iot-data-plane` (already in the catalog, used by realtime-server). MQTT 5 request/response (response topic, correlation data) is not needed because the reply goes through S3.

Reply sequence per request:

1. Lambda publishes `{version:1,id,path,max,exp}` to `image-local/<session>/req` (QoS 1). It reads no session object first. An unknown session costs one publish, which is bounded by the IoT publish rate and billed as one message unit.
2. The client writes the ack object `ack/<session>/<id>` as soon as it receives the message. The Lambda polls the ack for about 2 s. No ack answers 503 `Local image client is not connected...`. Nothing is written while the client is idle.
3. Client resolves the file, hashes it, makes sure `blobs/<sha256>` exists in the staging bucket (HEAD, PUT only when missing or older than 20 h), then PUTs `res/<session>/<id>.json` with the result.
4. Lambda polls `res/<session>/<id>.json` (50 ms, then 100, 150, 250 ms steps) until `exp`. On success it reads the bytes from `blobs/<sha256>` with a normal `createBunImageSource({ bucket: staging })`, so `readRange`, `read` and `stream` keep exact S3 semantics and nothing is copied into memory twice.
5. No reply before `exp` answers 504 `Local image client did not answer in time`.

Content addressed blobs mean a page reload with unchanged files uploads nothing, and the etag is the content hash.

### Request flow

```mermaid
sequenceDiagram
    participant V as Viewer
    participant L as Dev variant of the image optimizer Lambda (AWS)
    participant I as AWS IoT Core
    participant C as Local client (laptop)
    participant S as Staging bucket (S3)
    V->>L: GET /_local/session/assets/cat.jpg?w=400
    L->>I: Publish image-local/session/req (QoS 1)
    I->>C: Request {version, id, path, max, exp}
    C->>S: PUT ack/session/id
    L->>S: Poll ack (about 2 s, else 503)
    C->>S: PUT blobs/sha256 (when missing)
    C->>S: PUT res/session/id.json
    L->>S: Poll reply until exp (else 504)
    L->>S: Read blobs/sha256
    L-->>V: Resized image, Cache-Control no-store
```

### 2. Authentication: the developer's own AWS credentials, plus a CLI-generated session id. No secret is stored in AWS.

Compared:

| Option                                                                             | Secret to create                                                         | Always-billed resource                                                                  | Notes                                                                                                                                                   |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IoT custom authorizer (Lambda, token)                                              | Token, hash must reach the stack (env var or SSM)                        | Authorizer Lambda is pay-per-use, but the verifier needs storage and a deploy to rotate | Needs a secret and a registration step. Rejected.                                                                                                       |
| Cognito identity pool                                                              | None for the dev, but unauthenticated identities mean anyone can connect | User pool or identity pool per stack                                                    | Rejected. Weaker than IAM and more resources.                                                                                                           |
| IoT X.509 certificate generated by CLI (`CreateKeysAndCertificate`, policy attach) | Private key on disk                                                      | Certificate and Thing objects persist, need cleanup                                     | Rejected. Leaves state in the account.                                                                                                                  |
| CLI generates a random secret, stack stores only a hash                            | Yes                                                                      | Env var or SSM String (free)                                                            | The hash must exist before first connect, so it needs a deploy or an out-of-band write. Rejected: it adds a step to solve a problem IAM already solves. |
| **SigV4 WebSocket with the developer's AWS credentials**                           | **None**                                                                 | **None**                                                                                | **Chosen.** The same credentials the developer already uses to deploy (SSO, profile, env). Short lived, revocable, auditable in CloudTrail.             |

How it works:

- The CLI resolves credentials with `fromNodeProviderChain()` (`@aws-sdk/credential-providers`, already in the catalog), presigns `wss://<iot-endpoint>/mqtt` for service `iotdevicegateway` with `@smithy/signature-v4`, and connects with `mqtt` (mqtt.js, works on Node and Bun). On every reconnect it presigns again with fresh credentials, which also handles the 24 h WebSocket limit and expiring SSO tokens.
- IAM policy needed by the developer principal (also exposed as `localImages.grantClient(grantee)` so a role or user in the stack can receive it, and documented as JSON for people who deploy through an admin role):
  - `iot:Connect` on `client/image-local-*`
  - `iot:Subscribe` on `topicfilter/image-local/*/req`
  - `iot:Receive` on `topic/image-local/*/req`
  - `s3:PutObject` on `blobs/*`, `res/*`, `ack/*`, `instance/*`, `s3:GetObject` on `blobs/*` (HEAD) and `instance/*`, `s3:DeleteObject` on `instance/*`, `s3:ListBucket` on the staging bucket
  - `cloudformation:DescribeStacks` on the stack
- IAM-authenticated WebSocket connections need no IoT policy or certificate, only the IAM policy (verify in the spike, see risk R1).
- The session id is generated by the CLI, not chosen by the developer: 128 random bits, lowercase base32 (26 characters), stored in `~/.config/beesolve/image-optimizer-local.json` (mode 0600), keyed by stack name, so it is stable across runs. The developer does not have to change app config on every start. `--rotate` creates a new one. It is not committed and works from a clean checkout because it is created on first run.
- The session id is a bearer capability for viewers: whoever has the URL can see images of that folder while the CLI runs, exactly like a public CDN URL in a dev page. It is high entropy, stops working when the CLI exits, and only exposes image files under the folder. It is not an identity for connecting to IoT, IAM is.

### 3. How requests reach a session: a path prefix on the existing dev distribution

- Session URL base: `https://<dev-distribution-domain>/_local/<session>`. Apps keep using `generateUrl({ baseUrl, assetsPathPrefix: "assets", path })` and set `baseUrl` to that value, so the URL becomes `https://<domain>/_local/<session>/assets/photos/cat.jpg?w=400`. No SDK change. The CLI prints the exact `baseUrl` and a one-line env example.
- The key for the local folder is the part after the session: `assets/photos/cat.jpg` is looked up as `<folder>/assets/photos/cat.jpg`, so the folder plays the role of the bucket root (same key shape as production, so the URL logic cannot drift). `--folder ./public` for a `public/assets/...` layout.
- CDK: with `localImages` set, `ImageOptimizer` adds one behavior `/_local/*` on `props.distribution` using the existing image origin, the existing `imageCachePolicy` and the existing `edgeFunction`. The CloudFront Function already canonicalizes the query and rejects traversal, and needs no change (it does not look at the prefix). Because behaviors are matched by path pattern, extensions are not split at the edge here. The dev handler answers 404 for non-image extensions.
- Dev Lambda (`src/localHandler.ts`): checks `^/_local/([a-z2-7]{26})(/.*)$`, rewrites the request URL to the remainder, and calls the unchanged `handleRequest` with a source bound to that session. Requests without the prefix are served as today from the real source bucket, so a dev stack keeps working for normal images.

### 4. Caching in dev: never cache local results

- The local handler replaces `Cache-Control` of every response with `no-store`. The existing cache policy has `minTtl` 0 so CloudFront honors it, and browsers do not keep stale copies. No new cache policy, no invalidation, no cache key change.
- Freshness comes from the content hash: changing a file changes the etag, so intermediates (`v1/<key>/<etag>/<bucket>`) are never stale. Unchanged files hit the existing intermediate bucket.
- Cost of this choice: every page load round-trips to the laptop. The client caches hashes by `(path, mtimeMs, size)` and skips uploads for known blobs, so a reload is one MQTT message, one HEAD and one small PUT per image.

### 5. CDK shape: one optional prop on `ImageOptimizer`, a separate Lambda entry, nothing in the production bundle

Chosen over a separate construct because the Function URL, OAC, edge function and cache policy would otherwise be copied.

- `ImageOptimizerProps.localImages?: ImageOptimizerLocalImages` with `{ scope?: string (default "image-local"), requestTimeout?: Duration (default 10 s, must be below `timeout`) }`. Documented as development only.
- When set: entrypoint becomes `handler/localHandler.js` (a separate esbuild/bun output built by `build.ts`, so `handler/handler.js` stays free of IoT code and the new dependency), the staging bucket and environment variables are created, the `/_local/*` behavior is added, and `Annotations.addWarningV2("@beesolve/image-optimizer:local-images", "...development only...")` is attached so `cdk synth` shows the warning.
- Staging bucket: new `Bucket` (`BLOCK_ALL`, `S3_MANAGED`, `enforceSSL`, `DESTROY` with `autoDeleteObjects`), lifecycle expiration 1 day for all objects and `abortIncompleteMultipartUploadAfter` 1 day. Same shape as the intermediate bucket.
- Lambda IAM (dev variant of the image optimizer Lambda, it runs in AWS): `iot:Publish` on `topic/<scope>/*`, `s3:GetObject` on `blobs/*`, `res/*`, `ack/*`, `s3:ListBucket`. No write permission in the staging bucket.
- IoT data endpoint: `AwsCustomResource` for `iot:DescribeEndpoint` exactly as `realtime-server/cdk.ts` does (copy the pattern, do not depend on realtime-server). It runs on deploy only.
- Outputs for the CLI: one `CfnOutput` `ImageOptimizerLocalImages` with JSON `{ scope, region, iotEndpoint, bucket, baseUrl: "https://<distribution-domain>/_local" }`. The CLI reads it with `DescribeStacks`, so the developer passes only the stack name.
- `grantClient(grantee: IGrantable)` on the `ImageOptimizer` instance (public method, only valid when `localImages` is set, throws otherwise).
- Production safety: the prop is off by default, adds a synth warning, the production Lambda artifact does not contain the code, and the dev Lambda role has no write access to the source bucket. An extra guard `localImages` throws when `props.bucket` is a `Bucket` with `RemovalPolicy.RETAIN` is deliberately not added (see open question Q3).

### 6. CLI: new package `@beesolve/image-optimizer-local`

- Why a separate package: `@beesolve/image-optimizer` has no runtime dependencies and `generateUrl` must stay browser safe. The CLI needs `mqtt`, `@aws-sdk/*`, and Node file APIs. `aws-env-loader` is the precedent for a bin package.
- Run: `bunx @beesolve/image-optimizer-local serve --stack MyDevStack --folder ./public` or `npx` (built for Node, shebang `#!/usr/bin/env node`, Bun also runs it). Options: `--profile`, `--region`, `--concurrency` (default 4), `--rotate`, `--force` (take over a session that looks alive).
- Output on start (all that the developer must read):

```
Image optimizer local session
  Folder:    /Users/me/app/public
  Base URL:  https://d1234.cloudfront.net/_local/k3j2...
  Use it:    generateUrl({ baseUrl: "https://d1234.cloudfront.net/_local/k3j2...", assetsPathPrefix: "assets", path: "photos/cat.jpg", mutations: [...] })
Connected. Waiting for requests. Ctrl+C to stop.
GET assets/photos/cat.jpg  1.2 MB  sha 3fa2..  uploaded  180 ms
GET assets/missing.jpg     404
```

- Lifecycle: writes the instance marker `instance/<session>.json` `{ instance, folderLabel (basename only) }` once on start and deletes it on exit (SIGINT, SIGTERM), never periodically. A second CLI for the same session refuses unless `--force`. Reconnects with exponential backoff (1 s up to 30 s) and a fresh presigned URL.
- Request handling: parse and validate the message with Valibot (`v === 1`, id 32 hex chars, path <= 1024 chars, `exp` in the future, else drop silently). Resolve with `realpath(join(folder, path))` and require `startsWith(realFolder + sep)`; reject absolute paths, NUL bytes, `..` segments, directories, non-regular files, extensions outside `jpg|jpeg|png|webp|gif`. Symlinks are followed only when the real target stays inside the real folder. Concurrency limit (default 4, queue the rest, drop requests whose `exp` passed). Never performs an HTTP fetch of any URL from a message.
- Replies (`res/<session>/<id>.json`): `{ "status": "ok", "etag": "<sha256 hex>", "size": n, "contentType": "image/jpeg" }`, or `{ "status": "missing" }`, `{ "status": "too_large", "size": n }`, `{ "status": "error", "message": "..." }`. A file above the request's `max` is never uploaded.

### 7. Message protocol (single source of truth in `packages/image-optimizer/src/localProtocol.ts`)

The only new shared file, imported by the local Lambda handler and by the CLI (two runtimes). Exported from `@beesolve/image-optimizer/local` (new `exports` entry), the CLI depends on `@beesolve/image-optimizer` with `workspace:^`.

Topic: `<scope>/<session>/req`, for example `image-local/k3j2.../req`. Session and scope are validated with the same `[a-z0-9-]` rules before use in topics (no `/`, `+`, `#`).

Request (published by the Lambda, QoS 1, below 1 KB):

```json
{
  "v": 1,
  "id": "9f3c0a...(32 hex)",
  "path": "assets/photos/cat.jpg",
  "max": 52428800,
  "exp": 1766000012345
}
```

Reply object (written by the client at `res/<session>/<id>.json`, `Content-Type: application/json`): see section 6. Staged bytes: `blobs/<sha256 hex>` with the real content type.

Ack object `ack/<session>/<id>`: empty, written by the client for every request. Instance marker `instance/<session>.json`: `{ "instance": "<uuid>", "folder": "public" }`, read only by the client. The request field is named `version` (not `v`) because the bundled type declarations rename a property called `v`.

### 8. Failure modes

| Case                                              | Behavior                                                                                                                                                                                                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CLI not running or crashed                        | No ack within 2 s: 503 with a message naming the fix (`run bunx @beesolve/image-optimizer-local serve`).                                                                                                                                               |
| CLI running but slow or reconnecting              | Lambda waits until `requestTimeout` (default 10 s, below the Lambda timeout of 30 s and the CloudFront origin read timeout of timeout + 5 s), then 504. `no-store` so the next load retries.                                                           |
| File missing                                      | Reply `missing`, source returns `undefined` from `stat`, existing 404 path.                                                                                                                                                                            |
| File larger than `maxSourceBytes` (default 50 MB) | Client replies `too_large` and uploads nothing, the existing 422 message is returned.                                                                                                                                                                  |
| Large allowed file (tens of MB)                   | The whole file is staged once (content addressed), the Lambda then uses real S3 range reads for sniffing. Upload time counts against `requestTimeout`; the CLI logs progress and the docs say to raise `requestTimeout` and `timeout` for big sources. |
| 50 images at once                                 | 50 Lambda invocations, 50 messages, the client runs 4 at a time and drops expired ones. Replies already queued beyond `exp` are not started.                                                                                                           |
| Reconnect                                         | mqtt.js reconnect with a fresh SigV4 URL, resubscribe on `connect`. Messages sent while disconnected are lost and answered with 504.                                                                                                                   |
| Duplicate delivery (QoS 1)                        | The reply key is `res/<session>/<id>.json`, so a second run overwrites with the same result.                                                                                                                                                           |
| Garbage or oversize message                       | Dropped by the client schema check.                                                                                                                                                                                                                    |
| Two CLIs for one session                          | Second one refuses without `--force`.                                                                                                                                                                                                                  |
| Non-image or unsupported extension                | 404 from the local handler, no publish.                                                                                                                                                                                                                |

### 9. Idle cost and security analysis

Idle cost (CLI not running, stack deployed): staging bucket empty after 1 day (S3 storage cents), CloudFront and Lambda pay per request, IoT Core charges only connections and messages, the endpoint custom resource runs at deploy. No Secrets Manager, KMS key, authorizer, Thing, certificate, NAT, or reserved capacity. While running: one connection at $0.08 per 1,000,000 connection-minutes (about $0.0000048/hour), each request is one 5 KB message unit, one HEAD, one or two PUTs, a few GETs. Estimate per developer: about $0.25 to $0.50/month for 8 h/day, 20 days, around 5,000 uncached requests. Nothing is billed beyond staging S3 storage while the CLI is stopped.

Threats and controls:

- Unauthorized client connecting to the session topic: needs valid AWS credentials with the IoT policy above. No shared secret exists.
- Reading arbitrary files: client-side `realpath` containment, extension allowlist, regular files only, no directory listing, Lambda `pathToKey` already blocks traversal and the client does not trust it.
- SSRF: neither side fetches a URL taken from a message. Staging keys are derived from validated ids and hashes, the client never receives a URL.
- Session id guessing: 128 bits. An unknown session costs one IoT publish (no S3 read first), bounded by the IoT publish rate, and gets a 503 after the ack wait.
- Leaked session id: exposes the images in that folder while the CLI runs. Rotation (`--rotate`) and exit end it. Documented.
- Cross-session isolation inside one account: all principals with the client policy can subscribe to any session topic. Sessions isolate workflows, not principals. Teams that need isolation scope `topicfilter` and `topic` ARNs to their own session id (documented in how-to).
- Dev code in production: separate Lambda entry, opt-in prop, synth warning, no write access to the source bucket.
- Data at rest: staging bucket encrypted, TLS only, private, 1 day expiry. Intermediates written to the existing intermediate bucket are content addressed derivatives of local files and live for `intermediateRetentionDays` (default 180). Open question Q2.

## Types and schemas (sketch)

```ts
// packages/image-optimizer/src/localProtocol.ts
export const localRequestSchema = v.object({
  v: v.literal(1),
  id: v.pipe(v.string(), v.regex(/^[0-9a-f]{32}$/)),
  path: v.pipe(v.string(), v.maxLength(1024)),
  max: v.pipe(v.number(), v.integer(), v.minValue(1)),
  exp: v.pipe(v.number(), v.integer()),
});
export const localReplySchema = v.variant("status", [
  v.object({
    status: v.literal("ok"),
    etag: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
    size: v.number(),
    contentType: v.string(),
  }),
  v.object({ status: v.literal("missing") }),
  v.object({ status: v.literal("too_large"), size: v.number() }),
  v.object({ status: v.literal("error"), message: v.string() }),
]);
export const sessionPattern = /^[a-z2-7]{26}$/;
export const requestTopic = (props: { scope: string; session: string }) =>
  `${props.scope}/${props.session}/req`;
export const replyKey = (props: { session: string; id: string }) =>
  `res/${props.session}/${props.id}.json`;
export const blobKey = (etag: string) => `blobs/${etag}`;
export const ackKey = (props: { session: string; id: string }) =>
  `ack/${props.session}/${props.id}`;
export const instanceKey = (session: string) => `instance/${session}.json`;
```

## Execution Instructions

This plan is executed by a main session that spawns one subagent per task. After each task, the user reviews changes and signals "continue" to proceed.

**Check gates** (run after every task):

1. `bun run check` (oxfmt + oxlint)
2. `bun run type-check` (tsc per workspace package)
3. `bun test` (build first, then per package, see `docs/adr-001` and `docs/adr-003`)

**Rules for subagents:**

- Each task must be self-contained, no commits, follow `.kiro/steering/` (minimal implementation: one new source file only where two runtimes share it, no seams that exist only for tests).
- Use `workspace:^` for intra-monorepo dependencies and `catalog:` for shared external ones, add new catalog entries (`mqtt`, `@smithy/signature-v4`, `@aws-crypto/sha256-js` if needed) to the root `package.json` `workspaces.catalog`. Run `bun install` and `bun run recalculate-dependencies`.
- `@beesolve/image-optimizer` is `0.5.1`, so the change is a `minor` changeset. The new package starts at `0.0.0` with a changeset for `0.1.0`, README with the pre-1.0 banner (`.kiro/steering/versioning.md`), `DOCS.md` and `docs/adr-001-motivation.md` (`.kiro/steering/adrs.md`, see `docs/adding-a-package.md` and the `add-package` skill).
- No em dashes in documentation.

## Tasks

### Task 1: Spike and verify the two AWS assumptions (no repo changes except a short notes file)

- [ ] In a scratch script (not committed), connect `mqtt` to `wss://<endpoint>/mqtt` with a SigV4 presigned URL from `fromNodeProviderChain()` and `@smithy/signature-v4` (service `iotdevicegateway`, region from the stack). Confirm: no IoT policy attachment is needed for IAM principals, how the session token must be appended (known IoT quirk: `X-Amz-Security-Token` appended to the URL after signing, not part of the signature), that subscribe to `image-local/<id>/req` works, and that a `PublishCommand` from the Bun Lambda runtime reaches it.
- [ ] Measure round trip: publish, client PUT of a 1 MB blob and reply, Lambda poll. Record numbers in the ADR of Task 8.
- [ ] If the spike fails on IAM auth, fall back to R1 below before continuing.

**Acceptance criteria:** notes with the exact connect URL recipe, the IAM actions that were enough, and measured latency, added to the ADR draft.

---

### Task 2: Protocol and local source in `@beesolve/image-optimizer`

- [ ] Add `packages/image-optimizer/src/localProtocol.ts` (see sketch). Export it as `./local` in `package.json` `exports`, add the build entry in `build.ts` and keep `files` unchanged.
- [ ] Add `createLocalImageSource` in `packages/image-optimizer/src/source.ts` (below the existing exports, no new file). Props: `{ session, scope, bucket, requestTimeout, publish, now }` where `publish` is the real `PublishCommand` call made in `localHandler.ts` (pass it as a plain function argument, no injected client class). `stat(key)`: read the session object, publish the request, poll the reply object, return `{ etag, size, contentType }` or `undefined` for `missing`, throw typed errors for `not_connected` (503) and `timeout` (504), remember `key -> etag`. `readRange`, `read`, `stream` delegate to `createBunImageSource({ bucket })` using `blobKey(etag)`.
- [ ] Extend `ImageOptimizerConfig` handling: add optional env vars in `src/environment.ts` and `src/config.ts` (`LOCAL_STAGING_BUCKET`, `LOCAL_SCOPE`, `LOCAL_IOT_ENDPOINT`, `LOCAL_REQUEST_TIMEOUT_SECONDS`), parsed only by the local handler through a second small schema so the production `parseConfig` is unchanged.
- [ ] Tests in `packages/image-optimizer/tests/localSource.test.ts` using real in-process S3 and IoT stand-ins is not possible, so test the pure pieces and the real flow against the contract: protocol schemas accept and reject payloads (bad id, huge path, wrong `v`), `stat` maps each reply status to the right result or error, timeout and "not connected" behave with a fake clock, `readRange` is routed to the staged blob key. Use the style of `tests/fakes.ts` for the S3 side (an in-memory object map behind the same functions the source calls).

**Files:** `packages/image-optimizer/src/localProtocol.ts`, `src/source.ts`, `src/environment.ts`, `src/config.ts`, `package.json`, `build.ts`, `tests/localSource.test.ts`.

**Acceptance criteria:** `bun test` in `packages/image-optimizer` passes, `src/handler.ts` and `src/config.ts` production behavior is unchanged (existing tests pass untouched).

---

### Task 3: Local Lambda entry

- [ ] Add `packages/image-optimizer/src/localHandler.ts` modeled on `src/handler.ts`: same `Bun.Image.backend`, `parseConfig`, store and native setup, plus the local config. For each request: match `^/_local/([a-z2-7]{26})(/.*)$`, rewrite URL, build the local source for that session, call `handleRequest`, then replace `Cache-Control` with `no-store` (rebuild `Response` with new headers, keep the stream). Requests not under `/_local/` use the production bucket source unchanged. Non-image extension under `/_local/`: 404 `Not Found` without touching IoT or S3.
- [ ] Map typed errors to responses with `textResponse`: 503 `Local image client is not connected. Run: bunx @beesolve/image-optimizer-local serve --stack <stack> --folder <dir>`, 504 `Local image client did not answer in time`.
- [ ] Add the bundle to `build.ts` as a second Lambda output `handler/localHandler.js` with the same settings as `handler/handler.js` and with `@aws-sdk/client-iot-data-plane` bundled. Add `@aws-sdk/client-iot-data-plane` to `devDependencies` (`catalog:`). Confirm `dist/handler/handler.js` contains no `iot` string (assert in the test below).
- [ ] Tests in `packages/image-optimizer/tests/localHandler.test.ts` (`handleRequest` style from `tests/handleRequest.test.ts`): prefix rewrite, `no-store`, 503/504 mapping, non-image extension 404, prefix not matching falls back. Plus a test that reads the built `dist/handler/handler.js` and asserts it does not contain the IoT client.

**Files:** `packages/image-optimizer/src/localHandler.ts`, `build.ts`, `package.json`, `tests/localHandler.test.ts`.

**Acceptance criteria:** `bun test` in `packages/image-optimizer` passes, built production bundle is free of local code.

---

### Task 4: CDK `localImages` prop

- [ ] In `packages/image-optimizer/cdk.ts` add `ImageOptimizerLocalImages`, `ImageOptimizerProps.localImages`, validation (`requestTimeout` at least 1 s and below `timeout`, `scope` matches `^[a-z0-9-]{1,32}$`), the staging bucket, the endpoint custom resource (copy from `packages/realtime-server/cdk.ts` lines 88 to 104), Lambda entry switch, env vars, IAM (`iot:Publish`, S3 read), `/_local/*` behavior, `CfnOutput`, `Annotations.addWarningV2`, and `grantClient`.
- [ ] Keep the code in the existing `ImageOptimizer` constructor with a small private helper in the same file below the exports, per `.kiro/steering/minimal-implementation.md`.
- [ ] Tests in `packages/image-optimizer/tests/cdk.test.ts` (existing style: `Template.fromStack`, built `dist/cdk.js`): without `localImages` the template has no IoT permission, no `/_local/*` behavior, no extra bucket and the Lambda entrypoint is unchanged. With it: staging bucket with 1 day lifecycle and `BlockPublicAccess`, Lambda role has `iot:Publish` on `topic/image-local/*` only and no `s3:Put*` on the source bucket, `/_local/*` behavior uses the image cache policy and the edge function, output exists, validation errors thrown, warning annotation present, `grantClient` policy contents.

**Files:** `packages/image-optimizer/cdk.ts`, `packages/image-optimizer/tests/cdk.test.ts`.

**Acceptance criteria:** `bun test` in `packages/image-optimizer` passes.

---

### Task 5: New package `@beesolve/image-optimizer-local` (CLI core)

- [ ] `bun run add-package image-optimizer-local` (see `docs/adding-a-package.md`), then add `bin`, dependencies (`@beesolve/image-optimizer` `workspace:^`, `mqtt`, `@aws-sdk/credential-providers`, `@aws-sdk/client-cloudformation`, `@aws-sdk/client-s3`, `@smithy/signature-v4`, `valibot`), and a bunup entry for the CLI with a Node shebang (follow `packages/aws-env-loader/package.json` and its bunup entry).
- [ ] `src/cli.ts`: argument parsing (`serve`, `--stack`, `--folder`, `--profile`, `--region`, `--concurrency`, `--rotate`, `--force`), config discovery from the CloudFormation output, session file in `~/.config/beesolve/image-optimizer-local.json` (create with mode 0600, generate 16 random bytes encoded as base32 lowercase), output as in section 6.
- [ ] `src/serve.ts`: MQTT connection with SigV4 presign and reconnect (fresh URL per attempt), subscribe, ack per request, instance marker (written at start, deleted on graceful exit), request pipeline (validate, resolve, hash with streaming `sha256` and cache by `(path, mtimeMs, size)`, HEAD blob, PUT when missing or older than 20 h, PUT reply), concurrency limit and expiry drop.
- [ ] `src/resolve.ts`: `resolveLocalPath({ folder, path })` returning the real file path or a `missing` / `rejected` result (this is the security core and has the most tests). It is a pure function over the file system, so it is exercised with real temporary directories, no mocks.
- [ ] Tests (`packages/image-optimizer-local/tests/`): `resolve.test.ts` with temp directories: plain file, nested file, `..`, encoded `..`, absolute path, NUL byte, symlink inside folder (allowed), symlink to outside (rejected), directory, non-image extension, case variants of extensions. `serve.test.ts` runs the request handler with an in-memory S3 stand-in (object map) and asserts reply JSON for ok, missing, too_large, expired request dropped, invalid message dropped, blob reused on second call (no second PUT), blob re-uploaded when older than 20 h.

**Files:** `packages/image-optimizer-local/package.json`, `index.ts`, `src/cli.ts`, `src/serve.ts`, `src/resolve.ts`, `tests/*.test.ts`, `bunup.config.ts`, `dependencies.json`, root `package.json` catalog.

**Acceptance criteria:** `bun test` in the package passes, `bun run build` produces the executable, `node dist/cli.js --help` prints usage.

---

### Task 6: Message-level integration test without AWS

- [ ] Add `packages/image-optimizer-local/tests/roundtrip.test.ts`. A real in-process MQTT broker is heavy, so the contract is tested end to end with the real functions on both sides and fake transports: the Lambda side `createLocalImageSource` publish function writes into an in-memory topic that calls the CLI request handler, which writes into the same in-memory object map the source polls. Asserts: `stat` returns the hash etag and size of a real fixture from `packages/image-optimizer/tests/fixtures`, `read` returns identical bytes, `handleRequest` returns a resized WebP for `/assets/cat.jpg?w=100`, a changed file produces a new etag and a different intermediate key, a missing client produces 503 after the ack wait.
- [ ] Optional workflow `.github/workflows/image-optimizer-local-integration.yml` modeled on `file-storage-integration.yml` (deploys the sample dev stack, runs the CLI against a fixture folder, requests an image through CloudFront, destroys, and uses `integ-cleanup.sh`). Mark it manual (`workflow_dispatch`) in v1. Keep it behind the open question Q5.

**Acceptance criteria:** roundtrip test passes in `bun test` of the new package. Integration workflow is added only if the user approves Q5.

---

### Task 7: Sample stack and docs

- [ ] `packages/samples/imageOptimizer/stack.ts`: add `localImages: {}` behind an explicit context flag (`-c localImages=true`) so the sample can still be deployed without it. Print the output in the stack docs.
- [ ] `packages/image-optimizer/docs/how-to/test-local-images.md` (what to deploy, what to run, what to put in the app, the IAM policy JSON, troubleshooting for 503 and 504), link from `packages/image-optimizer/DOCS.md` and `README.md`.
- [ ] `packages/image-optimizer-local/README.md`, `DOCS.md` (Keywords line and canonical-docs blockquote required by `docs/adding-a-package.md`), `docs/how-to/serve-a-folder.md`.
- [ ] `packages/image-optimizer/docs/adr-028-local-images-reverse-channel.md` (format from `.kiro/steering/adrs.md`): decision, the five-way comparison tables above, measured latency from Task 1, security analysis. `packages/image-optimizer-local/docs/adr-001-motivation.md`.
- [ ] Changesets: `minor` for `@beesolve/image-optimizer`, new package `minor`. Update `.github/workflows` only if Q5 is approved.

**Acceptance criteria:** `bun run check`, `bun run type-check`, `bun test`, and `bun run build` pass. Docs contain no em dashes.

---

### Task 8: Final verification

- [ ] Run all check gates. Run one manual deploy of the sample dev stack (`-c localImages=true`), run the CLI on `packages/image-optimizer/tests/fixtures`, request `/_local/<session>/assets/<fixture>?w=300` through CloudFront in a browser and with `curl`, change the file and confirm new bytes, stop the CLI and confirm the 503, destroy the stack and confirm no leftover resources (bucket, endpoint custom resource, log groups).
- [ ] Record outcome and measurements in the plan status and ADR-028.

## Phasing

1. Task 1 (spike). Stop here if R1 materializes and revisit auth.
2. Tasks 2 to 4: deployable server side (Lambda, CDK). Can be exercised with a hand-written script that plays the client.
3. Tasks 5 and 6: the CLI and the contract test.
4. Tasks 7 and 8: docs, sample, verification. Tasks 5 and 2 to 4 are independent after the protocol file exists and can run in parallel.

## Risks and open questions

Risks:

- R1: IAM-authenticated WebSocket may behave differently than expected (token placement, policy). Spike in Task 1 confirmed IAM auth works without an IoT policy, with the token appended after signing. Fallback: IoT custom authorizer with a per-session token whose hash is written by the CLI to the staging bucket (the authorizer Lambda reads it, no secret in the stack, no Secrets Manager, still pay per use). More code, same cost profile.
- R2: IoT HTTP publish from the Bun Lambda runtime with the AWS SDK adds bundle size to the local Lambda only. Acceptable, measured in Task 1.
- R3: Hash of very large files delays the first request (about 0.2 to 0.5 s per 100 MB). Cached by mtime and size afterward.
- R4: Developer SSO session expiry mid-run. The CLI re-resolves credentials on each reconnect and prints a clear message when resolution fails.
- R5: `requestTimeout` below real upload time on a slow uplink gives 504 on the first load of a big file. Mitigated by content addressed blobs (second load is instant) and documentation.
- R6: All principals with the client policy can read all sessions. Documented, scoping recipe provided.

Open questions for the user:

- Q1: Is it acceptable that the developer's AWS credentials, not a generated secret, authenticate the CLI? It removes every secret and every stored verifier, but requires the developer to have AWS credentials with the policy (they already need credentials to deploy). If you need people without AWS credentials, R1 fallback applies.
- Q2: Should local derivatives be written to the shared intermediate bucket (faster repeated loads, retained for `intermediateRetentionDays`), or kept out (a no-op store for `/_local/` requests, slower, nothing persisted)? The plan keeps them, content addressed.
- Q3: Should `localImages` refuse to synth in a stack that also contains a production-looking bucket (for example `RemovalPolicy.RETAIN`), or is the synth warning enough?
- Q4: v1 serves images only (jpg, jpeg, png, webp, gif). Should passthrough of other files (svg, pdf) be added?
- Q5: Do you want the manual integration workflow in this change?
- Q6: `@beesolve/file-storage` is out of scope for v1. It uploads through presigned URLs and multipart and has no read path the optimizer uses. Local-first flows there are a separate design.

## Future Work (out of scope)

- Conditional requests (ETag and `max-age` in dev instead of `no-store`).
- `--env-file` to write the base URL into `.env.local`.
- Watch mode that pre-stages changed files.
- Local file serving for other packages (`file-storage`).
- Shared multi-developer sessions with per-user topic scoping helper.
