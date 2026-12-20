# BeeSolve packages

Open-source TypeScript packages for building serverless applications on AWS. Built with CDK, Lambda, DynamoDB, SES, and SQS.

All packages target Node.js 24+ and are published as ESM.

## Packages

| Package                                                                               | Description                                                                                                               |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [`@beesolve/auth-service`](packages/service-auth)                                     | Email code authentication with session management, Lambda authorizer, and SvelteKit integration                           |
| [`@beesolve/email-service`](packages/service-email)                                   | Transactional email service with React Email templates and SES                                                            |
| [`@beesolve/email-service-dashboard`](packages/service-email-dashboard)               | Email service dashboard — SvelteKit app for viewing email delivery status                                                 |
| [`@beesolve/client-errors`](packages/client-errors)                                   | Browser error reporting: browser runtime, silent report endpoint with DynamoDB storage and a dashboard that groups errors |
| [`@beesolve/action-tokens`](packages/action-tokens)                                   | DynamoDB-backed one-time action tokens (OTP codes, magic links, email verification)                                       |
| [`@beesolve/lambda-fetch-api`](packages/lambda-fetch-api)                             | Fetch API adapter for AWS Lambda — write handlers as `(request: Request) => Response`                                     |
| [`@beesolve/sqs-handler`](packages/sqs-handler)                                       | Type-safe SQS consumer with CDK construct and dead-letter queue                                                           |
| [`@beesolve/cdk-constructs`](packages/cdk-constructs)                                 | Opinionated CDK constructs: Nodejs24Function, Nodejs26Function, SqsWithDlq, StaticWebsite                                 |
| [`@beesolve/cdk-email-alarms`](packages/cdk-email-alarms)                             | CDK construct for email-based CloudWatch alarms                                                                           |
| [`@beesolve/lambda-keep-active`](packages/lambda-keep-active)                         | Lambda warmer — periodic invocations to prevent cold starts                                                               |
| [`@beesolve/lambda-function-url-protection`](packages/lambda-function-url-protection) | Fail-closed origin-token protection for a Lambda Function URL behind CloudFront                                           |
| [`@beesolve/image-optimizer`](packages/image-optimizer)                               | Image optimizer for S3 and CloudFront with imgix-style URL parameters, Bun.Image on Lambda                                |
| [`@beesolve/image-optimizer-local`](packages/image-optimizer-local)                   | Serve images from a local folder through a deployed image optimizer dev stack                                             |
| [`@beesolve/realtime-core`](packages/realtime-core)                                   | Realtime wire protocol: channels, topic layout, Standard Schema payload validation                                        |
| [`@beesolve/realtime-client`](packages/realtime-client)                               | Browser realtime client over MQTT/WebSocket with a replaceable transport                                                  |
| [`@beesolve/realtime-server`](packages/realtime-server)                               | AWS IoT Core behind CloudFront: CDK construct, pluggable authorizer, scoped publisher                                     |
| [`@beesolve/dmarc-parser`](packages/dmarc-parser)                                     | DMARC aggregate report parser — XML parsing, decompression, and MIME extraction                                           |
| [`@beesolve/dmarc-reports`](packages/dmarc-reports)                                   | DMARC report ingestion pipeline — SES to S3 to EventBridge via Lambda                                                     |
| [`@beesolve/dmarc-consumer`](packages/dmarc-consumer)                                 | DMARC consumer — persists parsed DMARC reports from EventBridge to DynamoDB                                               |
| [`@beesolve/dmarc-dashboard`](packages/dmarc-dashboard)                               | DMARC dashboard — SvelteKit app for viewing DMARC reports                                                                 |
| [`@beesolve/helpers`](packages/helpers)                                               | Shared TypeScript utilities (serialization, retry, type guards)                                                           |
| [`@beesolve/dynamo-helpers`](packages/helpers-dynamo)                                 | Shared DynamoDB access helpers — document client, query pagination, single-table batch get                                |
| [`@beesolve/dsql-helpers`](packages/helpers-dsql)                                     | Aurora DSQL — CDK cluster with per-table database roles, access reconciler, Drizzle factory                               |
| [`@beesolve/hmac`](packages/hmac)                                                     | HMAC signer — create and validate HMAC signatures and signed URLs                                                         |
| [`@beesolve/aws-env-loader`](packages/aws-env-loader)                                 | Local dev env from CloudFormation + Secrets Manager, cached and injected into a command                                   |
| [`@beesolve/lint-config`](packages/lint-config)                                       | Shared Oxlint config, custom rules, and a `bun fmt` formatting config                                                     |
| [`@beesolve/samples`](packages/samples)                                               | Deployable reference implementations showcasing the packages above (not published to npm)                                 |

## Installation

```bash
npm install @beesolve/<package-name>
```

Each package's README contains detailed usage instructions and API documentation.

## Documentation

Every published package ships a short set of how-to guides plus a `DOCS.md` index that are readable directly from `node_modules` without a git checkout, so AI coding agents can discover how to use a package in place. The [`packages/samples/`](packages/samples) directory contains full, deployable working examples that the guides link to.

## Prerequisites

- [Bun](https://bun.sh) — package manager and script runner
- [Node.js 24+](https://nodejs.org) — application runtime
- [mise](https://mise.jdx.dev) — version manager (for environment variables in samples)

## Development

```bash
bun install             # install dependencies
bun run build           # build all packages
bun run type-check      # type-check all packages
bun run test            # run all tests
bun run lint            # lint with oxlint
bun run fmt:check       # check formatting with bun fmt
```

### Adding a new package

```bash
bun run add-package <name>
```

See [docs/adding-a-package.md](docs/adding-a-package.md) for the full guide.

### Making changes

Create a changeset describing the version bump before opening a PR:

```bash
bunx changeset
```

After the PR merges to `main`, the Changesets bot opens a "Version Packages" PR that bumps versions and writes CHANGELOG entries. Merging that PR publishes all changed packages automatically.

### Dependency order

`dependencies.json` records the topological publish order. Regenerate after adding or removing intra-monorepo dependencies:

```bash
bun run recalculate-dependencies
```

## License

[MIT](LICENSE) — BeeSolve s.r.o.
