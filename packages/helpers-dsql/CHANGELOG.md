# @beesolve/dsql-helpers

## 0.2.0

### Minor Changes

- 23f5c8a: Roles without `tables` no longer receive migration-tool history tables (`__reylo_migrations`, `__drizzle_migrations`). New `DsqlCluster` prop `excludeTables` (manifest field `excludeTables`) replaces that default list. Behaviour change: the next `reconcileAccess` revokes privileges existing roles still hold on these tables. A role that lists such a table in `tables` keeps it.

## 0.1.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.

## 0.1.0

### Minor Changes

- c0deff5: Initial release: `DsqlCluster` CDK construct with per-function, per-table database roles (`grantRead`, `grantWrite`, `grantReadWrite`, `grant`), an access manifest in SSM, `reconcileAccess` to apply it in both directions, migration repair helpers, and `createDsqlDatabase` for Lambda.
