# ADR-001: Why This Package Exists

## Status

Accepted

## Context

A browser app has no visibility into errors on user devices. Server logs show nothing about a failed render or an unhandled rejection in the browser. Hosted error trackers solve this but need a client script from a third party, send user data off the AWS account and charge per event. The apps in this ecosystem already run behind CloudFront with `@beesolve/auth-service` sessions, so the pieces for a small self-hosted solution exist. An ad hoc version seen in a production app only logs to CloudWatch, which cannot group, count or track errors.

## Decision

Provide `@beesolve/client-errors`:

- a tiny browser function that listens for global errors and posts them,
- a report Lambda behind the host's CloudFront distribution that stores reports in DynamoDB with a TTL,
- a standalone dashboard that groups errors and tracks a status per group.

This package owns the report endpoint, the table data model and the dashboard. The host app keeps its own authentication and distribution. Server-side error capture, source map symbolication and alerting are out of scope.

## Rationale

### 1. One reusable piece instead of per-app code

Every app needs the same listener, endpoint, retention and grouping. A package keeps the limits, the fingerprint and the table layout in one place.

### 2. Reuses existing infrastructure

Authentication is `@beesolve/auth-service`, origin protection is `@beesolve/lambda-function-url-protection`, storage is DynamoDB with TTL. No new service has to be operated.

### 3. Data model shared by two runtimes

The report Lambda and the dashboard server both use `src/model.ts`, so schemas and key layout cannot drift.

## Consequences

- Data stays in the owner's AWS account and expires automatically.
- Features of hosted trackers (source maps, alerts, breadcrumbs) are not available.
- The dashboard has its own users and distribution, which adds a second deployment per project.

## Alternatives Considered

### Hosted error tracker

Rejected: third-party script, data leaves the account, per-event cost.

### Log to CloudWatch only

Rejected: no grouping, no status, hard to review without writing Logs Insights queries.
