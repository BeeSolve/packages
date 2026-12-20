# ADR-002: Shared Source Package Bundled by Vite

## Status

Accepted

## Context

The kit supplies Svelte components, SvelteKit remote functions, server modules, a Vite config
helper, a Lambda entry and CDK helpers. The consumers are apps, not libraries: each dashboard is
built with `vite build` and its CDK construct is built with `bunup`. A spike (client-errors plan,
Task 1) showed that SvelteKit apps can import components, server code and remote functions straight
from a workspace package.

## Decision

`@beesolve/dashboard-kit` is a private source-only package. There is no build step. Its
`package.json` exports point at source files:

- `./graffiti`, `./vite`, `./authConsumer`, `./cdk`
- `./components/*` (with a `svelte` condition)
- `./remote/*`, `./server/*`

Dashboards list it as a `workspace:^` devDependency. Vite bundles what a dashboard imports, `bunup`
inlines the CDK helpers into the dashboard's `dist/cdk.js`, and `esmBuild` bundles `authConsumer`.
The kit therefore never appears in a published manifest.

Requirements found by the spike:

- `svelte.config.js` with `compilerOptions.experimental.async: true` so template `await` in kit
  components type-checks.
- Every `.svelte` file has a `<script lang="ts">` block, even an empty one.
- An ambient `__APP_VERSION__` declaration, pulled in by `graffiti.ts`.
- Remote functions in the kit read `locals` and never `event.url`.
- `@drop-in/graffiti` is a real dependency of the kit so it resolves from kit source.

## Rationale

### 1. No publish and release overhead

A published library would need a build, dts output, a version, a changeset and a release for every
change, only to be bundled again into the dashboards.

### 2. SvelteKit consumes source well

Remote functions and `$app/*` imports only work when SvelteKit's plugin processes the source, which
a prebuilt library cannot offer.

## Consequences

- Dashboards must build the kit through their own toolchain, so the kit has no standalone artifact
  to test. Its tests run against source.
- Public types and `.d.ts` output of the dashboards must not expose kit types, because the kit is
  not installable by consumers.

## Alternatives Considered

### Published package with a build

Rejected, see Rationale 1 and 2.

### Copy generation or templates

Rejected: copies drift, which is the problem being solved.
