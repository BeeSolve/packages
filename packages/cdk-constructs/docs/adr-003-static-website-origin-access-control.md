# ADR-003: StaticWebsite uses a private bucket with CloudFront Origin Access Control

## Status

Accepted

## Context

`StaticWebsite` served an S3 website endpoint through CloudFront. The bucket policy allowed `s3:GetObject` to principal `*` when the `aws:Referer` header matched `refererId`, and CloudFront sent that value as a custom origin header. Referer is client-controlled. The secret is readable in the synthesized template and by anyone with `cloudfront:GetDistribution`, it cannot be rotated without a deploy, and it opens the whole bucket through the plain REST endpoint too (security audit finding #11). CloudFront also talked to the website endpoint over HTTP only.

A spike (private bucket + OAC versus the Referer design, Price Class 100, CachingOptimized) showed identical cache-hit latency and 5 to 20 ms slower cache misses, paid once per object per edge location. No reason for the Referer design was recorded anywhere.

The website endpoint was also doing work implicitly: directory index (`/about/` to `about/index.html`) and the `/about` to `/about/` 302.

## Decision

- The bucket is private (`BlockPublicAccess.BLOCK_ALL`, `enforceSSL`, S3-managed encryption) and CloudFront reads it through `S3BucketOrigin.withOriginAccessControl`. `refererId`, the website index document and the CORS rule are removed.
- The distribution gets an extra bucket policy statement: `s3:ListBucket` on the bucket ARN for `cloudfront.amazonaws.com` with an `AWS:SourceArn` condition on the distribution. CDK's OAC helper only generates `s3:GetObject` on `bucket/*`.
- One viewer-request CloudFront Function is built from code fragments in a fixed order: www redirect (only with `domain`), basic auth (only with `basicHttpAuthentication`), then the path rewrite.
- Multi-page mode rewrites `/x/` and extensionless `/x` to `/x/index.html`, without a redirect. Single-page mode rewrites `/`-terminated and extensionless paths to `/index.html` and passes paths whose last segment contains a `.` through. The SPA 404 to `/index.html` error response is removed.
- `permissions-policy` moves into the response headers policy as a custom header with `override: false`. The viewer-response function is removed.

## Rationale

### 1. The bucket is not readable from outside CloudFront

With OAC the only allow statements name the CloudFront service principal and the distribution ARN. The spike measured `IsPublic: false`, 403 for direct REST access and for a guessed Referer. OAC also uses HTTPS and SigV4 to the origin.

### 2. ListBucket makes missing keys return 404

Without `s3:ListBucket` S3 answers a missing key with 403. The MPA 404 page mapping would then not fire, and with `customErrorPage: false` users would see a raw 403 XML. Mapping 403 to the 404 page was the alternative, but S3's 403 responses are not negatively cached (a missing object became visible within 3 seconds after upload, against the 300 s error TTL), so every request for a missing path would reach S3. The spike checked that ListBucket leaks no listing through the distribution: query strings are not forwarded and `/` maps to `index.html`. It only changes S3's answer for missing keys.

### 3. One composed viewer-request function

CloudFront allows one function per event type per behavior. The previous code pushed a `Redirect` function and a `BasicAuth` function, both `VIEWER_REQUEST`. Checked against the previous source: CDK 2.278 does not throw and synthesizes both associations, so setting `domain` and `basicHttpAuthentication` together produced a template CloudFront cannot accept. The two features were never usable together. Adding a third viewer-request function for the rewrite would have made every combination fail, so the three fragments share one function. Order matters: redirect first (a wrong host never reaches auth), auth second against the original URI (so `prefixes` still match the URI the user requested), rewrite last. No user-controlled string is interpolated into the code except the base64 credential and the JSON-encoded prefixes, as before.

### 4. Rewrite instead of redirect for `/x`

A redirect function cannot know whether `/x` is a directory. In the spike every missing extensionless path returned 301 before the 404, and the query string was dropped. Rewriting costs one behavior change (no 302, relative links on `/about` resolve against `/`) and keeps 404s correct and cacheable.

### 5. SPA mode has no error response

With the rewrite in place, every route reaches `index.html` before S3. Keeping the 404 to `index.html` (200) error response would turn every missing asset into an HTML 200 cached for 365 days, which hides broken deploys and matches the behavior that kit-on-lambda dropped in commit 8bcf6d8. Removing it means a route whose last segment contains a `.` (for example `/users/john.doe`) now returns 404. This is the main accepted regression for SPAs.

### 6. CORS rule removed

`allowedOrigins: ["*"]` on the bucket only applies when S3 sees an `Origin` header. CachingOptimized does not forward `Origin`, and the bucket is no longer reachable directly, so the rule had no effect. Anyone who needs cross-origin reads of the site's assets would add a response headers policy CORS config on the distribution, not on the bucket.

### 7. permissions-policy in the headers policy

The viewer-response function did not run on custom error pages or on function-generated responses, so the header was missing on the 404 page and on redirects (observed in the spike). The response headers policy applies to those. Value and `override: false` are unchanged, and it removes a function invocation from every response.

## Consequences

- Closes audit finding #11. No shared secret, no public bucket policy, HTTPS to the origin.
- Breaking for consumers: `refererId` is removed and the behaviors above change. Needs a major version of `@beesolve/cdk-constructs`.
- Cache misses are 5 to 20 ms slower in the spike. Every request now runs a CloudFront Function, which the spike measured at about 1 ms.
- The website endpoint features (routing rules, `x-amz-website-redirect-location`, website error document) are no longer available. The construct used none of them.
- Existing stacks update in place (bucket website configuration and public access block are updatable properties). This was not deployed against an existing stack when the ADR was written.

## Alternatives Considered

### Keep the Referer design and rotate the secret

Rejected. Referer stays client-controlled and the bucket stays public.

### Map 403 to the 404 page instead of granting ListBucket

Rejected. It works for the MPA custom page but loses negative caching, and `customErrorPage: false` would still return 403.

### Redirect `/x` to `/x/` in the function

Rejected. Every missing extensionless path would answer 301 before the 404 and the query string would be dropped.

### Keep the SPA 404 to `index.html` error response

Rejected. It masks missing assets as HTML 200 responses. A future opt-in prop could restore it if a consumer needs the old behavior.

### Separate functions for redirect, auth and rewrite

Rejected. CloudFront allows one function per event type per behavior.

## References

- `docs/security-audit.md`, finding #11 and "Spike: OAC versus Referer"
- `service-auth/docs/adr-001-oac-over-origin-token.md` (OAC for Lambda function URLs)
