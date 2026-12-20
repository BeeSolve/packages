# @beesolve/lambda-keep-active

## 2.3.2

### Patch Changes

- Updated dependencies [e381d58]
  - @beesolve/cdk-constructs@3.0.0

## 2.3.1

### Patch Changes

- Updated dependencies [ae54dad]
  - @beesolve/cdk-constructs@2.0.0

## 2.3.0

### Minor Changes

- 994213c: Deploy Lambda functions on the Node.js 26 runtime by using `Nodejs26Function` from `@beesolve/cdk-constructs`.

### Patch Changes

- Updated dependencies [994213c]
  - @beesolve/cdk-constructs@1.2.0

## 2.2.3

### Patch Changes

- 58e032e: upgrade dependencies

## 2.2.2

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/cdk-constructs@1.1.1

## 2.2.1

### Patch Changes

- fc1962a: Upgrade dependencies. The dashboards now use `kit-on-lambda` 2.0.1 with `@sveltejs/kit` 3.4.1 (all dashboards deploy on the Node.js runtime, so the Bun runtime changes do not apply).

## 2.2.0

### Minor Changes

- 9a52fba: Add `keptActiveStreaming` for streaming handlers with the signature `(event, responseStream, context)`, such as the result of `asResponseStreamHandler`. It copies the properties of the wrapped function, including the streaming marker symbol, so the Lambda runtime still streams. `keptActive` is unchanged. Documented that `keptActiveFetch` does not apply to the Bun runtime v4.

## 2.1.15

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/cdk-constructs@1.0.0

## 2.1.14

### Patch Changes

- e879cb5: chore: upgrade dependencies

## 2.1.13

### Patch Changes

- Updated dependencies [0937ad2]
  - @beesolve/cdk-constructs@0.9.0

## 2.1.12

### Patch Changes

- Updated dependencies [a185bd5]
  - @beesolve/cdk-constructs@0.8.0

## 2.1.11

### Patch Changes

- b80dac0: Update dependencies. Bump the AWS SDK clients (`@aws-sdk/client-lambda`,
  `@aws-sdk/client-resource-groups-tagging-api`) to `^3.1150.0` and `aws-cdk-lib`
  to `^2.273.0`.

## 2.1.10

### Patch Changes

- Updated dependencies [b34d2a6]
  - @beesolve/cdk-constructs@0.7.0

## 2.1.9

### Patch Changes

- Updated dependencies [09efb63]
  - @beesolve/cdk-constructs@0.6.0

## 2.1.8

### Patch Changes

- Updated dependencies [b868372]
  - @beesolve/cdk-constructs@0.5.0

## 2.1.7

### Patch Changes

- Updated dependencies [029b8eb]
  - @beesolve/cdk-constructs@0.4.0

## 2.1.6

### Patch Changes

- 58111f6: Upgrade dependencies.

  - `dmarc-parser`: bump `fast-xml-parser`, `mailparser`, and `@types/mailparser`.
  - `lambda-keep-active`: bump `@aws-sdk/client-lambda`, `@aws-sdk/client-resource-groups-tagging-api`, and the `aws-cdk-lib` dependency and peer range.
  - `lint-config`: bump `oxlint-plugin-eslint` and raise the `oxfmt`, `oxlint`, and `oxlint-tsgolint` peer ranges to match the toolchain versions used across the monorepo.

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

- Updated dependencies [b9e6f26]
  - @beesolve/cdk-constructs@0.3.2

## 2.1.5

### Patch Changes

- 8b821bc: chore: upgrade dependencies

## 2.1.4

### Patch Changes

- f7e28a0: Update AWS SDK clients (`@aws-sdk/client-lambda`, `@aws-sdk/client-resource-groups-tagging-api`) to ^3.1124.0 and bump `aws-cdk-lib` (dev + peer) to ^2.267.0.

## 2.1.3

### Patch Changes

- Updated dependencies [d54dca7]
  - @beesolve/cdk-constructs@0.3.0

## 2.1.2

### Patch Changes

- 0615a63: Move aws-cdk-lib and constructs from dependencies to peerDependencies to prevent duplicate package instances in consuming projects
- Updated dependencies [0615a63]
  - @beesolve/cdk-constructs@0.2.1

## 2.1.1

### Patch Changes

- f9ac4e7: chore: upgrade dependencies

## 2.1.0

### Minor Changes

- 39a97ac: Add `./runtime` export entry point for the `keptActive` wrapper. Upgrade AWS SDK to 3.1080 and aws-cdk-lib to 2.261.

## 2.0.0

### Major Changes

- 5b7d2d3: ditch projen in favour of simplified build which we can control
