# @beesolve/client-errors

Browser error reporting for apps behind CloudFront: a silent report endpoint that stores errors in DynamoDB, and a dashboard that groups them.

> [!WARNING]
> **Pre-1.0 — unstable API.** This package is `0.x` and under active
> development. Breaking changes can land in any `0.x` release without a major
> version bump. Pin an exact version and review the changelog before upgrading.
> Once the API stabilizes and the package reaches `1.0.0`, it follows semantic
> versioning and this notice is removed.

Start with the [Getting Started guide](./docs/how-to/getting-started.md), then [SvelteKit](./docs/how-to/sveltekit.md) or [React SPA](./docs/how-to/spa.md).

## Browser runtime

The browser entry (`@beesolve/client-errors`) has no runtime dependencies and imports nothing.

```ts
import { reportClientErrors, reportError } from "@beesolve/client-errors";

reportClientErrors({ release: "abc123" });

// React error boundary or SvelteKit handleError
reportError(error);
```

`reportClientErrors` registers `error` and `unhandledrejection` listeners once and returns a function that removes them. `reportError` does nothing until `reportClientErrors` has been called.

| Option              | Default         | Description                                                 |
| ------------------- | --------------- | ----------------------------------------------------------- |
| `endpoint`          | `/report-error` | Path or absolute URL, must match the construct `reportPath` |
| `release`           | none            | Version string stored with each report                      |
| `maxReportsPerPage` | `10`            | Reports sent per page load                                  |
| `filter`            | none            | Return `false` to drop an error                             |

Reports are sent with `fetch` (`POST`, `credentials: "same-origin"`, `keepalive`). Failures are swallowed, identical message and stack pairs are sent once per page, and a cross-origin `Script error.` without a stack is ignored.

## CDK

`@beesolve/client-errors/cdk` has two constructs because the report endpoint and the dashboard live on different distributions with different auth. `aws-cdk-lib` and `constructs` are optional peer dependencies.

```ts
import { ClientErrorsDashboard, ClientErrorsReporter } from "@beesolve/client-errors/cdk";

const reporter = new ClientErrorsReporter(this, "ClientErrors", {
  auth: hostAuth,
  distribution: hostDistribution,
});

new ClientErrorsDashboard(dashboardStack, "ClientErrorsDashboard", {
  auth: dashboardAuth,
  reporter,
  emailSender: { name: "Client Errors", emailAddress: "no-reply@example.com" },
});
```

`ClientErrorsReporter` creates the errors table, the report Lambda and one behavior on the host distribution. The behavior matches exactly `reportPath`, allows all methods, disables caching, redirects to HTTPS and attaches no response headers policy. The origin request policy forwards all cookies and the `user-agent` and `CloudFront-Viewer-Country` headers. It does not forward `Host`, which a Function URL rejects, so CloudFront's "all viewer headers" behaviors are not used. The Lambda has read-only access to the host sessions table and write-only access to the errors table.

| Prop            | Type               | Default         | Description                                                  |
| --------------- | ------------------ | --------------- | ------------------------------------------------------------ |
| `auth`          | `AuthGateway`      | required        | The host app's gateway, whose session cookie is verified     |
| `distribution`  | `Distribution`     | required        | The host app's distribution, receives one behavior           |
| `reportPath`    | `string`           | `/report-error` | Exact path, starts with `/`, no trailing slash, no wildcards |
| `ttlDays`       | `number`           | `90`            | Retention in days, positive integer                          |
| `isProd`        | `boolean`          | `false`         | Enables point-in-time recovery of the errors table           |
| `removalPolicy` | `RemovalPolicy`    | `RETAIN`        | Removal policy of the errors table                           |
| `warmer`        | `LambdaKeepActive` | none            | Keeps the report Lambda warm                                 |

The instance exposes `table` and `ttlDays`. Invalid `reportPath` or `ttlDays` throw an `Error` at construct time.

`ClientErrorsDashboard` creates the SvelteKit site on its own distribution, a users table, sign-in e-mails and the auth events consumer. It gets read and write access to the errors table because it stores status items. When the reporter is in another stack, CDK adds the cross-stack reference.

| Prop                    | Type                     | Default           | Description                                                                                                                                                                                             |
| ----------------------- | ------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`                  | `AuthGateway`            | required          | The dashboard's own gateway, separate from the host's                                                                                                                                                   |
| `reporter`              | `ClientErrorsReporter`   | required          | Supplies the errors table and `ttlDays`                                                                                                                                                                 |
| `emailSender`           | `{ name, emailAddress }` | required          | Sender of the sign-in e-mails                                                                                                                                                                           |
| `responseHeadersPolicy` | `IResponseHeadersPolicy` | strict CSP policy | Attached to the default and static asset behaviors. The default sends `frame-ancestors`, `base-uri`, `form-action` and `object-src` as a real header (CloudFront allows 20 custom policies per account) |

The instance exposes `distribution`. Because the dashboard distribution is created by the construct, set the `frontendUri` of `dashboardAuth` to its URL after the first deploy.

## How it works

- The report endpoint is a Lambda Function URL added as one behavior to the host app's CloudFront distribution. It reads the host's `__Host-SID` cookie and verifies it read-only with `@beesolve/auth-service`.
- The handler itself always answers `204` with an empty body. CloudFront or Lambda can still return a 5xx or 429 on a timeout or throttling.
- A wrong method, a missing or invalid session, an oversized or wrong-shaped body and a rate-limited user are dropped silently, without a log line. Only thrown errors (invalid JSON, DynamoDB failures, session lookup errors) are logged with `console.error`.
- Bodies over 16 KB are dropped. Over-long fields are truncated to the limits in `clientErrorLimits`.
- Each user may report 100 errors per hour.
- Events live in one DynamoDB table with a TTL (`CLIENT_ERRORS_TTL_DAYS`, default 90). Statuses of error groups (`new`, `inProgress`, `resolved`, `ignored`) are stored in the same table.

## Dashboard

A SvelteKit dashboard (`dist/build`, served with `kit-on-lambda`) with its own sign-in, users and first-run `/setup`, built on `@beesolve/dashboard-kit`.

- `/` lists errors grouped by fingerprint. Stat cards show open (new, including regressed), in progress, occurrences and distinct users. Tabs filter by status with counts and open on new plus in progress. The range is 24 hours, 7 days, 30 days or the full retention (`CLIENT_ERRORS_TTL_DAYS`).
- `/group/<fingerprint>` shows the status control, who changed it and when, a "Regressed" chip when a resolved error occurred again, and the latest occurrences with stack, URL, user agent, country, release and the host app user id. The detail page reads every UTC day partition within the retention window (one query per day, in parallel).
- Any signed-in dashboard user can change a status. `/users` is for admins.

| Variable                            | Description                        |
| ----------------------------------- | ---------------------------------- |
| `CLIENT_ERRORS_TABLE_NAME`          | Errors table                       |
| `CLIENT_ERRORS_TTL_DAYS`            | Retention in days                  |
| `CLIENT_ERRORS_USERS_TABLE`         | Dashboard users table              |
| `CLIENT_ERRORS_USERS_REVERSE_INDEX` | `reverse` index of the users table |

## Lambda environment

| Variable                   | Description                         |
| -------------------------- | ----------------------------------- |
| `CLIENT_ERRORS_TABLE_NAME` | Errors table                        |
| `CLIENT_ERRORS_TTL_DAYS`   | Retention in days (default `90`)    |
| `ORIGIN_TOKEN`             | Set by `protectedFunctionUrlOrigin` |

The `BEESOLVE_AUTH_*` variables come from `auth.grantSessionVerifyAccess(handler)`.

## Security model

- The report endpoint accepts a request only with a valid host session cookie, verified read-only against the host's sessions table. Requests without a session get `204` and are dropped.
- A user with a valid session can only add rows. Each user may add 100 reports per hour, a body is capped at 16 KB and every field is truncated to the limits in `clientErrorLimits`. The endpoint has no read path, so a signed-in user of the host app cannot read any stored report.
- The report Lambda has write-only access to the errors table and read-only access to the host sessions table.
- Reading and status changes happen only in the dashboard, which has its own `AuthGateway`, its own users and first-run `/setup`. Host users get no dashboard access from their host session.
- The Function URL sits behind `@beesolve/lambda-function-url-protection`, so a direct call without the origin token gets `403`. The `ClientErrorsDashboard` handler sits behind the same token, which CloudFront sends to the auth API Gateway origin, so a direct `execute-api` call gets `403`.

## Status model

Each error group (identified by its fingerprint) has one of four statuses: `new` (default), `inProgress`, `resolved` and `ignored`. A `resolved` group with an occurrence newer than the status change is shown as `new` with a "Regressed" chip. The regression is derived on read, nothing is rewritten. Any signed-in dashboard user can change a status. See ADR-003 in the repository for the reasoning.

## Non-goals

- Server-side error capture. Lambda errors already go to CloudWatch.
- Source map symbolication of minified stacks.
- E-mail alerts on new error groups.
- Status notes, comments and assignees.
- Breadcrumbs of recent user actions and release-to-error correlation.
- Reporting from visitors without a host session. Unauthenticated reports are dropped on purpose.
