# How to: Get started with the DMARC dashboard

> Full working example: https://github.com/BeeSolve/packages/tree/main/packages/samples/dmarcReports

## Prerequisites

- A deployed `@beesolve/dmarc-reports` ingestion pipeline
- A deployed `@beesolve/dmarc-consumer` (the dashboard reads its DynamoDB table)
- `@beesolve/auth-service` for email-code sign-in
- A CDK app (`aws-cdk-lib` + `constructs`), SES configured in the region

## Steps

### 1. Install

```sh
bun add @beesolve/dmarc-dashboard @beesolve/dmarc-reports @beesolve/dmarc-consumer @beesolve/auth-service
```

```sh
npm install @beesolve/dmarc-dashboard @beesolve/dmarc-reports @beesolve/dmarc-consumer @beesolve/auth-service
```

### 2. Wire the pipeline, then the dashboard

Only `./cdk` is exported. Build ingestion, consumer, and auth, then pass the
consumer and auth to `DmarcDashboard`. `FRONTEND_URI` is the CloudFront URL.

```ts
import { AuthGateway } from "@beesolve/auth-service/cdk";
import { DmarcConsumer } from "@beesolve/dmarc-consumer/cdk";
import { DmarcDashboard } from "@beesolve/dmarc-dashboard/cdk";
import { DmarcReports } from "@beesolve/dmarc-reports/cdk";

new DmarcReports(stack, "DmarcReports", { recipient: "rua@dmarc.example.com" });
const consumer = new DmarcConsumer(stack, "DmarcConsumer");

const auth = new AuthGateway(stack, "Auth", {
  stage: "prod",
  frontendUri: process.env.FRONTEND_URI!,
  allowSignUp: false,
  authorizerCache: "disabled",
});

new DmarcDashboard(stack, "DmarcDashboard", {
  auth,
  consumer,
  emailSender: { name: "DMARC Dashboard", emailAddress: "noreply@example.com" },
});
```

### 3. Optional: live job status

Add `realtime: { scope: "dmarc-prod" }` to the `DmarcDashboard` props. The domain page then
updates when an IP backfill or DNS refresh finishes. See the README section "Live updates".

### 4. Deploy

```sh
bunx cdk deploy
```

The dashboard serves a SvelteKit app on Lambda behind CloudFront, enforces the
auth cookie, and shows per-domain pass/fail stats and paginated report timelines.

### 5. Create the first admin

Open `/setup` on the deployed URL right after the deploy and enter the admin email address.
Setup is claimed by the first browser that submits the form:

1. The first submit atomically writes a `system#config` / `setup-pending` item to the table and sets a random token in an `HttpOnly`, `SameSite=Strict` cookie (`__Host-SETUP`, `Secure`). Only the SHA-256 of the token is stored.
2. Every further submit must present that cookie. Other browsers get a 403 and cannot create an admin, so concurrent requests can no longer create two admins.
3. The auth account and the admin user are created, then the `setup` item is written and the cookie removed.

If creating the admin fails (the page shows an error), reload `/setup` in the same browser and submit again. The cookie lasts 7 days.

**Residual risk.** The claim is first come, first served. Whoever reaches `/setup` first on a fresh deployment becomes the admin, and the owner then sees "Setup was already started from another browser". Open `/setup` immediately after the first deploy. To recover from a claim you do not recognize, delete the item with `pk = system#config` and `sk = setup-pending` from the table (and the admin user and auth account if they were created), then run setup again. The same recovery applies if the cookie is lost or expires. See ADR-006 in the repository for the reasoning.

## Common Pitfalls

- First deploy is chicken-and-egg: set `FRONTEND_URI` to a placeholder, deploy, then redeploy with the real CloudFront URL.
- The dashboard renders nothing useful until `@beesolve/dmarc-consumer` has persisted reports — deploy ingestion and consumer first.
- Source-IP ASN/country columns show `—` until you configure an ipinfo.io key (see the README).
- The app sends a `Content-Security-Policy` header through SvelteKit's `kit.csp` (`script-src 'self'` with nonces, no inline styles except `style` attributes, same-origin connections for the realtime WebSocket). It is set by the app, not by `responseHeadersPolicy`, because SvelteKit needs per-request nonces for its inline scripts. Do not cache HTML responses at the CDN, or the nonce is reused. A `responseHeadersPolicy` you pass in can still add other security headers.

## See Also

- [README](../../README.md) — architecture, construct props, local development
- [Full example on GitHub](https://github.com/BeeSolve/packages/tree/main/packages/samples/dmarcReports)
