# How to: Get Started with Client Errors

> Full working example: https://github.com/BeeSolve/packages/tree/main/packages/samples/clientErrors

## Prerequisites

- A host app behind a CloudFront `Distribution`, signed in with `@beesolve/auth-service` (an `AuthGateway`).
- A second `AuthGateway` for the dashboard. The dashboard has its own users and never shares the host's sessions.
- An SES-verified sender address for the dashboard's sign-in e-mails.

## Steps

### 1. Install

```sh
bun add @beesolve/client-errors
```

or `npm install @beesolve/client-errors`.

### 2. Add the reporter to the host distribution

`ClientErrorsReporter` creates the errors table, the report Lambda and one exact-path behavior (default `/report-error`) on the host distribution. The Lambda verifies the host's session cookie read-only.

`hostStack` is the stack of the host app. The dashboard goes in a different stack, `dashboardStack`, see the next step.

```ts
import { ClientErrorsDashboard, ClientErrorsReporter } from "@beesolve/client-errors/cdk";

const reporter = new ClientErrorsReporter(hostStack, "ClientErrors", {
  auth: hostAuth,
  distribution: hostDistribution,
});
```

Records live for 90 days by default. Change it with `ttlDays`. Set `isProd: true` to enable point-in-time recovery of the table.

### 3. Add the dashboard in its own stack

`dashboardStack` is a stack separate from `hostStack`.

```ts
new ClientErrorsDashboard(dashboardStack, "ClientErrorsDashboard", {
  auth: dashboardAuth,
  reporter,
  emailSender: { name: "Client Errors", emailAddress: "no-reply@example.com" },
});
```

Create `ClientErrorsDashboard` in a different stack than the host app. Each `AuthGateway` adds a Lambda@Edge function named `EdgeBodyHash` to the stack's edge stack, so two gateways in one stack fail at synth with "There is already a Construct with name 'EdgeBodyHash'". Pass the `reporter` instance across stacks, CDK adds the cross-stack reference to the errors table.

`dashboardAuth` is a separate `AuthGateway` whose `frontendUri` is the dashboard's CloudFront URL. The construct creates that distribution itself, so its URL is known only after the first deploy.

### 4. First deploy

The dashboard URL does not exist before the first deploy.

1. Set `frontendUri` of `dashboardAuth` to a placeholder (for example from an env var such as `FRONTEND_URI`) and deploy.
2. Read the dashboard's CloudFront URL from the stack outputs, set `frontendUri` to it and deploy again.

### 5. Create the first admin

Open `https://<dashboard-url>/setup`. Enter the admin e-mail, then sign in with the code sent to it. Further users are invited under `/users`. Any signed-in dashboard user can change error statuses.

### 6. Call the runtime in the browser

```ts
import { reportClientErrors } from "@beesolve/client-errors";

reportClientErrors({ release: "1.4.2" });
```

Call it once, as early as possible. The `endpoint` option must equal the construct's `reportPath` (both default to `/report-error`). For frameworks see [SvelteKit](./sveltekit.md) and [React SPA](./spa.md).

## Expected behavior

The endpoint is silent. The handler itself always answers `204` with an empty body, whether the report was stored or not. CloudFront or Lambda can still return a 5xx or 429 on a timeout or throttling.

Most dropped requests leave no log line: a wrong method, a missing or invalid host session, a body over 16 KB, a body of the wrong shape and a rate-limited user (100 reports per hour) all end in `204` with nothing stored and nothing logged. Only thrown errors are logged with `console.error` in the report Lambda: invalid JSON, DynamoDB failures and session lookup errors.

If reports are missing, first check that the user is signed in to the host app on the same origin and that the request carries the session cookie. An empty Lambda log does not mean the request succeeded. Look at the log for `client-errors: report failed` only to find storage or session lookup problems.

## Common Pitfalls

- The browser must send the host session cookie. `reportClientErrors` uses `credentials: "same-origin"`, so the endpoint has to be served from the same origin as the app.
- `reportPath` and the runtime `endpoint` must match, otherwise reports go to the app's default behavior.
- Placing the construct and the distribution in different stacks creates a cross-stack reference. Create the reporter where both the `AuthGateway` and the `Distribution` can be referenced, see [React SPA](./spa.md).

## See Also

- [SvelteKit](./sveltekit.md)
- [React SPA](./spa.md)
- [Full example](https://github.com/BeeSolve/packages/tree/main/packages/samples/clientErrors)
