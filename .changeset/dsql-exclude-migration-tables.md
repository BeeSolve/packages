---
"@beesolve/dsql-helpers": minor
---

Roles without `tables` no longer receive migration-tool history tables (`__reylo_migrations`, `__drizzle_migrations`). New `DsqlCluster` prop `excludeTables` (manifest field `excludeTables`) replaces that default list. Behaviour change: the next `reconcileAccess` revokes privileges existing roles still hold on these tables. A role that lists such a table in `tables` keeps it.
