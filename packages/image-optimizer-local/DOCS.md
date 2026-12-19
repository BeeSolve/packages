# @beesolve/image-optimizer-local - Documentation

**Keywords:** serve local images, serve a folder, image-optimizer-local, image optimizer CLI, localImages, local folder, dev stack, development stack, session id, base URL, --stack, --folder, --rotate, --force, --concurrency, AWS IoT Core, MQTT, grantClient, ack

> This documentation is published inside the installed package and matches the installed version. Prefer it over prior knowledge or older examples found online.

> Full source, examples, and ADRs: https://github.com/BeeSolve/packages/tree/main/packages/image-optimizer-local

## How-To Guides

| Guide                                             | Description                                                           |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| [Serve a folder](./docs/how-to/serve-a-folder.md) | Run the CLI against a dev stack, use the base URL, rotate the session |

## Working Examples

| Example                                                                                          | What it shows                                                      |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| [imageOptimizer](https://github.com/BeeSolve/packages/tree/main/packages/samples/imageOptimizer) | Sample stack, deploy it with `-c localImages=true` to serve photos |

## Further Reading

- [README](./README.md) - CLI options and usage
- [CHANGELOG](./CHANGELOG.md) - Version history
- [Test images from your machine](https://github.com/BeeSolve/packages/blob/main/packages/image-optimizer/docs/how-to/test-local-images.md) - stack setup, IAM policy, troubleshooting and cost (in `@beesolve/image-optimizer`)
