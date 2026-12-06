# Improvement: keep migration-tool tables out of role grants

Status: implemented, except the optional drift helper at the end.

## Problem

The access reconciler (`src/access/plan.ts`) grants a role's privileges on every table of the
schema when the role has no `tables` list:

```ts
const scopedTables = new Set(role.tables ?? state.tables);
```

`state.tables` (read in `src/access/state.ts`) includes the migration tool's history table. With
Reylo Migrate that is `public.__reylo_migrations`. A role such as `app_readwrite` therefore gets
`SELECT, INSERT, UPDATE, DELETE` on it, `app_read` gets `SELECT`.

Verified on a cluster (as admin):

```sql
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_name = '__reylo_migrations' and grantee like 'app%';
-- app_read SELECT; app_readwrite SELECT, INSERT, UPDATE, DELETE
```

Impact: a compromised application role can rewrite the migration history (mark a pending
migration as applied, delete rows so a deploy re-runs a migration). The application never needs
this table. It violates the least-privilege goal stated in the README.

Roles that list `tables` explicitly are not affected. Only roles that rely on the "all tables"
default are.

## Proposed change

1. In `src/access/state.ts` (or in `plan.ts` where `state.tables` is used) exclude known
   migration-tool tables from the "all tables" scope:
   - `__reylo_migrations` (Reylo Migrate, schema `public`)
   - `__drizzle_migrations` (drizzle-kit/orm migrator, schema `drizzle` by default, but exclude
     the name in any schema)
2. Add an optional manifest/CDK field so other tools can be excluded without a code change, for
   example `DsqlCluster` prop `excludeTables?: ReadonlyArray<string>` written into the access
   manifest (`src/access/manifest.ts`) and read by `plan.ts`. Default value: the two names above.
3. Revoke on upgrade: because `plan.ts` already computes `extra` privileges per table
   (`held` minus `desired`) and emits `tableRevokes`, an excluded table that still carries
   privileges from an earlier run should be revoked too. Make sure the plan visits excluded
   tables that exist in the database for revoking, but never for granting. Expected result of
   the first reconcile after upgrading: `REVOKE ... ON __reylo_migrations FROM app_read,
   app_readwrite;` and a clean plan afterwards.
4. Do not fail when the excluded table does not exist.

## Tests to add (`tests/`)

- Role without `tables`, state contains `__reylo_migrations`: plan has no grant for it.
- Role without `tables`, state contains `__reylo_migrations` and the role already holds
  privileges on it: plan contains the revoke, second run is empty (idempotent).
- Role with an explicit `tables` list naming `__reylo_migrations`: decide and test (probably
  keep the explicit request, it is the user's choice; document it).
- `excludeTables` custom name works; default names apply when the prop is omitted.
- `__drizzle_migrations` in schema `drizzle` is excluded while the schema is not the managed one
  (check how `schema` is handled in `state.ts`).

## Docs and changelog

- README "How access works": one sentence that migration-tool history tables are never granted
  to app roles.
- `CHANGELOG.md`: behaviour change (existing deployments lose these grants on the next
  reconcile, which is the intended fix). Pre-1.0, so a minor bump is acceptable.
- Cross-link with the Reylo issue "migration history table shares the schema with application
  tables" (`reylo-issues.md` in the consuming project): if Reylo moves its table to its own
  schema, the reconciler default stays correct either way.

## Related, separate topic: grants and Reylo drift detection

Reylo Migrate fingerprints table grants and reports every reconciler grant as drift
("This database was changed outside its migrations"). That is a Reylo issue (a way to ignore
grants/roles is needed), not something this package can fix, but this package could help
consumers: export a small helper (for example `isManagedGrantDrift(reyloOutput, manifest)`) that
returns true when every drift line is a `+ grant <table> <role>:<privileges>` for a role and
tables declared in the manifest. Consumers currently hand-roll this parsing. Optional, only
worth doing if Reylo does not add the ignore option.
