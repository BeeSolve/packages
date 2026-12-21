# ADR-004: Bun 1.5 toolchain: what could replace bunup, oxlint and the publish script

## Status

Deferred

## Context

Bun 1.5 ships a built-in type checker (`bun check`), linter (`bun lint`), formatter (`bun fmt`), declaration output for the bundler (`bun build --dts`, `bun build --library`) and `bun publish --recursive`. These overlap with tools this repo uses today:

- `bunup` builds every package (root `bunup.config.ts`, `defineWorkspace`, `dts: { inferTypes: true, tsgo: true }`). See ADR-002 for the build determinism constraints.
- `oxlint`, `oxlint-plugin-eslint` and `oxlint-tsgolint` lint the repo through `packages/lint-config`.
- `scripts/publish.ts` publishes packages in the order of `dependencies.json` with `bun pm pack` and `npm publish`, because npm OIDC Trusted Publishers authenticates only through the npm CLI.

This ADR records a spike done with Bun 1.5.0 so a later decision does not start from zero. No repo file was changed by the spike.

## Decision

Make no change now. Keep `bunup`, `oxlint` and `scripts/publish.ts`. Revisit with the follow-up spikes listed below.

## Rationale

### 1. Build: `bun build --dts` can replace bunup

Spike command, per package: `bun build --dts --packages=external --target node --outdir <dir> <entries>`.

Tried on `helpers` (2 entries), `ip-info` (1 entry) and `dmarc-consumer` (8 entries). All built in well under a second.

- Valibot-derived types survive: `export type Report = v.InferOutput<typeof schema>` is kept together with the full `schema` type, so the `inferTypes` use case is covered.
- Dependencies stay external with `--packages=external`. `workspace:^` and `catalog:` imports resolve through the existing `node_modules`.
- Declarations are not bundled. Bun writes one `.d.ts` per source file (`dist/src/uuid.d.ts`) and the entry `.d.ts` re-exports from it. Consumers see the same types and `"files": ["dist"]` already publishes them. Not a problem, only more files in `dist/`.
- `schema` stays exported, exactly as it is in the source and in bunup's output.
- `--dts` alone writes only `.js` and `.d.ts`. `--library` additionally generates `package.json` (it overwrites `exports`, renames subpaths such as `./dns-record`, adds `compilerOptions` and a `typescript` peer dependency) and `README.md`. Do not use `--library`. Keep the hand-written `exports`.
- Bun also writes `.aot.ts` files next to the output. It skips them when they have type errors. The first error seen was in `dmarc-consumer`: `sdk.aot.ts:935:64: TS2322: Type 'unknown[]' is not assignable to type 'string[]'`. Fixing such types would let each package ship `.aot.ts`. Whether to publish them is open.
- No workspace mode exists. A loop script is needed. `scripts/` already holds similar scripts (`cleanDist.ts`, `buildLambdas.ts`), and the entry lists would move out of `bunup.config.ts`.
- Lambda handler builds (`scripts/buildLambdas.ts`) are separate from bunup and unaffected.

### 2. Lint and format: `bun fmt` is already in use, `bun lint` is a drop-in for the oxlint binary

- `bun fmt --no-script` already reads `.oxfmtrc.json`. `--check` passes on 1,117 files in about 40 ms.
- `bun lint --no-script packages/ scripts/ --ignore-pattern packages/samples/` reads `.oxlintrc.json` including the custom `beesolve` plugin from `packages/lint-config`. It linted 586 files in about 1.1 s (oxlint: about 1.6 s) with 0 errors. `bun lint --doctor` reported 124 native rules and 5 JavaScript rules (4 from `beesolve.js`, 1 from `oxlint-plugin-eslint`), and said `oxlint-tsgolint` can be removed.
- The results are not identical. Bun reported 5 `@typescript-eslint/no-unsafe-type-assertion` warnings that oxlint did not report (oxlint reported 1 other warning). The two outputs need comparing before switching.
- `packages/lint-config` stays regardless: it ships the presets, the plugin and `.oxfmtrc.json`. Only its `oxlint` and `oxlint-tsgolint` peer dependencies and the root devDependencies would change. Dropping peer dependencies is a breaking change for that package's consumers.

### 3. Publish: `bun publish --recursive` is not proven

- `bun publish --recursive --dry-run` at the repo root resolved all 29 workspace packages and skipped each as private or already on the registry. The ordering and the registry check work.
- Not confirmed:
  1. OIDC Trusted Publishers. `publish.yml` has `id-token: write` and no `NPM_TOKEN`. The Bun docs and `bun publish --help` do not mention OIDC.
  2. `prepublishOnly`. Several packages build there (`bun build.ts`). `scripts/publish.ts` runs it by hand because `bun pm pack` does not. It is unknown whether `bun publish` runs it.
  3. Order. Bun derives the order from the dependency graph, we use `dependencies.json`. They have not been compared.
- The gain is about 40 lines of script. The risk is a broken release pipeline. Not worth it until all three points are confirmed.

## Consequences

- No behavior change. Releases, builds and lint stay as they are.
- The spike results above are the baseline for the follow-up work.
- The cost of waiting is carrying `bunup` (one devDependency plus a config) and `oxlint` (three devDependencies).

## Alternatives Considered

### Migrate everything to Bun 1.5 tooling now

Rejected. The `--dts` build and `bun lint` look viable, but the lint output differs and OIDC publishing is unverified. A combined migration would mix three independent risks.

### Use `bun build --library`

Rejected. It generates a `package.json` that conflicts with the hand-written `exports`. `--dts` gives the same declarations without it.

## Follow-up spikes

1. **Build.** Write the loop script in a branch, build all packages with `bun build --dts`, and diff each `dist/` and `npm pack --dry-run` file list against the bunup output. Check `--watch` as a replacement for `bunup --watch`. Fix the `.aot.ts` type errors and decide whether to publish them. Check ADR-002 determinism (two builds, identical output).
2. **Lint.** Compare `bun lint` and `oxlint` output rule by rule, decide on the 5 extra warnings, then remove `oxlint`, `oxlint-plugin-eslint`, `oxlint-tsgolint` from the root and adjust the `lint-config` peer dependencies in a breaking changeset.
3. **Publish.** In a branch, run `bun publish --recursive` in CI with a throwaway version bump to answer the OIDC, `prepublishOnly` and ordering questions.
4. **Type check.** Compare `bun check` with `tsc --noEmit` on the monorepo (not covered by this spike).

## References

- https://bun.com/blog/bun-v1.5
- ADR-002: bunup build determinism
