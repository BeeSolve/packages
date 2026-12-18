# @beesolve/aws-env-loader

## 1.1.2

### Patch Changes

- 77f0424: Create the cache directory with mode 0700 and write cache files with mode 0600. The cache is only read when the directory and file are owned by the current user, are not symlinks and are not group or world writable.

## 1.1.1

### Patch Changes

- 06a83e3: Resolve the `iotDataEndpoint` transform without looking the resource up in the stack. The IoT data endpoint belongs to the account and region, so it now resolves before the first deploy too. Before, the build failed with "No CloudFormation resource matched" until the stack with the `Realtime` construct existed.

## 1.1.0

### Minor Changes

- c10c0bc: Resolve the IoT data endpoint. `Fn::GetAtt` on `endpointAddress` (the `endpoint` of the `Realtime` construct from `@beesolve/realtime-server`) is now emitted as a mapping with the new `{ kind: "iotDataEndpoint" }` tag, and the loader looks the endpoint up with `iot:DescribeEndpoint` (`iot:Data-ATS`). Before, the emitter threw and the endpoint had to be passed as a literal.

## 1.0.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump. Secure caching remains macOS-only (see ADR-007).

## 0.7.2

### Patch Changes

- 9b237aa: Document that only the macOS keychain is supported as a secure cache and ask users on other platforms to open an issue.

## 0.7.1

### Patch Changes

- c0deff5: Prefer the resource whose logical id is exactly the mapped prefix (plus an optional CDK hash) over other resources sharing the prefix, such as a construct's children.

## 0.7.0

### Minor Changes

- dd982bf: BREAKING: renamed from `@beesolve/aws-env-resolver` to `@beesolve/aws-env-loader`.

  - Install `@beesolve/aws-env-loader` and remove `@beesolve/aws-env-resolver`. Import paths change to `@beesolve/aws-env-loader` and `@beesolve/aws-env-loader/cdk`.
  - The CLI is now `aws-env-loader`. Replace `aws-env-resolver` in your scripts; flags are unchanged.
  - The library API is unchanged (`resolveEnv`, `ResolverConfig`, `purgeCache`, ...).
  - The cache directory and keychain service prefix follow the new name, so cached values are not reused. Each stage refetches once; run `aws-env-loader --stage <stage> --trusted` again if you used trusted mode. Old keychain items (service `aws-env-resolver:...`) can be removed from Keychain Access.

## 0.6.2

### Patch Changes

- e3fb859: Fix: `--trusted` now upgrades a keychain item that was first stored without it.

  - The trust list is only applied when the item is written, and the item used to be written only when it was missing. An item stored without `--trusted` therefore kept prompting on every run even after adding the flag. With `--trusted` the resolver now rewrites the item on every run, so the next run prompts once and later runs are silent.
  - `--trusted` without a command now resolves, stores the item as trusted, and exits `0` (like `--purge`). Previously it failed with "a command is required".

## 0.6.1

### Patch Changes

- dc3ade9: Fix: the resource cache is invalidated when the resource mapping changes. Previously the cache was keyed only by region, stack names and secret id, so regenerating a config with new env vars kept serving the old cached values (and the new vars were missing) until the 24 hour TTL expired or `--refresh` was passed. The cache file now records a hash of the mapping and a mismatch is a miss. Existing cache files miss once after upgrading.
- 17066d0: Docs: the getting started guide now shows how to run one-off scripts through the resolver instead of `--env-file`, and notes that a missing AWS profile can make the CLI look stuck.

## 0.6.0

### Minor Changes

- 2bdb668: BREAKING: the dev env is composed in code instead of swept from traced Lambdas.

  - CDK: `traceEnv`, `TraceEnvOptions` and `AllowEnvResolutionProps` are removed. `generateDevEnv` and `devEnv` now take `{ projectName, env, profile? }`, where `env` is a plain object built from `envOf(construct)` spreads, literals and `secret({ secretId, jsonKey? })`. Later keys win, so two constructs that set one env var to different resources no longer conflict: spread order chooses. The `secrets` and `staticEnv` options are replaced by `secret(...)` and literals in `env`.
  - `envOf` throws, naming both Lambdas, when Lambdas under one construct set a name to different values.
  - `generateDevEnv` emits a single `default` target. The emitted JSON shape, the CLI and `--target` are unchanged.
  - See ADR-005.

## 0.5.0

### Minor Changes

- adb0358: BREAKING: store all secrets in one keychain item instead of one item per secret env var.

  - The macOS keychain holds a single generic-password item per `{ projectKey, stage, fingerprint }` whose value is a JSON object of every secret. A read costs one keychain access, so macOS prompts once per run (or never with `--trusted`) no matter how many secrets there are.
  - If the stored item lacks a configured secret, all secrets are refetched and the item is rewritten.
  - `purgeCache` no longer takes `secretKeys`; it deletes the single item. Items written by earlier versions are not read and not deleted; remove them from Keychain Access (service `aws-env-resolver:<projectKey>:<stage>:<fingerprint>`) if you want them gone. The next run refetches the secrets once.

## 0.4.2

### Patch Changes

- 83827c9: Fix: env vars set from `secret.secretValueFromJson(key)` were emitted as the literal `{{resolve:secretsmanager:...}}` text. They are now emitted as secret mappings (with `jsonKey` when it differs from the env var name) and `config.secretId`, so the CLI fetches the real value. References that pin a version stage or id, or omit the JSON key, fail with a clear error.

## 0.4.1

### Patch Changes

- 0a2a8f6: Fix: resources in stacks with more than 100 resources were not found. The resolver now pages through `ListStackResources` instead of calling `DescribeStackResources`, which returns at most 100 resources. The required IAM permission changes from `cloudformation:DescribeStackResources` to `cloudformation:ListStackResources`.

## 0.4.0

### Minor Changes

- 53e76de: BREAKING: rename `namespace` to `stage` and make it optional, with one config file per stage.

  - CLI: `--namespace <ns>` is now `--stage <stage>`, optional. With `--stage stg` the CLI loads `aws-env.config.stg.{ts,js,mjs,json}` first, then falls back to `aws-env.config.{ts,js,mjs,json}`. A config factory receives the stage (or `undefined`).
  - Library: `ResolveEnvOptions.namespace` and `purgeCache({ namespace })` are now an optional `stage`. Without it, caches and keychain items use the label `default`. Existing caches stay valid when you pass the same value as before.
  - CDK: `generateAndPersist({ stage })` writes `aws-env.config.<stage>.json` by default (`path` still overrides it). New `defaultConfigPath(stage?)` export.
  - Stages are limited to letters, digits, `.`, `_` and `-`, since they end up in file names and keychain service names.
  - Fix: `aws-env-resolver -- <command>` without flags no longer fails. Bun drops the leading `--`, so the CLI now treats a first argument that is not a flag as the start of the command.

- 53e76de: BREAKING: trace Lambdas explicitly with `traceEnv` and split runtimes with targets.

  - CDK: `generate` and `generateAndPersist` no longer sweep every Lambda under the scope. Mark what the local process needs with `traceEnv(construct, { target? })`, where `construct` is a Lambda or any construct containing Lambdas (a gateway, a site, a stack). Nothing is passed through stacks. `traceEnv(app)` restores the old "everything" behavior. `scope` now only limits where markers are searched, and `generate` throws when nothing is marked.
  - Targets: `traceEnv(x, { target: "web" })` groups constructs into named targets (default: `default`). Each target is emitted and conflict-checked on its own, so the same env var may differ between targets. Conflict errors name the target.
  - Emitted JSON is now `{ projectKey, targets: { <name>: { config, resources, secrets } } }`. `EmittedConfig` changes shape, `EmittedTarget`, `emittedTargetSchema` and `defaultTarget` are new exports. A flat pre-targets JSON file still loads as the `default` target.
  - CLI: new `--target <name>`, optional when the config has exactly one target. A `.ts` config factory receives `(stage, target)`.
  - Library: `ResolveEnvOptions.target` and `purgeCache({ target })`. A non-default target gets its own resource cache file; existing caches and keychain items keep their identity.

## 0.3.0

### Minor Changes

- 54af02b: Support env vars built with `Fn::Join` from literal text and resources (for example a JSON string embedding a queue url): the CDK emitter writes a template mapping with `parts`, and the resolver concatenates the resolved values. Hand-written `.ts` configs may use `{ envVar, parts }` too, and `stackName` on a mapping is no longer dropped when loading a `.ts` config.

  The CDK emitter now reports every env var it cannot emit in a single error instead of stopping at the first one.

## 0.2.0

### Minor Changes

- 8c8703b: CDK emitter supports multiple stacks (same region): every stack with Lambda environment variables is emitted, `config.stackName` may be a list, and resource mappings may carry a `stackName`. `namespace` is removed from `AllowEnvResolutionProps` (it was unused), and `generateAndPersist` `path` is optional (default `aws-env.config.json`).

  `scope` also accepts an array of constructs (e.g. a list of stacks), and pseudo-parameter `Fn::Join` values such as default event bus ARNs are inlined as static env.

## 0.1.0

### Minor Changes

- 4e98ebd: Initial release: resolve local dev env from CloudFormation + Secrets Manager, cache non-secrets in the OS temp dir and secrets in the macOS keychain (interactive by default, optional `--trusted`), inject into a spawned command, and optionally emit the config from a CDK app via `./cdk`.
