# @beesolve/image-optimizer-local

Serve images from a folder on your machine through a deployed `@beesolve/image-optimizer` dev stack. The optimizer runs in AWS, so you see the real resize and re-encode result for files that are not in the S3 bucket.

> [!WARNING]
> **Pre-1.0 - unstable API.** This package is `0.x` and under active
> development. Breaking changes can land in any `0.x` release without a major
> version bump. Pin an exact version and review the changelog before upgrading.
> Once the API stabilizes and the package reaches `1.0.0`, it follows semantic
> versioning and this notice is removed.

> Development only. Set the `localImages` prop of `ImageOptimizer` on a development stack, never on production.

## Installation

```bash
npx @beesolve/image-optimizer-local serve --stack MyDevStack --folder ./public
```

(or `bunx @beesolve/image-optimizer-local ...`, or add it as a dev dependency and use the `image-optimizer-local` binary)

## Usage

The stack needs `localImages: {}` on its `ImageOptimizer`, see [Test images from your machine](https://github.com/BeeSolve/packages/blob/main/packages/image-optimizer/docs/how-to/test-local-images.md). The command prints a base URL. Use it as `baseUrl` of `generateUrl`. The key `assets/photos/cat.jpg` is read from `<folder>/assets/photos/cat.jpg`. Only `jpg`, `jpeg`, `png`, `webp` and `gif` files are served.

| Option              | Description                                                           |
| ------------------- | --------------------------------------------------------------------- |
| `--stack <name>`    | CloudFormation stack with the `localImages` prop (required)           |
| `--folder <dir>`    | Folder that plays the role of the bucket root (required)              |
| `--profile <name>`  | AWS profile                                                           |
| `--region <name>`   | AWS region of the stack                                               |
| `--concurrency <n>` | Files staged at the same time, default 4                              |
| `--rotate`          | Create a new session id, the old URLs stop working                    |
| `--force`           | Start although another client seems to serve the session (killed run) |

The CLI authenticates to AWS IoT Core with your own AWS credentials (SigV4 over WebSocket), no secret is stored in AWS. The credentials need the policy that `ImageOptimizer.grantClient(grantee)` creates. For every request the CLI writes an ack object, stages the file in the staging bucket of the stack and writes a reply. Nothing is written while it is idle. Stop it with Ctrl+C, which removes its instance marker.

The session id is kept in `~/.config/beesolve/image-optimizer-local.json` (mode 0600), one per stack. Anyone who knows the session id and the distribution URL can make the CLI read files of the folder through the optimizer, so treat the base URL like a development secret and use `--rotate` after sharing it.

See [DOCS.md](./DOCS.md) for the how-to guide.
