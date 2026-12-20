# ADR-002: Silent Report Endpoint With Read-Only Session Verification

## Status

Accepted

## Context

The report endpoint receives data from every browser of the host app, including broken and hostile clients. It must not become a way to probe sessions, flood the table or slow the page down. It sits behind the host's CloudFront distribution, so it sees the host's `__Host-SID` cookie.

## Decision

- The handler always answers `204` with an empty body, for every outcome: wrong method, no or invalid session, invalid JSON, wrong shape, oversized body, rate limit, storage failure and thrown errors. Failures are logged with `console.error` only. The only other status is the `403` from `protectFetch` on direct invocation without the origin token.
- The session is verified with `SessionAuthorizer.verify({ cookieHeader })`, which never rotates the session or sets cookies. The Lambda gets `auth.grantSessionVerifyAccess`, which is read-only.
- The body is read as text and capped at 16 KB before `JSON.parse`. Long string fields are truncated to `clientErrorLimits`, not rejected, so a long stack still produces a report.
- Each user is limited to 100 reports per hour with an `UpdateItem ADD` on `RATE#<userId>` / `<yyyy-mm-ddThh>` with a 2 hour TTL. Reports above the limit are dropped.
- The report Lambda only writes events. It never reads or writes group status items.

## Rationale

### 1. Nothing to learn from responses

A uniform response gives an attacker no signal about session validity or validation rules. The browser ignores the response anyway.

### 2. Reporting must not affect the host app

The client never retries and never surfaces failures. A server that answers uniformly and quickly keeps the page unaffected.

### 3. Read-only verification

Rotation would need to deliver `Set-Cookie` through a `204` that nobody reads, and would add writes to the session table from an endpoint that is not the app. Verification is enough to identify the user.

### 4. Truncate instead of reject

Minified stacks vary in length. Rejecting would lose exactly the reports that are hardest to reproduce.

## Consequences

- Operators learn about dropped reports only from logs.
- Errors from signed-out users are not stored.
- The rate limit is a fixed constant in v1.
- The per-user counter adds one write per accepted report.

## Alternatives Considered

### Meaningful status codes

Rejected: reveals validation and session state to clients, and the client cannot act on them.

### `authorize` with cookie rotation

Rejected: write access to sessions and cookies that cannot be delivered.

### Rate limiting with WAF

Rejected for v1: per-IP limits do not match per-user limits and add cost per distribution.
