# How to: Get started with the email service dashboard

> Full source: https://github.com/BeeSolve/packages/tree/main/packages/service-email-dashboard

## Prerequisites

- A deployed `@beesolve/email-service` (the dashboard projects its EventBridge delivery events)
- `@beesolve/auth-service` for email-code sign-in
- A CDK app (`aws-cdk-lib` + `constructs`), SES configured in the deployment region

## Steps

### 1. Install

```sh
bun add @beesolve/email-service-dashboard @beesolve/auth-service @beesolve/email-service
```

```sh
npm install @beesolve/email-service-dashboard @beesolve/auth-service @beesolve/email-service
```

### 2. Build an AuthGateway, then the dashboard

Only the `./cdk` entry is exported. Construct an `AuthGateway` first and hand it to
`EmailServiceDashboard`. `FRONTEND_URI` is the CloudFront URL (see first-deploy note).

```ts
import { AuthGateway } from "@beesolve/auth-service/cdk";
import { EmailServiceDashboard } from "@beesolve/email-service-dashboard/cdk";

const auth = new AuthGateway(stack, "Auth", {
  stage: "prod",
  frontendUri: process.env.FRONTEND_URI!,
  allowSignUp: false,
  authorizerCache: "disabled",
});

new EmailServiceDashboard(stack, "Dashboard", {
  auth,
  emailSender: { name: "Email Dashboard", emailAddress: "noreply@example.com" },
});
```

The construct provisions its own DynamoDB projection table, the SvelteKit app on
Lambda behind CloudFront, an OTP email sender, and an event-ingest Lambda that
reads delivery events off the account `default` bus.

### 3. Deploy

```sh
bunx cdk deploy
```

The dashboard builds its sent-log projection from the delivery lifecycle
(`EmailSentSuccess` / `EmailSentFailure` plus SES bounce / complaint / delivery
events) — it never reads the email service's own storage.

### 4. Create the first admin

Open `/setup` on the deployed URL right after the deploy and enter the admin email address.
Setup is claimed by the first browser that submits the form:

1. The first submit atomically writes a `system#config` / `setup-pending` item to the table and sets a random token in an `HttpOnly`, `SameSite=Strict` cookie (`__Host-SETUP`, `Secure`). Only the SHA-256 of the token is stored.
2. Every further submit must present that cookie. Other browsers get a 403 and cannot create an admin, so concurrent requests can no longer create two admins.
3. The auth account and the admin user are created, then the `setup` item is written and the cookie removed.

If creating the admin fails (the page shows an error), reload `/setup` in the same browser and submit again. The cookie lasts 7 days.

**Residual risk.** The claim is first come, first served. Whoever reaches `/setup` first on a fresh deployment becomes the admin, and the owner then sees "Setup was already started from another browser". Open `/setup` immediately after the first deploy. To recover from a claim you do not recognize, delete the item with `pk = system#config` and `sk = setup-pending` from the table (and the admin user and auth account if they were created), then run setup again. The same recovery applies if the cookie is lost or expires. See ADR-004 in the repository for the reasoning.

## Common Pitfalls

- First deploy is chicken-and-egg: set `FRONTEND_URI` to a placeholder, deploy, then redeploy with the real CloudFront URL.
- SES configuration-set event destinations can only target the account `default` bus, so the delivery-events rule is always bound there (the dashboard has no `eventBusName` prop).
- For local dev, set `DEV_USER_EMAIL` to a real user so the faked session resolves a role.
- The app sends a `Content-Security-Policy` header through SvelteKit's `kit.csp` (`script-src 'self'` with nonces; `style-src` allows `'unsafe-inline'` and `img-src` allows `https:` so the sandboxed email preview, which inherits the policy, renders sent HTML). It is set by the app, not by `responseHeadersPolicy`, because SvelteKit needs per-request nonces for its inline scripts. Do not cache HTML responses at the CDN, or the nonce is reused. A `responseHeadersPolicy` you pass in can still add other security headers.

## See Also

- [README](../../README.md) — architecture, construct props, and local development
- [@beesolve/email-service](https://github.com/BeeSolve/packages/tree/main/packages/service-email) — the service whose events this dashboard projects
