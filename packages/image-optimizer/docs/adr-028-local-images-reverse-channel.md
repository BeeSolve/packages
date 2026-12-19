# ADR-028: Local images through a reverse channel over AWS IoT Core

## Status

Accepted

## Context

A developer who builds a page often has the images only as files on their machine. To see them through the image optimizer (real resize, re-encode and format negotiation) they must upload each file to the source bucket first. The goal is a development mode where a deployed stack answers requests from a folder on the developer's machine, with no secret to manage and no cost while nobody uses it.

The optimizer needs real bytes of the original (range reads for sniffing, full reads for decoding), runs on Bun in AWS, and cannot open a connection to a laptop. The laptop has to open the connection, so the channel is a reverse channel: the laptop subscribes, the Lambda publishes.

Constraints from AWS (checked in the [IoT Core quotas](https://docs.aws.amazon.com/general/latest/gr/iot-core.html)): an MQTT payload is at most 128 KB, a WebSocket connection lives at most 24 hours, one client ID may connect once per second, a connection may publish 100 messages per second. Image bytes cannot travel over MQTT.

## Decision

Add an opt-in `localImages` prop to `ImageOptimizer` and a new package `@beesolve/image-optimizer-local` with a CLI.

- With `localImages`, the construct uses a separate entry point, the dev variant of the image optimizer Lambda (it runs in AWS, not on the laptop). It serves `/_local/<session>/<key>` from the local client of that session and everything else like the production Lambda. The production entry point `dist/handler/handler.js` contains no IoT code. The dev variant lives in its own directory `dist/localHandler/` because `BunFunction` ships the whole directory of its entry point, and the native module is copied there when it is built.
- The Lambda publishes a request `{ version, id, path, max, exp }` (QoS 1) to the topic `<scope>/<session>/req` with `PublishCommand` over HTTPS. The field is named `version`, because the type declaration bundler renames a property called `v` when the valibot types are inlined.
- The CLI subscribes over a SigV4 presigned WebSocket with the developer's own AWS credentials. For every request it first writes a small ack object `ack/<session>/<id>` to the staging bucket, then resolves the file in the folder, hashes it, stages it as `blobs/<sha256>` when missing, and writes the reply `res/<session>/<id>.json`.
- The Lambda polls the ack for about 2 seconds (no ack: 503), then polls the reply until its own deadline of `exp` (no reply: 504). The client does not compare `exp` to its own clock, because it is set by the Lambda clock. It drops a request that waited more than 30 seconds for a free slot. The Lambda reads the bytes from `blobs/<sha256>` with the same S3 source the production code uses. Responses are `Cache-Control: no-store`.
- The staging bucket is private, encrypted, TLS only and expires all objects after one day. The Lambda needs `iot:Publish` on `topic/<scope>/*`, `s3:GetObject` on `blobs/*`, `res/*`, `ack/*` and `s3:ListBucket` (without it a missing key answers 403 instead of 404). It has no write access to the staging bucket and none to the source bucket.
- `ImageOptimizer.grantClient(grantee)` grants the CLI its permissions: `iot:Connect` on `client/image-local-*`, `iot:Subscribe` and `iot:Receive` on the scope topics, `s3:PutObject` on `blobs/*`, `res/*`, `ack/*`, `instance/*`, `s3:GetObject` on `blobs/*` and `instance/*`, `s3:DeleteObject` on `instance/*`, `s3:ListBucket`, and `cloudformation:DescribeStacks` on the stack.
- The CLI refuses to start twice for one session. It writes an instance marker `instance/<session>.json` once at start and deletes it on exit, `--force` overrides a marker left by a killed run. Nothing is written periodically while the CLI is idle.
- The stack output `LocalImages` (JSON with `scope`, `region`, `iotEndpoint`, `bucket`, `baseUrl`) is the only thing the CLI reads, so the developer passes just the stack name.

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
    L->>S: Poll reply until the request timeout (else 504)
    L->>S: Read blobs/sha256
    L-->>V: Resized image, Cache-Control no-store
```

## Rationale

### 1. Why the ack replaces a heartbeat

The first design had the CLI write a session object every 30 seconds so the Lambda could tell whether a client was alive before publishing. That costs S3 writes the whole time the CLI runs, and it is stale by up to 30 seconds. The ack answers the real question (is someone listening to this request now) at the moment it matters, and nothing is written while the CLI is idle. The cost is up to 2 seconds of waiting before a 503, only when no client is connected.

### 2. Reply path

| Option                                                                      | Latency                                                                                                     | Complexity                                                                                          | Idle cost                                        | Verdict                                                                                         |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Lambda subscribes over MQTT (WSS, SigV4) and waits for a reply topic        | Connect plus subscribe per invocation, roughly 150 to 400 ms, or a connection that must survive freeze/thaw | MQTT client in the Lambda, per-request response topic, subscribe-before-publish ordering            | none                                             | Rejected. Most code, worst cold path, and the bytes still need S3 because of the 128 KB limit.  |
| Lambda `iot:Publish` (HTTPS), client replies via S3 object, Lambda polls S3 | Publish about 40 to 95 ms (measured), poll granularity 50 to 250 ms                                         | Reuses the S3 access the Lambda already has. No MQTT in the Lambda.                                 | none                                             | **Chosen.**                                                                                     |
| AppSync Events API (WebSocket)                                              | Similar to IoT                                                                                              | New service, auth mode to configure, the Lambda still needs a subscription or polling for the reply | none (pay per operation)                         | Rejected. Same shape as IoT with more to set up.                                                |
| API Gateway WebSocket                                                       | Similar                                                                                                     | Needs a connection id registry (DynamoDB or S3) to push from Lambda to the right client             | none (pay per message and connection minute)     | Rejected. Needs state that IoT gives for free with topics.                                      |
| No push. Client polls an S3 `requests/` prefix once a second                | 0 to 1 s extra                                                                                              | Simplest, no IoT at all                                                                             | about $0.0014/hour of polling while the CLI runs | Fallback if IoT turns out to be a problem. Not chosen because push is faster and needs no poll. |

### 3. Authentication

| Option                                                                          | Secret to create                                                          | Always-billed resource                                                                  | Notes                                                                                                                                   |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| IoT custom authorizer (Lambda, token)                                           | Token, hash must reach the stack (env var or SSM)                         | Authorizer Lambda is pay-per-use, but the verifier needs storage and a deploy to rotate | Needs a secret and a registration step. Documented as a fallback, not implemented.                                                      |
| Cognito identity pool                                                           | None for the developer, but unauthenticated identities let anyone connect | User pool or identity pool per stack                                                    | Rejected. Weaker than IAM and more resources.                                                                                           |
| IoT X.509 certificate generated by the CLI (`CreateKeysAndCertificate`, policy) | Private key on disk                                                       | Certificate and Thing objects persist, need cleanup                                     | Rejected. Leaves state in the account.                                                                                                  |
| CLI generates a random secret, the stack stores only a hash                     | Yes                                                                       | Env var or SSM String (free)                                                            | Rejected. The hash must exist before the first connect, so it needs a deploy or an out-of-band write, to solve what IAM already solves. |
| **SigV4 WebSocket with the developer's AWS credentials**                        | **None**                                                                  | **None**                                                                                | **Chosen.** The credentials the developer already uses (SSO, profile, env). Short lived, revocable, auditable in CloudTrail.            |

IAM-authenticated connections need no IoT policy, certificate or thing. The spike confirmed it: connect, subscribe and receive worked with IAM only, and `aws iot list-things` stayed empty. One detail matters: the session token must be appended to the query string after signing. With the token inside the signature the server closes the connection at once and gives no error. The CLI presigns again on every reconnect, which also covers the 24 hour WebSocket limit and expiring SSO tokens.

### 4. How requests reach a session

A path prefix on the existing dev distribution: `https://<distribution>/_local/<session>/assets/photos/cat.jpg?w=400`. The apps keep using `generateUrl` and set `baseUrl` to `https://<distribution>/_local/<session>`, so there is no SDK change. The folder plays the role of the bucket root, so the key shape is the same as in production. One extra behavior `/_local/*` reuses the image origin, the cache policy and the CloudFront Function. Only `jpg`, `jpeg`, `png`, `webp` and `gif` are served.

### 5. Why a separate package and a separate Lambda entry

`@beesolve/image-optimizer` has no runtime dependencies and `generateUrl` must stay browser safe. The CLI needs `mqtt`, AWS SDK clients and Node file APIs, so it is its own package. The shared message protocol lives in `src/localProtocol.ts` of the optimizer (export `@beesolve/image-optimizer/local`) so the Lambda and the CLI cannot drift. The production Lambda artifact does not contain the dev code, and the construct adds a `cdk synth` warning while `localImages` is set.

### 6. No caching of local results

Every response is `no-store`, so CloudFront and browsers show an edited file on the next load. Freshness of intermediates comes from the content hash in their key. Derivatives of local files are written to the normal intermediate bucket, content addressed, and live for `intermediateRetentionDays`.

## Security analysis

| Threat                                      | Control                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unauthorized client on the session topic    | Needs valid AWS credentials with the client policy. No shared secret exists.                                                                                                                                                                                |
| Reading arbitrary files from the laptop     | The CLI resolves with `realpath` and requires the result inside the real folder, an extension allowlist, regular files only, no directory listing. Rejected paths reply `missing`, so existence outside the folder does not leak.                           |
| SSRF                                        | Neither side fetches a URL from a message. Staging keys come from validated ids and hashes.                                                                                                                                                                 |
| Session id guessing                         | 128 bits (26 base32 characters). An unknown session costs one IoT publish and ends in a 503 after the ack wait. That is bounded by the IoT publish rate and the Lambda concurrency. Set `reservedConcurrentExecutions` on stacks open to untrusted viewers. |
| Leaked session id                           | Exposes the images of that folder while the CLI runs. `--rotate` and stopping the CLI end it.                                                                                                                                                               |
| Signed URL restriction on `/_local/*`       | Not applied. The `/_local/*` behavior is unsigned even when the prefix behaviors require `trustedKeyGroups`, so the session id is the only secret. Documented in the how-to.                                                                                |
| Isolation between principals in one account | Every principal with the client policy can subscribe to any session topic. Sessions isolate workflows, not people. Teams that need isolation scope the `topicfilter` and `topic` ARNs to their own session.                                                 |
| Dev code in production                      | Opt-in prop, separate entry point, synth warning, no write access of the Lambda to the source bucket.                                                                                                                                                       |
| Data at rest                                | Staging bucket private, encrypted, TLS only, one day expiry.                                                                                                                                                                                                |

The IAM actions in `grantClient` come from the AWS documentation and the spike. They have not been narrowed or confirmed as a minimal set, because the spike ran with an administrator role and `sts:AssumeRole` on itself was denied. Verifying them with a restricted principal is open.

## Measured latency

Spike in `us-east-1`, from a sandbox in the same region (Bun 1.4.5, mqtt.js over WebSocket):

| Step                                             | Measured                            |
| ------------------------------------------------ | ----------------------------------- |
| WebSocket connect (SigV4)                        | 384 ms                              |
| Subscribe                                        | 28 ms                               |
| `PublishCommand` call (HTTPS)                    | 38 to 95 ms (first 95 ms)           |
| Publish start to message received by the CLI     | 86 to 160 ms, typically about 95 ms |
| 8 of 8 published messages delivered              | yes                                 |
| End-to-end S3 round trip (ack, blob, reply poll) | **not measured**                    |

The S3 PUT and poll timings were not measured. The sum depends on the poll steps (50, 100, 150, 250 ms). The measured end-to-end time of the finished feature on a deployed stack is still open.

## Cost

The IoT connection is billed at $0.08 per 1,000,000 connection-minutes, about $0.0000048 per hour. Each request is one 5 KB message unit, a few S3 requests and one Lambda invocation (responses are not cached). For one developer, 8 hours a day on 20 days with about 5,000 uncached requests, the estimate is about $0.25 to $0.50 per month. While the CLI is stopped nothing is billed beyond the storage of the staging bucket, which expires objects after one day. The stack has no Secrets Manager secret, KMS key, authorizer, thing, certificate or NAT gateway.

## Consequences

- Developers see the real optimizer output for local files, with one command and their own credentials.
- Every uncached page load round-trips to the laptop. The CLI keeps hashes by (real path, modification time, size) and reuses a staged blob for 20 hours, so a reload with unchanged files uploads nothing.
- The Lambda needs `s3:ListBucket` on the staging bucket, so does the CLI.
- A stack with `localImages` is not a production stack. The synth warning is the only guard, there is no check of the bucket's removal policy.
- Large files (tens of MB) count their upload time against `requestTimeout`.
- The deploy verification of this feature is a manual workflow (`.github/workflows/image-optimizer-local-integration.yml`, `workflow_dispatch`). It has not been run at the time of writing. Unit and message-level tests cover the protocol, the handler and the CLI, but the routing of range reads to staged blobs, the CloudFormation lookup and the instance marker against S3 are only exercised by that workflow.

## Alternatives Considered

### Polling an S3 requests prefix from the CLI

Simplest and no IoT, but 0 to 1 second extra latency and a constant request stream while the CLI runs. Kept as the fallback if IoT is a problem.

### A heartbeat object

Rejected for the ack, see Rationale 1.

## References

- [AWS IoT Core quotas](https://docs.aws.amazon.com/general/latest/gr/iot-core.html)
- [`docs/how-to/test-local-images.md`](./how-to/test-local-images.md)
- `.kiro/plans/image-optimizer-local-images.md`
