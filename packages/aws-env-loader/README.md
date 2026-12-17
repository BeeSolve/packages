# @beesolve/aws-env-loader

Resolve local development environment from CloudFormation and Secrets Manager, cache it, and inject it into a spawned command.

> **macOS-only secure cache.** Secrets are cached in the macOS login keychain. On other platforms secrets are fetched on every run and never written to disk. The CLI requires Bun.

> **Using Linux or Windows?** Only the macOS keychain is supported as a secure cache today. Backends are shipped and reviewed by this package rather than loaded from your config, so please [open an issue](https://github.com/BeeSolve/packages/issues) with your platform and the secret store you use. Candidates that would be easy to add: `secret-tool` (libsecret) on Linux, Windows Credential Manager, `pass`, and the 1Password CLI.

> Formerly `@beesolve/aws-env-resolver`. Replace the dependency and the `aws-env-resolver` command in your scripts with `aws-env-loader`; the library API is unchanged.

## Install

```sh
bun add -d @beesolve/aws-env-loader
```

```sh
npm install --save-dev @beesolve/aws-env-loader
```

## CLI

```sh
aws-env-loader [--stage <stage>] [options] -- <command...>
```

Put flags before `--`. Bun drops a leading `--`, so with no flags the first non-flag argument starts the command.

| Flag               | Description                                                                          |
| ------------------ | ------------------------------------------------------------------------------------ |
| `--stage <stage>`  | Optional. Picks `aws-env.config.<stage>.*` first, passed to a factory, keys caches.  |
| `--target <name>`  | Target to resolve when the config defines several. Optional with exactly one target. |
| `--config <path>`  | Config module or JSON (default: `aws-env.config.{ts,js,mjs,json}` in the cwd).       |
| `--profile <name>` | AWS profile; overrides the config.                                                   |
| `--refresh`        | Bypass caches and re-fetch from AWS.                                                 |
| `--purge`          | Delete cached values for this stage (runs `<command>` only if given).                |
| `--trusted`        | Store the keychain item so reads are silent (no prompt). See below.                  |
| `--help`           | Show help.                                                                           |

The trust list of a keychain item is set when the item is written. With `--trusted` the loader writes the item on every run, so an item first stored without the flag is upgraded: that run prompts once and later runs are silent. To switch to trusted mode without running anything, pass `--trusted` with no command:

```sh
aws-env-loader --stage stg --trusted
```

Exit codes: `0` success, `1` runtime error, `2` invalid arguments. When a command runs, its exit code is returned.

## Library (`@beesolve/aws-env-loader`)

| Export                | Description                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `resolveEnv`          | `(options: ResolveEnvOptions) => Promise<Record<string, string>>`. Does not mutate `process.env`.            |
| `purgeCache`          | `({ projectKey, stage?, target?, config }) => Promise<void>`. Deletes the cache file and the keychain item.  |
| `ResolveEnvOptions`   | `config`, `resources`, `secrets?`, `projectKey`, `stage?`, `target?`, `refresh?`, `cacheTtlMs?`, `trusted?`. |
| `ResolverConfig`      | `profile?`, `region`, `stackName` (one name or a list), `secretId?`, `accountId?`, `staticEnv`.              |
| `ResourceMapping`     | `envVar`, `logicalIdPrefix`, `resourceType?`, `stackName?`, `transform?`.                                    |
| `TemplateMapping`     | `envVar`, `parts`: literal strings and resource references (`logicalIdPrefix`, ...), concatenated.           |
| `SecretMapping`       | `envVar`, `jsonKey?` (defaults to `envVar`).                                                                 |
| `ResourceTransform`   | A function `(physicalId, { region, accountId }) => string` or a `TransformTag`.                              |
| `TransformTag`        | `{ kind: "lambdaArn" }` or `{ kind: "iotDataEndpoint" }`, for JSON config.                                   |
| `TransformContext`    | `{ region, accountId }`.                                                                                     |
| `EmittedConfig`       | JSON config shape produced by the CDK emitter: `projectKey` and `targets` (name to `EmittedTarget`).         |
| `EmittedTarget`       | One target's `config`, `resources`, `secrets?`.                                                              |
| `emittedConfigSchema` | Valibot schema for `EmittedConfig`.                                                                          |
| `emittedTargetSchema` | Valibot schema for `EmittedTarget`.                                                                          |
| `defaultTarget`       | `"default"`, the target used when none is named.                                                             |

## CDK (`@beesolve/aws-env-loader/cdk`)

Requires the optional peers `aws-cdk-lib` and `constructs`.

| Export              | Description                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| `envOf`             | `(construct) => Record<string, DevEnvValue>`. The env of the Lambda(s) under a construct.                     |
| `secret`            | `({ secretId, jsonKey? }) => EnvSecret`. A Secrets Manager value; `jsonKey` defaults to the name.             |
| `generateDevEnv`    | `(props: DevEnvProps) => EmittedConfig`. Turns the composed env into a mapping; no I/O.                       |
| `persistDevEnv`     | `(config, { path }) => void`. Writes JSON, creating parent directories.                                       |
| `devEnv`            | `generateDevEnv` then `persistDevEnv`; optional `stage` and `path` (default `aws-env.config[.<stage>].json`). |
| `defaultConfigPath` | `(stage?) => string`. The file name `devEnv` writes without a `path`.                                         |
| `DevEnvProps`       | `projectName`, `env`, `profile?`.                                                                             |
| `DevEnvValue`       | `string \| EnvResource \| EnvSecret`.                                                                         |

The dev env is a plain object you compose: spread `envOf(...)` for each construct whose env the local process needs, then add literals and `secret(...)`. Later keys win, so spread order is precedence and two embedded constructs that set the same name to different resources never conflict; you pick one. `envOf` throws when Lambdas under one construct disagree on a name. All values must share one region. `Ref`, `Fn::GetAtt` `Arn` and `Fn::GetAtt` `endpointAddress` (IoT data endpoint) are supported; other intrinsics throw. Env vars set from `secret.secretValueFromJson(key)` (a `{{resolve:secretsmanager:...}}` dynamic reference) are emitted as secret mappings automatically. The emitter writes a recipe (env var to logical-id prefix), never resolved physical names.

## Config

The CLI loads the first of `aws-env.config.<stage>.ts`, `.js`, `.mjs`, `.json` (with `--stage`), then `aws-env.config.ts`, `.js`, `.mjs`, `.json`, in the cwd. A module exports an options object or a `(stage) => options` factory (sync or async). A JSON file is the CDK-emitted form: `{ projectKey, targets }`. With one target `--target` is optional; with several it is required. A module factory receives `(stage, target)`. A flat JSON file without `targets` (the pre-targets shape) loads as the `default` target. Generated config goes to `.json`, hand-written config goes to `.ts`.

When an env var appears in several sources, the later one wins: `config.staticEnv`, then CloudFormation resources, then secrets.

## Caching

- Non-secret values: `os.tmpdir()/aws-env-loader/<projectKey>-<stage>-<fingerprint>.json`, 24 hour TTL by default (`cacheTtlMs`). The file records a hash of the resource mapping, so values cached for a different mapping (for example after regenerating the config) are a miss and get re-fetched.
- The cache directory is created with mode `0700` and files are written with mode `0600`. A cache is only read when the directory and file are owned by the current user, are not symlinks, and are not group or world writable; otherwise it counts as a miss. If the directory belongs to another user, the cache is not written.
- Secrets: macOS keychain, service `aws-env-loader:<projectKey>:<stage>:<fingerprint>`, one item holding all secrets as JSON. The fingerprint hashes `region`, `stackName`, and `secretId`, so the cache and keychain share one identity independent of the working directory. A non-default target also enters the cache file's fingerprint (not the keychain's), so targets sharing a stack keep separate resource caches.
- Default mode stores items with an empty trust list, so macOS may prompt once on read. `--trusted` stores them with `-T /usr/bin/security` for silent reads.
- Steady state makes zero AWS calls.
- On non-macOS platforms there is no secure cache and secrets are fetched on every run.

## IAM permissions

- `cloudformation:ListStackResources`
- `secretsmanager:GetSecretValue`
- `sts:GetCallerIdentity`, only when an ARN transform runs without `config.accountId`

See [DOCS.md](./DOCS.md) for the how-to guides.
