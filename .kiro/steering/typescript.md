# TypeScript Overrides — @beesolve/packages

## Comments

- Do NOT add explanatory/narrating comments. No comments that restate what the code does, describe why a line exists, or annotate wiring (e.g. `// bind to the auth bus`, `// this rule stays on default`). The code and names must speak for themselves.
- Only acceptable comments: a non-obvious rationale that cannot be expressed in code (a genuine "why", not a "what"), required lint/type directives (`// oxlint-disable-...`), and JSDoc on exported/public API members.
- When editing code, prefer removing stale comments over updating them.

## Workflow

- Always start with `git pull --rebase origin main` before making any changes
- Never push without explicit user approval — always show the diff and wait for confirmation before `git push`

## Runtime

- Packages target both Bun and Node.js consumers
- Use `bun test` for testing
- Scripts use Bun APIs (`Bun.file`, `Bun.spawn`, etc.)

## Barrel Exports

- Use barrel exports (`index.ts`) for package public APIs — this is the only repo where barrel exports are allowed

## Linting & Formatting

- Formatter: `bun fmt` (`bun run fmt` / `bun run fmt:check`), configured via `.oxfmtrc.json`
- Linter: Oxlint (`bun run lint`) with custom rules via `@beesolve/lint-config`
- Pre-commit: nano-staged + husky (auto-runs `bun fmt` + oxlint on changed files)
- Config lives in `packages/lint-config/` — shared across all beesolve projects

## Monorepo

- Workspaces with `catalog:` for shared dependency versions
- Use `workspace:^` for intra-monorepo dependencies
- Changesets for versioning and publishing

## Changesets

- Package names do NOT match directory names. Always read `package.json` `name` field before creating changesets.
- Known mappings:
  - `packages/service-email/` → `@beesolve/email-service`
  - `packages/service-auth/` → `@beesolve/auth-service`
  - `packages/sqs-handler/` → `@beesolve/sqs-handler`
  - `packages/lambda-fetch-api/` → `@beesolve/lambda-fetch-api`
  - `packages/lint-config/` → `@beesolve/lint-config`
  - `packages/cdk-constructs/` → `@beesolve/cdk-constructs`
  - `packages/helpers/` → `@beesolve/helpers`
  - `packages/action-tokens/` → `@beesolve/action-tokens`
  - `packages/lambda-keep-active/` → `@beesolve/lambda-keep-active`
  - `packages/image-optimizer/` → `@beesolve/image-optimizer`
  - `packages/file-storage/` → `@beesolve/file-storage`
  - `packages/dmarc-parser/` → `@beesolve/dmarc-parser`
  - `packages/dmarc-reports/` → `@beesolve/dmarc-reports`
  - `packages/dmarc-consumer/` → `@beesolve/dmarc-consumer`
  - `packages/helpers-dsql/` → `@beesolve/dsql-helpers`
  - `packages/service-email-dashboard/` → `@beesolve/email-service-dashboard`
  - `packages/realtime-core/` → `@beesolve/realtime-core`
  - `packages/realtime-client/` → `@beesolve/realtime-client`
  - `packages/realtime-server/` → `@beesolve/realtime-server`

## Build

- Build tool: bunup
- Publish in topological order via `scripts/publish.ts`

## DynamoDB

- Always pass marshall options when creating `DynamoDBDocumentClient`:
  ```ts
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient(), {
    marshallOptions: {
      removeUndefinedValues: true,
      convertEmptyValues: false,
    },
  });
  ```
- When using `ConditionExpression: "attribute_not_exists(...)"` to prevent overwrites on a table with a composite key (pk + sk), always check BOTH key attributes:
  ```ts
  ConditionExpression: "attribute_not_exists(pk) AND attribute_not_exists(sk)";
  ```
  Using only `attribute_not_exists(pk)` would prevent writing items with the same pk but different sk values.

## Valibot

- Valibot schema is the single source of truth for any shape that is validated. Never hand-write an `interface`/`type` next to a schema that describes the same data. Derive it: `export type CreateUploadProps = v.InferInput<typeof createUploadSchema>` (`InferOutput` when the schema transforms or applies defaults). Put JSDoc on the schema keys.
- Hand-written types are for shapes with no schema (return values, injected clients, callbacks).
- This requires `"isolatedDeclarations": false` in the package `tsconfig.json`, because `typeof schema` cannot be emitted under isolated declarations.

- For string literal unions, use `v.picklist` with an `as const` array — never `v.union([v.literal(...), ...])`:
  ```ts
  // Correct
  export const userTypes = ["admin", "user"] as const;
  export type UserType = (typeof userTypes)[number];
  v.object({ type: v.picklist(userTypes) });

  // Wrong — do not use v.union for string literal sets
  const userType = v.union([v.literal("admin"), v.literal("user")]);
  ```
- Reserve `v.union` for unions of different types (objects, numbers, mixed schemas)
