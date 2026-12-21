# @beesolve/client-errors

## 0.1.1

### Patch Changes

- 0d59af9: The Content Security Policy restricts `frame-src`, `media-src`, `worker-src` and `manifest-src` to `'self'`. `strictCsp()` from kit-on-lambda sets no `default-src`, so these directives had no restriction since the move to the strict policy. The dashboards load frames (the email preview), media, workers and manifests only from their own origin, so nothing changes for them.
- 0d59af9: `cdk synth` now fails with "auth.frontendUri is missing - the dashboard needs @beesolve/auth-service >= 2.4.0" when the `AuthGateway` passed as `auth` comes from an older `@beesolve/auth-service`. Before, the handler was deployed without `ORIGIN`, and SvelteKit rejected every form and remote function call with `403` ("Cross-site remote requests are forbidden").

## 0.1.0

### Minor Changes

- 7d6b2b8: New package for browser error reporting. `reportClientErrors()` captures global errors and unhandled rejections in the browser and posts them to a silent `204` report endpoint. The `ClientErrorsReporter` construct adds that endpoint to an existing CloudFront distribution: it verifies the host app session read-only, rate limits per user and stores errors in DynamoDB with a TTL (90 days by default). The `ClientErrorsDashboard` construct deploys a standalone dashboard that groups errors by fingerprint and tracks a `new`, `inProgress`, `resolved` or `ignored` status per group. The `ClientErrorsDashboard` Lambda rejects requests that did not come through CloudFront: an `OriginToken` secret is set as `ORIGIN_TOKEN` and sent as the `x-origin-token` header, so direct `execute-api` calls get `403`.

  The dashboard serves a strict Content Security Policy without `unsafe-inline` for styles. Unless you pass `responseHeadersPolicy`, `ClientErrorsDashboard` creates a CloudFront response headers policy (logical id `DashboardResponseHeadersPolicy...`) that sends `frame-ancestors`, `base-uri`, `form-action` and `object-src` as a real header. CloudFront allows 20 custom response headers policies per account, so pass a shared policy when many stacks live in one account. A custom `responseHeadersPolicy` replaces the default one, so it must set `frame-ancestors` and the other strict CSP security headers itself. The `ClientErrorsReporter` behavior on the host distribution still attaches no response headers policy.

  The dashboard handler gets `ORIGIN` set to the `AuthGateway` frontend URI, so forms and remote function calls pass SvelteKit's same-origin check behind API Gateway.

### Patch Changes

- 7d6b2b8: Require `kit-on-lambda` `^2.4.3`. Earlier 2.4.x releases fail every request on a custom CloudFront origin with `ORIGIN_TOKEN must be set to a non-empty value`.
- Updated dependencies [7d6b2b8]
  - @beesolve/auth-service@2.4.0
