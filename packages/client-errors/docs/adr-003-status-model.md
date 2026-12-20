# ADR-003: Status Model and Derived "Regressed"

## Status

Accepted

## Context

Errors are grouped by a fingerprint. Users of the dashboard need to mark groups as being worked on, fixed or not worth tracking. A fixed error that appears again should not stay hidden. The report Lambda is write-only on events and is invoked on every error, so it should not read status items.

## Decision

- Statuses are `new`, `inProgress`, `resolved` and `ignored`.
- No status item means `new`. Setting `new` deletes the item. Other statuses write a `GROUP#<fingerprint>` / `state` item with `status`, `changedAt`, `changedBy` and a TTL refreshed on every change.
- A `resolved` group with an occurrence newer than `changedAt` is shown as `new` with a "regressed" chip. This is derived when the dashboard reads. Nothing is written by the report Lambda. `inProgress` and `ignored` are never changed automatically.
- Statuses for a page of groups are read with one `batchGet` over the status keys.
- Any signed-in dashboard user can change a status.

## Rationale

### 1. Write path stays cheap

Deriving "regressed" on read keeps the report Lambda free of reads and conditional writes.

### 2. No stored state to drift

A stored regressed flag could disagree with the events. The comparison of two timestamps cannot.

### 3. Statuses expire with their events

The state item TTL is `ttlDays` from the last change, so a status never outlives the events it describes.

## Consequences

- A group that is `resolved` and has no new events stays `resolved` until its status item expires, then shows as `new` if it occurs again.
- Fingerprint collisions merge groups. The fingerprint ignores digits, hex runs and line numbers, so unrelated errors with identical messages and first frames are grouped.
- Status changes are not attributed beyond the last change (`changedBy`).

## Alternatives Considered

### Report Lambda reopens resolved groups

Rejected: needs a read or conditional update on every report and write access to status items.

### Separate status table

Rejected: a second table and a second grant for little gain; the key prefixes keep the items apart.
