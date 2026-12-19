# How to: Test images from your machine on a deployed stack

Use this while a page is under development and its images are still files on your machine. The optimizer keeps running in AWS, so you see the real resize and re-encode result, and you do not upload each file to the source bucket first.

> Development only. `localImages` adds a dev variant of the image optimizer Lambda and a public `/_local/*` behavior to the distribution. Never set it on a production stack. `cdk synth` prints a warning while it is set.

> Full working example: https://github.com/BeeSolve/packages/tree/main/packages/samples/imageOptimizer (deploy it with `-c localImages=true`)

## Prerequisites

- A development stack with `ImageOptimizer` (see [Getting Started](./getting-started.md))
- AWS credentials on your machine that have the policy below (your usual deployment credentials with enough rights also work)
- Node.js or Bun to run the CLI

## Steps

### 1. Turn on `localImages` for the development stack

```ts
const optimizer = new ImageOptimizer(this, "ImageOptimizer", {
  bucket: source,
  distribution,
  localImages: {},
});
```

`localImages` takes two optional props: `scope` (first segment of the IoT topics, default `image-local`) and `requestTimeout` (time the CLI has to stage one file, default 10 seconds, whole seconds, below `timeout`).

The construct then adds:

- the dev variant of the image optimizer Lambda, which runs in AWS and serves the `/_local/*` behavior in addition to the normal pipeline (the normal Lambda code is not changed, the dev variant is a separate entry point),
- a staging bucket where the CLI puts the files you request (objects expire after one day),
- a stack output with the settings of the local client (the output description is `Settings of the image optimizer local client`).

To keep the production stack free of it, switch the prop on with a context flag, as the sample does:

```ts
...(this.node.tryGetContext("localImages") === "true" ? { localImages: {} } : {}),
```

```sh
cdk deploy -c localImages=true
```

### 2. Run the CLI

```sh
npx @beesolve/image-optimizer-local serve --stack MyDevStack --folder ./public
```

`--folder` plays the role of the source bucket root. The CLI prints the base URL and waits:

```text
Image optimizer local session
  Folder:    /home/me/project/public
  Base URL:  https://d111111abcdef8.cloudfront.net/_local/mfrggzdfmztwq2lknnwg65dfno
Connected. Waiting for requests. Ctrl+C to stop.
```

The CLI reads the stack output with your credentials, connects to AWS IoT Core and answers requests. It remembers one session id per stack in `~/.config/beesolve/image-optimizer-local.json` (mode 0600). `--rotate` creates a new session id and the old URLs stop working. `--profile` and `--region` select the credentials and the region of the stack, `--concurrency` sets how many files are staged at once (default 4).

### 3. Use the base URL in your app

Use the printed URL as `baseUrl` of `generateUrl`. The key `assets/photos/cat.jpg` is read from `<folder>/assets/photos/cat.jpg`.

```ts
import { generateUrl } from "@beesolve/image-optimizer";

const url = generateUrl({
  baseUrl: process.env.IMAGE_BASE_URL, // https://<distribution>/_local/<session> in development
  assetsPathPrefix: "assets",
  path: "photos/cat.jpg",
  mutations: [{ width: 400, fit: "max" }],
});
```

Only `jpg`, `jpeg`, `png`, `webp` and `gif` files are served. Responses carry `Cache-Control: no-store`, so CloudFront and browsers do not keep an old version of a file you edit. Files above `maxSourceBytes` answer 422 like any other original. Paths that leave the folder (for example through `..` or a symbolic link to another folder) answer 404.

## IAM policy of the developer

`localImages` creates the policy for you: `optimizer.grantClient(grantee)` adds it to a role or a user in the stack. People who deploy through an admin role can attach the same statements by hand. `<region>`, `<account>` and `<stack>` identify the stack, `<bucket>` is the staging bucket (`bucket` in the stack output) and `image-local` is the `scope` prop.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "iot:Connect",
      "Resource": "arn:aws:iot:<region>:<account>:client/image-local-*"
    },
    {
      "Effect": "Allow",
      "Action": "iot:Subscribe",
      "Resource": "arn:aws:iot:<region>:<account>:topicfilter/image-local/*/req"
    },
    {
      "Effect": "Allow",
      "Action": "iot:Receive",
      "Resource": "arn:aws:iot:<region>:<account>:topic/image-local/*/req"
    },
    {
      "Effect": "Allow",
      "Action": "s3:PutObject",
      "Resource": [
        "arn:aws:s3:::<bucket>/blobs/*",
        "arn:aws:s3:::<bucket>/res/*",
        "arn:aws:s3:::<bucket>/ack/*",
        "arn:aws:s3:::<bucket>/instance/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::<bucket>/instance/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::<bucket>/blobs/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::<bucket>"
    },
    {
      "Effect": "Allow",
      "Action": "cloudformation:DescribeStacks",
      "Resource": "arn:aws:cloudformation:<region>:<account>:stack/<stack>/*"
    }
  ]
}
```

No IoT policy, certificate or thing is needed, because IAM-authenticated WebSocket connections are authorized by the IAM policy alone. `s3:ListBucket` lets the CLI see that a staged blob is missing (HEAD answers 404 instead of 403). This is the set `grantClient` grants today. It has not been verified as the minimal set with a restricted principal, because the spike ran with an administrator role.

### A scoped session

To give a script or a colleague access to this one stack only, put the policy on a role and assume the role:

```ts
const role = new Role(this, "LocalImagesClient", {
  assumedBy: new AccountPrincipal(this.account),
});
optimizer.grantClient(role);
```

```sh
aws sts assume-role --role-arn <role arn> --role-session-name image-local
```

Every principal with the client policy can subscribe to any session topic of the scope, so sessions isolate workflows, not people. To isolate a person, replace the `*` in the `topicfilter` and `topic` ARNs of the policy with that person's session id.

Export the three returned values as `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`, or put the role in a profile with `role_arn` and `source_profile` and pass `--profile`. The CLI presigns the IoT WebSocket URL again on every reconnect, so short sessions work until they expire.

## How a request travels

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

Image bytes never travel over MQTT. The CLI answers every request with an ack object first, then hashes the file, uploads it to `blobs/<sha256>` when it is not there yet and writes the reply. The Lambda reads the blob and runs the normal pipeline. The same file is staged once, later requests with other widths reuse it. [ADR-028](https://github.com/BeeSolve/packages/blob/main/packages/image-optimizer/docs/adr-028-local-images-reverse-channel.md) has the reasoning.

## Troubleshooting

| Status                                          | Meaning                                                                                                                                                                | What to do                                                                                                                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 503 `Local image client is not connected`       | The Lambda published the request and no ack object appeared within about 2 seconds. The CLI is not running, runs for another stack or session, or lost its connection. | Start the CLI (the message shows the command). Check that the base URL has the session id the CLI printed, and that you did not run with `--rotate` after copying the URL. |
| 504 `Local image client did not answer in time` | The CLI acknowledged the request but did not write the reply before `requestTimeout`. A large file, a slow upload or a blocked disk.                                   | Raise `localImages.requestTimeout` together with `timeout`, or lower `--concurrency` when many files are requested at once.                                                |
| 422                                             | The file is larger than `maxSourceBytes`.                                                                                                                              | Use a smaller file or raise the prop.                                                                                                                                      |
| 404                                             | The file is missing, has an unsupported extension, or is outside the folder.                                                                                           | Check the path relative to `--folder`.                                                                                                                                     |
| 502                                             | The CLI failed while staging the file, the message names the cause.                                                                                                    | Read the CLI output.                                                                                                                                                       |

The CLI refuses to start when another CLI serves the same session (it writes an instance marker to the staging bucket once at start and deletes it on exit). After a killed run, start it with `--force`. On exit the CLI deletes the marker only when it still holds its own instance id, so the exit of the first client does not remove the marker of a client started with `--force`. Two clients that start at the same moment can both pass the check, because the marker is written without a condition.

If `iot:Connect` is denied, the CLI exits at start with the AWS error. Check that the principal has the policy above, and that the stack region matches `--region`.

## Cost

Nothing runs while the CLI is stopped, and nothing is billed beyond the storage of the staging bucket (objects expire after one day). Charges while it is running:

- AWS IoT Core connection: $0.08 per 1,000,000 connection-minutes, about $0.0000048 per hour.
- One IoT message per uncached request, plus a few S3 requests for the ack, reply and blob.
- The Lambda invocation of every uncached request. Responses are `no-store`, so every request invokes it.

For one developer, working 8 hours a day on 20 days a month with about 5,000 uncached requests, expect about $0.25 to $0.50 per month. Nothing is written while the CLI is idle.

`/_local/*` is always public. It does not get the signed URL restriction (`trustedKeyGroups`) that the prefix behaviors get, so on a distribution with signed URLs the session id is the only secret. Anyone who sees one local image URL (page source, CloudFront logs) can read the whole served folder until you run the CLI with `--rotate` or stop it. Do not serve a folder with private content.

An unknown or guessed session id costs one IoT publish per request and fails with 503 after the ack timeout. That is bounded by the Lambda concurrency of the stack. Set `reservedConcurrentExecutions` if the distribution is reachable by people you do not trust, and remove `localImages` when you are done.

## Fallback: custom authorizer

The CLI authenticates with your own AWS credentials, so no secret is stored in AWS. If your policy does not allow developers to call IoT with their credentials, an IoT custom authorizer (a Lambda that validates a token) could replace the SigV4 signature. This is not implemented. It needs a secret and a registration step, which the IAM approach avoids.
