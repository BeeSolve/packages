---
"@beesolve/cdk-constructs": major
---

`StaticWebsite` now serves a private S3 bucket through CloudFront Origin Access Control instead of the S3 website endpoint with an `aws:Referer` bucket policy (audit finding #11).

Breaking changes:

- Removed the `refererId` prop. Delete it from your `StaticWebsite` props.
- The bucket is no longer a website endpoint and no longer has a public bucket policy. Block Public Access is fully on, SSL is enforced, and the CORS rule (`allowedOrigins: ["*"]`) is removed. CloudFront never forwarded `Origin` to S3, so the rule had no effect through the distribution.
- Multi-page mode: `/about` no longer returns a 302 to `/about/`. A viewer-request function rewrites both `/about` and `/about/` to `/about/index.html` and serves 200. Relative links on `/about` now resolve against `/`.
- Single-page mode: the 404 to `/index.html` (200) error response is removed. Extensionless and directory paths are rewritten to `/index.html`, and paths whose last segment contains a `.` pass through. A missing asset such as `/missing.js` returns a real 404 instead of an HTML fallback, and a route whose last segment contains a `.` (for example `/users/john.doe`) is no longer served `index.html`.
- Missing keys return 404 in every mode (the distribution is granted `s3:ListBucket`), including `customErrorPage: false`, where the raw S3 404 XML is passed through.
- The `permissions-policy` header moved from a viewer-response function into the response headers policy (same value, `override: false`). It now also appears on the custom 404 page. The `SecurityHeaders` function is removed.
- The `Redirect` and `BasicAuth` functions are replaced by one `ViewerRequest` function that runs the www redirect, then basic auth, then the rewrite. Previously setting both `domain` and `basicHttpAuthentication` synthesized two viewer-request associations on one behavior, which CloudFront does not allow.

Migration: the change updates the bucket, distribution and functions in place (no bucket replacement is expected). The CloudFront Functions are replaced, and the distribution update takes a few minutes. Review `cdk diff` before deploying.
