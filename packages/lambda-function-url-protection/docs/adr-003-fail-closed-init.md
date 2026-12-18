# ADR-003: Throw at Init When ORIGIN_TOKEN Is Missing

## Status

Accepted (supersedes ADR-002)

## Context

ADR-002 made enforcement opt-in: when `ORIGIN_TOKEN` was unset or empty, the wrappers passed every request through. A typo in the variable name or deployment drift on a token-protected function therefore removed the protection without any signal, and the Function URL became publicly invocable.

## Decision

`protectFetch` and `protectHandler` read `ORIGIN_TOKEN` when they are called. If it is unset or empty they throw an `Error`. Otherwise every request is checked against the token, and a missing or mismatched `x-origin-token` header is rejected with a 403.

## Rationale

### 1. Fail-closed on misconfiguration

Throwing at module load fails the cold start, so a broken deployment is visible immediately instead of running unprotected.

### 2. Explicit opt-out

A handler that must also run behind a non-token origin is simply not wrapped for that deployment. The choice is visible in code instead of being implied by an absent variable.

## Consequences

- Breaking change: consumers that wrap a handler and deploy it without `ORIGIN_TOKEN` now fail at init.
- Shared handlers that serve both token and non-token origins must choose the wrapper per deployment.

## Alternatives Considered

### Explicit `enforce: false` option

Rejected as extra API surface. Not wrapping the handler expresses the same intent.
