# ADR-005: Realtime Job Status

## Status

Accepted

## Context

The domain page starts two background jobs, an IP backfill and a DNS refresh. The tasks worker in `@beesolve/dmarc-consumer` records `started`, `finished` or `failed`, but the page showed the status only as of its last load. Users had to reload to see a job finish.

`@beesolve/realtime-server` can push messages from a Lambda to the browser over IoT Core behind the CloudFront distribution. Two constraints shape its use here. The auth-service session `userId` is an email address, which is not a valid realtime id. Realtime has no per-group authorization from the session, so a broadcast reaches every signed-in user, while the dashboard restricts non-admin users to their own domains.

## Decision

- `DmarcDashboard` takes an optional `realtime: { scope }`. When set, it creates a `Realtime` construct with the auth-service authorizer and adds it to the distribution. Without it nothing changes.
- The tasks worker broadcasts `jobRunChanged` (`dmarc/job-run-changed`, defined in `@beesolve/dmarc-consumer/realtime`) in a `finally` after each job. The payload is empty.
- The domain page subscribes and re-runs its `getDomainOverview` query on each message. It also refreshes after the connection comes back, because messages are best effort.
- The auth-service realtime authorizer hashes a session `userId` that is not topic-safe (`h-` plus SHA-256 hex), so the authorizer accepts email-based ids.

## Rationale

### 1. No domain in the payload

A broadcast cannot be limited to the users of one domain, so naming the domain would show other tenants which domains had jobs. An empty payload leaks nothing. The cost is that a page refetches on a job of another domain. Jobs are rare and user-triggered, so the extra read is small.

### 2. The query stays the source of truth

The message is a signal, not data. The refetch goes through `requireDomainAccess`, so a missed, duplicated or foreign message cannot show wrong or unauthorized data.

### 3. Opt-in infrastructure

Realtime adds an IoT endpoint, an authorizer Lambda and a CloudFront behavior. Existing deployments stay unchanged until they set `realtime`.

## Consequences

- Publishing failures are logged and swallowed, so a realtime outage never fails a job.
- Only `finished` and `failed` are pushed. A second user does not see `started` until their next load.
- Targeting a single user needs the same id mapping as the authorizer, which is not exported yet.
- `@beesolve/dmarc-consumer` now depends on `@beesolve/realtime-server`, `@beesolve/realtime-core` and `@aws-sdk/client-iot-data-plane`, because the tasks module is shared with the SDK bundle.

## Alternatives Considered

### Poll the status

Needs no infrastructure, but adds a request every few seconds per open page while a job runs.

### Per-user or per-domain messages

Would avoid the extra refetch and the broadcast. It needs the authorizer to return domain groups for each user, and admins hold many domains, which can exceed the policy size limit.

### Publish the status in the payload

Saves the refetch but sends domain names and counts to every connected user.
