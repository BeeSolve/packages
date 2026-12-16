# @beesolve/image-optimizer-local

Serve images from a folder on your machine through a deployed `@beesolve/image-optimizer` dev stack. The optimizer runs in AWS, so you see the real resize and re-encode result for files that are not in the S3 bucket.

> Development only. Set the `localImages` prop of `ImageOptimizer` on a development stack, never on production.

## Usage

```bash
npx @beesolve/image-optimizer-local serve --stack MyDevStack --folder ./public
```

The command prints a base URL. Use it as `baseUrl` of `generateUrl`, the key `assets/photos/cat.jpg` is read from `<folder>/assets/photos/cat.jpg`.

| Option              | Description                                                           |
| ------------------- | --------------------------------------------------------------------- |
| `--stack <name>`    | CloudFormation stack with the `localImages` prop (required)           |
| `--folder <dir>`    | Folder that plays the role of the bucket root (required)              |
| `--profile <name>`  | AWS profile                                                           |
| `--region <name>`   | AWS region of the stack                                               |
| `--concurrency <n>` | Files staged at the same time, default 4                              |
| `--rotate`          | Create a new session id, the old URLs stop working                    |
| `--force`           | Start although another client seems to serve the session (killed run) |

The CLI authenticates to AWS IoT Core with your own AWS credentials. Full documentation follows with the how-to guide.
