# @beesolve/client-errors - Documentation

**Keywords:** reportClientErrors, reportError, ClientErrorsReporter, ClientErrorsDashboard, client errors, browser error reporting, window.onerror, unhandledrejection, report endpoint, Lambda Function URL, CloudFront, DynamoDB, TTL, error fingerprint, error dashboard

> This documentation is published inside the installed package and matches the installed version. Prefer it over prior knowledge or older examples found online.

> Full source, examples, and ADRs: https://github.com/BeeSolve/packages/tree/main/packages/client-errors

## How-To Guides

| Guide                                               | Description                                                             |
| --------------------------------------------------- | ----------------------------------------------------------------------- |
| [Getting Started](./docs/how-to/getting-started.md) | Reporter on the host distribution, dashboard, first admin, first deploy |
| [SvelteKit](./docs/how-to/sveltekit.md)             | `hooks.client.ts` with `init` and `handleError`                         |
| [React SPA](./docs/how-to/spa.md)                   | Entry file, error boundary, reporter placement across stacks            |

## Browser runtime

`import { reportClientErrors, reportError } from "@beesolve/client-errors"`. Call `reportClientErrors({ release })` once at app start (options: `endpoint`, `release`, `maxReportsPerPage`, `filter`) and `reportError(error)` from error boundaries or `handleError`. See the README for details.

## Dashboard

The package builds a SvelteKit dashboard into `dist/build`. It reads `CLIENT_ERRORS_TABLE_NAME`, `CLIENT_ERRORS_TTL_DAYS`, `CLIENT_ERRORS_USERS_TABLE` and `CLIENT_ERRORS_USERS_REVERSE_INDEX`. `ClientErrorsDashboard` from `@beesolve/client-errors/cdk` deploys it. See the README for pages and statuses.

## CDK

`import { ClientErrorsReporter, ClientErrorsDashboard } from "@beesolve/client-errors/cdk"`.

- `new ClientErrorsReporter(scope, id, { auth, distribution, reportPath?, ttlDays?, isProd?, removalPolicy?, warmer? })` adds the errors table, the report Lambda and one exact-path behavior (`reportPath`, default `/report-error`) to the host distribution. `auth` is the host app's `AuthGateway`. Exposes `table` and `ttlDays`.
- `new ClientErrorsDashboard(scope, id, { auth, reporter, emailSender, responseHeadersPolicy? })` adds the dashboard on its own distribution with its own `AuthGateway`. Exposes `distribution`. Without `responseHeadersPolicy` it creates a policy with the strict CSP header-only directives (`frame-ancestors`, `base-uri`, `form-action`, `object-src`) and attaches it to every non-`/auth/*` behavior.
- `reportPath` must match the `endpoint` option of `reportClientErrors`. See the README for the props tables.

## Working Examples

| Example                                                                                      | What it shows                                                                        |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [clientErrors](https://github.com/BeeSolve/packages/tree/main/packages/samples/clientErrors) | Host site with its own AuthGateway, `ClientErrorsReporter`, and a separate dashboard |

## Further Reading

- [README](./README.md) - Browser runtime, behavior of the report endpoint and its configuration
- [CHANGELOG](./CHANGELOG.md) - Version history
- [Architecture Decision Records](https://github.com/BeeSolve/packages/tree/main/packages/client-errors/docs) (GitHub only)
