---
"@beesolve/analytics-dashboard": minor
---

The shared dashboard UI, server code and CDK wiring now come from the private `@beesolve/dashboard-kit`, which is bundled at build time. The existing resources keep their logical ids. The invitation e-mail wording now comes from the shared kit (the subject "You've been invited to Analytics Dashboard" is unchanged in meaning, and the em dashes in the body are now hyphens). New users are stored without a `domains` attribute, because analytics only ever stored `[]`; reads default to `[]`.

The dashboard Lambda now rejects requests that did not come through CloudFront. A generated `OriginToken` secret is set as `ORIGIN_TOKEN` on the handler and sent by CloudFront as the `x-origin-token` header, so direct calls to the `execute-api` URL get `403`. Only new resources are added; existing logical ids are unchanged.

The dashboard now serves a strict Content Security Policy without `unsafe-inline` for styles: inline `style` attributes were converted to classes, SVG and CSSOM. Unless you pass `responseHeadersPolicy`, the construct creates a CloudFront response headers policy (logical id `DashboardResponseHeadersPolicy...`) that sends `frame-ancestors`, `base-uri`, `form-action` and `object-src` as a real header. CloudFront allows 20 custom response headers policies per account, so pass a shared policy when many stacks live in one account. A custom `responseHeadersPolicy` replaces the default one, so it must set `frame-ancestors` and the other strict CSP security headers itself.

The dashboard handler now gets `ORIGIN` set to the `AuthGateway` frontend URI. Without it, `@beesolve/lambda-fetch-api` built request URLs from the API Gateway host and SvelteKit rejected every form and remote function call as cross-site with `403`.
