---
"@beesolve/lint-config": minor
---

Use the built-in `bun lint` and `bun fmt` of Bun 1.5. The package now requires Bun 1.5 or newer (`engines.bun`) and no longer declares `oxlint` and `oxlint-tsgolint` as peer dependencies, because `bun lint` reads `.oxlintrc.json` natively, runs the `beesolve/*` rules through its JS plugin support and runs the type-aware rules without `oxlint-tsgolint`. The `setup` command writes `bun lint --no-script` into `.nano-staged.json` and prints the new install and script instructions. Projects that still run `oxlint` keep working with the same config.
