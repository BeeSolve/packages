# How to: Serve a folder of images through a dev stack

> Full working example: https://github.com/BeeSolve/packages/tree/main/packages/samples/imageOptimizer

## Prerequisites

- A development stack where `ImageOptimizer` has `localImages: {}` (never production). The stack setup, the IAM policy and the troubleshooting table are in the guide [Test images from your machine](https://github.com/BeeSolve/packages/blob/main/packages/image-optimizer/docs/how-to/test-local-images.md) of `@beesolve/image-optimizer`.
- AWS credentials with the policy of `optimizer.grantClient(grantee)`. Any credentials the AWS SDK default chain finds work (environment, profile, SSO).

## Steps

### 1. Start the CLI

```sh
npx @beesolve/image-optimizer-local serve --stack MyDevStack --folder ./public --profile dev
```

The CLI reads the stack output `LocalImages` (found by its description `Settings of the image optimizer local client`), connects to AWS IoT Core and prints the base URL:

```text
Base URL:  https://d111111abcdef8.cloudfront.net/_local/mfrggzdfmztwq2lknnwg65dfno
Connected. Waiting for requests. Ctrl+C to stop.
```

### 2. Use the base URL

```ts
import { generateUrl } from "@beesolve/image-optimizer";

const url = generateUrl({
  baseUrl: "https://d111111abcdef8.cloudfront.net/_local/mfrggzdfmztwq2lknnwg65dfno",
  assetsPathPrefix: "assets",
  path: "photos/cat.jpg",
  mutations: [{ width: 800, fit: "max" }],
});
```

`./public/assets/photos/cat.jpg` is the file behind it. The image is resized and re-encoded by the dev variant of the image optimizer Lambda in AWS. Edit the file and reload the page, responses are `no-store`.

### 3. Stop, rotate or recover

- Ctrl+C removes the instance marker and disconnects. Requests then answer 503 after about 2 seconds.
- `--rotate` creates a new session id. Old URLs answer 503.
- After a killed run the CLI refuses to start with a message about another client. Start it with `--force`.

## Notes

- Only `jpg`, `jpeg`, `png`, `webp` and `gif` are served. Paths outside `--folder` answer 404.
- The CLI hashes a file once per modification time and size. A staged copy is reused for 20 hours, the staging bucket removes objects after one day.
- Keep the base URL private, it is the only thing that selects your CLI.
