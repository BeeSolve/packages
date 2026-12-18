# Security audit

Scope: every directory under `packages/` (29 packages, non-test source). Method: manual code review of the security-relevant paths (auth, crypto, input parsing, outbound requests, IAM and infrastructure defaults, UI trust boundaries), targeted grep for risky APIs (`eval`, `child_process`, `innerHTML`, `{@html}`, `Scan`, wildcard IAM, `fetch(`, `decodeURIComponent`, SQL string building), and `bun audit` for dependencies.

Not covered: runtime/penetration testing, deployed AWS configuration, third-party service behavior, a line-by-line read of every file. `packages/samples` was only skimmed. Packages marked "reviewed lightly" got a pattern scan and a read of their entry points. Each finding cites a file so it can be verified.

Severity: High = exploitable by an unauthenticated or low-privilege party with real impact. Medium = needs a precondition or limited impact. Low = hardening or defense in depth.

## Summary

| #   | Severity | Package                                                           | Finding                                                                                               |
| --- | -------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1   | High     | dmarc-dashboard, service-email-dashboard                          | `/setup` is public: first visitor becomes admin; setup race creates extra admins                      |
| 2   | High     | service-auth                                                      | `redirectTo` check allows `/\host` and `/<tab>/host` (open redirect)                                  |
| 3   | High     | dmarc-parser                                                      | No decompression size limit on attacker-supplied gzip/zip (zip bomb)                                  |
| 4   | Medium   | service-auth                                                      | `resolveSessionUserId` does not check session expiry                                                  |
| 5   | Medium   | service-email                                                     | Attachment `publicUrl` fetch: SSRF, no `ok` check, unbounded body                                     |
| 6   | Medium   | file-storage                                                      | Multipart upload does not enforce size; no upload size cap; any content type allowed by default       |
| 7   | Medium   | lambda-function-url-protection                                    | Fails open when `ORIGIN_TOKEN` is unset                                                               |
| 8   | Medium   | service-auth                                                      | Authorizer returns Allow for invalid and expired sessions, cached by TTL                              |
| 9   | Medium   | lambda-fetch-api                                                  | Request URL built from `Host` header when `ORIGIN` is unset                                           |
| 10  | Medium   | realtime-server                                                   | `iot:Connect` granted on `*` (client-id takeover)                                                     |
| 11  | Medium   | cdk-constructs                                                    | `StaticWebsite` bucket policy relies on a spoofable Referer secret                                    |
| 12  | Low      | hmac                                                              | Key and algorithm not validated; locale-dependent param sort in `url.ts`                              |
| 13  | Low      | action-tokens                                                     | Token values stored in plaintext; value-lookup path does not consume uses on unknown values           |
| 14  | Low      | service-auth                                                      | 6-digit OTP with 3 tries per token; throttle is per email only                                        |
| 15  | Low      | service-auth                                                      | WebAuthn: user verification flag not required                                                         |
| 16  | Low      | service-auth                                                      | Cookie parsing with `split("=")`, session ids stored unhashed                                         |
| 17  | Low      | dmarc-dashboard                                                   | Invite email interpolates unescaped domains into HTML                                                 |
| 18  | Low      | dashboards                                                        | No Content-Security-Policy configured                                                                 |
| 19  | Low      | analytics-processor                                               | Wildcard IAM resources; CLI interpolates `--external-location` into SQL; purge deletes whole prefix   |
| 20  | Low      | file-storage, cdk-email-alarms, dmarc-reports, lambda-keep-active | Wildcard IAM resources on actions that do not support resource scoping (acceptable, documented below) |
| 21  | Low      | aws-env-loader                                                    | Cache file in shared `tmpdir()` with default permissions                                              |
| 22  | Low      | ip-info                                                           | Outbound lookup has no timeout, sequential per IP                                                     |
| 23  | Low      | dependencies                                                      | `bun audit`: 1 moderate (semver ReDoS), 1 low (minimatch), both transitive                            |
| 24  | Low      | realtime-client / core                                            | Chunked message body up to 32 MiB buffered in memory                                                  |

## Status and decisions

Updated after the first fix round (PR #164) and the follow-up round. "Fixed" means merged to `main`.

| #   | Status       | Notes                                                                                                                                                                                                                                                                                                           |
| --- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Fixed        | Claim-token setup flow in `dmarc-dashboard` and `service-email-dashboard` (ADRs 006 and 004); `analytics-dashboard` in the follow-up. Low exposure because dashboards are deployed separately on random `cloudfront.net` domains. Residual risk: the first caller still holds the claim and recovery is manual. |
| 2   | Fixed        | Shared `redirectToSchema`.                                                                                                                                                                                                                                                                                      |
| 3   | Fixed        | 10 MiB limits, entry cap, bounds checks.                                                                                                                                                                                                                                                                        |
| 4   | Fixed        | `resolveSessionUserId` uses `verify()`.                                                                                                                                                                                                                                                                         |
| 5   | Fixed        | HTTPS only, private addresses rejected, streamed byte cap. The S3 branch has no prefix because `fileId` is a random key in a dedicated bucket.                                                                                                                                                                  |
| 6   | Not started  | See open questions.                                                                                                                                                                                                                                                                                             |
| 7   | Fixed        | Throws at init without `ORIGIN_TOKEN` (ADR-003 supersedes ADR-002).                                                                                                                                                                                                                                             |
| 8   | Documented   | Design choice: the authorizer allows invalid sessions so apps can redirect to sign-in. Documented in `service-auth` `docs/how-to/security.md`.                                                                                                                                                                  |
| 9   | Partly fixed | Null check added, `ORIGIN` documented, `ORIGIN` set in seven samples. The three dashboards do not know their own URL and do not set it yet (see open questions).                                                                                                                                                |
| 10  | Not started  | See open questions.                                                                                                                                                                                                                                                                                             |
| 11  | Spike done   | Recommendation: move to OAC. Not implemented. See "Spike: OAC versus Referer".                                                                                                                                                                                                                                  |
| 12  | Fixed        |                                                                                                                                                                                                                                                                                                                 |
| 13  | Fixed        | Optional HMAC hashing of values (default off). Lookup by value only is documented as not for security or sensitive flows: with an unknown value there is no record to consume, so only a per-caller limit (IP or WAF) can throttle it.                                                                          |
| 14  | Documented   |                                                                                                                                                                                                                                                                                                                 |
| 15  | Not started  | Documented only. See open questions.                                                                                                                                                                                                                                                                            |
| 16  | Fixed        | Optional session id hashing (default off), first-`=` cookie parsing, opt-in `allowedOrigins` prop for an `Origin` check (off by default because locale-specific domains can reach one deployment).                                                                                                              |
| 17  | Fixed        |                                                                                                                                                                                                                                                                                                                 |
| 18  | Fixed        | CSP through SvelteKit `kit.csp`. Not browser-tested.                                                                                                                                                                                                                                                            |
| 19  | Not started  | See open questions.                                                                                                                                                                                                                                                                                             |
| 20  | Not started  | See open questions.                                                                                                                                                                                                                                                                                             |
| 21  | Fixed        |                                                                                                                                                                                                                                                                                                                 |
| 22  | Fixed        | Timeout in round one, lookup cap in the follow-up.                                                                                                                                                                                                                                                              |
| 23  | Partly fixed | `semver` upgraded and GitHub Actions pinned to commit SHAs. The low `minimatch` finding stays: the vulnerable copy is bundled inside `aws-cdk-lib` and clears with a newer `aws-cdk-lib`.                                                                                                                       |
| 24  | Accepted     | Publishers are trusted.                                                                                                                                                                                                                                                                                         |

### Open questions (not started)

- **#6 `file-storage` upload limits.** Proposed: sign `ContentLength` into each `UploadPart` URL, run `HeadObject` after `CompleteMultipartUpload` and delete the object if the size differs from the declared one, and add an optional `maxSize`. Document that `complete`, `abort` and `signUploadParts` are not bound to the user who started the upload, so apps must authorize them. Do we want all three?
- **#10 `realtime-server` `iot:Connect` on `*`.** AWS documents that a second client with the same client ID disconnects the first (`DUPLICATE_CLIENTID`). The ID is `rt-<random UUID>` and clients cannot subscribe to the lifecycle topics, so an attacker has no way to learn a victim's ID. This was not tested against a real IoT endpoint. Proposed: scope `iot:Connect` to `client/rt-*`, document the rest and downgrade the finding. A per-user prefix would change the client ID format and needs the principal passed to the client. Is that acceptable?
- **#15 `service-auth` WebAuthn.** `passkeyAuthOptions` asks for `userVerification: "preferred"` and the server does not check the UV flag. Proposed: switch to `"required"` and reject in `passkeyAuthComplete` when the UV flag is unset. Registration already requires UV. Do we want to enforce UV at sign-in?
- **#19 `analytics-processor`.** Proposed: scope Athena actions to the workgroup ARN and Glue actions to database and table ARNs; validate `--external-location` against `^s3://[a-z0-9.-]+/[A-Za-z0-9/_-]*$`; require `--yes` for the purge; add a timeout and size cap to the sitemap fetch.
- **#20 `lambda-keep-active`.** Proposed: add the condition `aws:ResourceTag/keepActive = true` to `lambda:InvokeFunction`, matching the tag the construct already sets. Needs a check on a real function that Lambda honors the condition for `InvokeFunction`. `tag:GetResources` has to stay on `*`.

### Open questions (continued)

- **Dashboards and `ORIGIN` (#9).** `dmarc-dashboard`, `service-email-dashboard` and `analytics-dashboard` cannot set `ORIGIN` themselves: they take no frontend URL, and using the distribution domain would create a circular reference and be wrong with a custom domain. Options: an optional `origin` prop on each construct, or a public `frontendUri` field on `AuthGateway`. Also: should `samples/emailVerify` get a `frontendUri` env var?
- **Implement #11.** The spike recommends OAC. Do we implement it (breaking, major bump)? See below.

## Spike: OAC versus Referer (#11)

Run on profile `shared-dev`, eu-central-1, one CloudFormation stack (deleted afterwards, nothing left in the account). A is the current pattern (S3 website endpoint, Referer bucket policy, custom origin header). B is a private bucket with CloudFront OAC (S3 REST origin) and a viewer-request CloudFront Function for directory index and SPA fallback. Both used CachingOptimized and Price Class 100. Objects: 50 B page, 5.4 KB asset, 1 MiB asset. Measured with curl from one machine, n=30, A and B interleaved. This is one run from one location.

**Reason for the Referer design.** No stated reason exists in the code, README, docs, ADRs or git history. "OAC is slower" is not recorded anywhere. The construct uses website-endpoint features: index document, subdirectory index and the `/docs` to `/docs/` redirect. SPA and MPA 404 handling comes from CloudFront `errorResponses`.

**Latency (ms).**

| object | cache | sys | TTFB median | TTFB p95 | total median | total p95 |
| ------ | ----- | --- | ----------- | -------- | ------------ | --------- |
| page   | miss  | A   | 88          | 98       | 88           | 99        |
| page   | miss  | B   | 108         | 154      | 109          | 155       |
| page   | hit   | A   | 39          | 42       | 39           | 42        |
| page   | hit   | B   | 41          | 52       | 41           | 52        |
| small  | miss  | A   | 95          | 104      | 95           | 104       |
| small  | miss  | B   | 100         | 120      | 100          | 120       |
| small  | hit   | A   | 40          | 44       | 40           | 44        |
| small  | hit   | B   | 41          | 48       | 41           | 48        |
| big    | miss  | A   | 95          | 106      | 154          | 167       |
| big    | miss  | B   | 100         | 119      | 170          | 191       |
| big    | hit   | A   | 42          | 46       | 100          | 111       |
| big    | hit   | B   | 40          | 45       | 82           | 103       |

Hits are equal within noise. Misses cost B 5 to 20 ms at the median, paid once per object per edge location.

**Security.** A: the bucket policy status is `IsPublic: true`. The website endpoint returns 403 without the Referer and 200 with it. The same secret also reads the bucket through the plain REST endpoint, so the policy opens the whole bucket. The secret sits in the origin config and the synthesized template, and rotating it needs a deploy. B: `IsPublic: false`, direct REST access and a guessed Referer both return 403, and access is granted only through the distribution's `AWS:SourceArn`.

**Functional differences of OAC.**

| case                  | A                 | B                                                                  |
| --------------------- | ----------------- | ------------------------------------------------------------------ |
| `/`                   | 200               | 200                                                                |
| `/docs/`              | 200               | 200 (function appends `index.html`)                                |
| `/docs`               | 302 to `/docs/`   | 301 from the function, which must know which paths are directories |
| `/nested/route` (SPA) | 200 `index.html`  | 200 `index.html`                                                   |
| `/missing.js`         | 200 HTML fallback | 404 (needs `s3:ListBucket` for the OAC principal)                  |

Not available on the REST origin: website routing rules, `x-amz-website-redirect-location` and the website error document. The construct uses none of them. The MPA custom 404 page was tested in a second spike (below).

**Recommendation.** Move `StaticWebsite` to a private bucket with `S3BucketOrigin.withOriginAccessControl` and remove `refererId`. Add a viewer-request function for directory index, plus the SPA rewrite in SPA mode. `@beesolve/cdk-constructs` is at 1.2.0 and `refererId` is a public prop, so removing it is a breaking change and needs a major bump. Keep the website endpoint only as an opt-in if someone needs routing rules or per-object redirects. Commit 8bcf6d8 already moved dmarc-dashboard to a REST origin with OAC through kit-on-lambda, so there is precedent.

**MPA custom 404 spike.** Reproduced `multiPageApplication` mode (404 mapped to `/404.html` with status 404, 5 minute TTL) on A and on four OAC variants. The construct has no directory-index function today because the website endpoint does that work, so B uses a minimal viewer-request rewrite (`/x/` and `/x` to `/x/index.html`, no redirect).

| URL                                                                                    | A (website + Referer)         | B2 (OAC + `s3:ListBucket`)    | B1 (OAC, no ListBucket) |
| -------------------------------------------------------------------------------------- | ----------------------------- | ----------------------------- | ----------------------- |
| `/`, `/about/`, `/blog/post-1/`, `/assets/app.js`                                      | 200                           | 200                           | 200                     |
| `/about`                                                                               | 302 to `/about/`              | 200 (rewrite, no redirect)    | 200                     |
| missing page, nested, `.js`, `/about/missing`, missing dir with trailing slash, `?x=1` | 404 with the `/404.html` body | 404 with the `/404.html` body | 403 with raw S3 XML     |
| HEAD on a missing page                                                                 | 404 `text/html`               | 404 `text/html`               | 403 `application/xml`   |

- B3 (no ListBucket, both 403 and 404 mapped to `/404.html` with status 404) also serves the 404 page, but a mapped 403 is not negatively cached, so every missing-path request reaches S3, and real 403s such as a broken bucket policy are shown as 404 pages.
- A redirect function (`/x` to `/x/`) turns every missing extensionless path into a 301 before the 404 and drops the query string. Not recommended.
- With `s3:ListBucket` granted only through `AWS:SourceArn`, no bucket listing leaked (`/?list-type=2` serves the home page).
- Error caching: a missing key stays 404 for about 5 minutes after the file is uploaded, on A and B2 alike.
- CSP and nosniff are applied to the 404 page in all variants. `permissions-policy` is missing on every 404 and on function-generated redirects, including A, because the viewer-response function does not run on custom error bodies. This gap exists today and is independent of OAC. Moving the header into the response headers policy fixes it.

**Conclusion.** OAC has no functional gap in MPA mode. The construct change needs:

1. A directory-index rewrite function. `/about` then serves 200 directly instead of a 302, so relative links on such a page resolve against `/`. Mention this in the changeset.
2. `s3:ListBucket` on the bucket ARN for the distribution only (`AWS:SourceArn`). This is the minimal-privilege option and behaves like A, including the 5 minute negative cache. Keep it in all modes, including `customErrorPage: false`.
3. `S3BucketOrigin.withOriginAccessControl` instead of `HttpOrigin`. Drop `refererId`, `websiteIndexDocument` and the Referer policy statement.
4. SPA mode needs its own rewrite. It was only tested in the first spike with a hand-written function.

## High

### 1. Public `/setup` lets the first visitor become admin (dmarc-dashboard, service-email-dashboard)

`src/hooks.server.ts` lists `/setup` in `publicPaths`. `src/lib/remote/setup.remote.ts` `completeSetup` accepts any email while `setup.isComplete()` is false, creates the auth account, creates a user with `type: "admin"`, and only then calls `markComplete`.

- Anyone who reaches a freshly deployed dashboard before the owner can register their own email as admin and sign in with an emailed code.
- `isComplete()` and `markComplete()` are not atomic. `markComplete` has a conditional put, but it runs after the admin user and auth account were already created. Two concurrent requests both create an admin; the loser gets a 500 but its admin user stays.

Recommendation: gate setup behind a deploy-time secret or an env-provided admin email (create the first admin from CDK/env, remove the public route), or write the `setup` marker first with the conditional put and create the admin only if that write succeeds.

### 2. Open redirect via `redirectTo` (service-auth)

`src/handlers/signInComplete.ts`, `passkeyAuthComplete.ts`, `signOut.ts`, `endImpersonation.ts` validate `redirectTo` with `decodeURIComponent` followed by `/^\/(?!\/)/`. The regex rejects `//host` but accepts `/\evil.com` and `/%09/evil.com` (decoded to `/<tab>/evil.com`). Browsers normalize `\` to `/` and strip tab/newline in URLs, so the 303 `Location` header can send the user to another origin after login.

A malformed percent sequence also makes `decodeURIComponent` throw inside the valibot transform, which returns a 500 instead of a 400.

Recommendation: do not decode before checking; parse with `new URL(value, "https://placeholder")`, require `url.origin === "https://placeholder"` and a path starting with a single `/`, and reject `\`, tabs and control characters. Share one schema instead of four copies.

### 3. Decompression bombs in `dmarc-parser`

`src/decompress.ts` calls `gunzipSync` and `inflateRawSync` without `maxOutputLength`. The input is an email attachment received from the internet, so an attacker can send a small gzip or zip that expands to gigabytes and exhausts Lambda memory. The zip reader also trusts offsets and sizes from the archive (`readUInt32LE` at attacker-controlled positions; out-of-range reads throw but the stored-entry size is not compared with the buffer).

Recommendation: pass `{ maxOutputLength }` (for example 10 MiB) to both zlib calls, cap the attachment size before decompressing, cap `totalEntries`, and check that each declared size fits within the buffer. `fast-xml-parser` is `^5.12.1` with default entity handling; keep `processEntities` limits at their defaults and avoid enabling `allowBooleanAttributes`/DOCTYPE parsing.

## Medium

### 4. Session expiry not checked in `resolveSessionUserId` (service-auth)

`api.ts` `resolveSessionUserId` reads the session with `sessions.getOne(sid)` and returns `userId` for the passkey register endpoints. Unlike `authorize()`/`verify()` it never compares `expiresAt` with now. DynamoDB TTL deletion can lag by up to 48 hours, and session rotation shortens the old session to a 30 second `expiresAt`, so an expired or rotated-out cookie can still register a passkey on the account. Use `verify()` from `src/authorize.ts`.

### 5. Attachment fetch in `service-email`

`src/handler.ts` fetches `item.publicUrl` (validated only as `v.string()` in `src/validation.ts`) and attaches the response to an outgoing email.

- SSRF: the URL can point at internal or link-local addresses (the Lambda container credentials endpoint, VPC hosts). The response body is then emailed to the recipient.
- The response status is not checked, so an error page becomes an attachment.
- The size check relies on `content-length`; a response without it (chunked) is read fully with `arrayBuffer()`.
- The `s3` branch reads `Key: item.fileId` from the configured bucket with no prefix restriction.

The queue producer is trusted code, so exposure depends on whether callers pass user-supplied URLs. Recommendation: require `https:`, reject private/link-local/loopback targets after DNS resolution, check `response.ok`, stream with a byte cap, and restrict the S3 key prefix.

### 6. File upload limits (file-storage)

- `src/multipart.ts`: `UploadPart` presigned URLs do not bind a content length, and `CompleteMultipartUpload` does not verify the assembled size against the declared `size`. Declared size is only used to compute part counts, so a client can upload more than it declared.
- No maximum object size option exists for single or multipart uploads (the single PUT signs `ContentLength`, which is good, but nothing caps the number).
- `allowedContentTypes` is optional. When unset, `text/html`, `image/svg+xml` and `application/xml` are accepted. The CloudFront response headers policy sets `nosniff`, but `contentDisposition` is `inline` only for the allow-listed inline types, so the main residual risk is HTML/SVG served from a shared origin if an app opts them into `inlineContentTypes`.
- The content type is client-declared and never sniffed. `malwareScan` is opt-in.
- Multipart `complete`, `abort` and `signUploadParts` take `identifier` and `uploadId` from the caller with no binding to the user who started the upload. Apps must authorize this themselves; the DOCS should say so.

Good: identifiers are 32 random bytes (`createIdentifier`) and validated by `parseIdentifier` before key construction, the bucket blocks public access, enforces SSL and uses managed encryption, and filenames are sanitized for `Content-Disposition`.

### 7. `lambda-function-url-protection` fails open

`runtime.ts` `expectedToken()` returns `null` when `ORIGIN_TOKEN` is unset or empty, and `protectFetch`/`protectHandler` then call the handler unguarded. A missing env var (typo, deployment drift) silently removes the protection. Recommendation: throw at init when the variable is missing, or make "disabled" an explicit option. The comparison itself uses `timingSafeEqual` with a length check, which is fine.

### 8. Authorizer allows invalid sessions (service-auth)

`authorizer.ts` `toIamPolicy` returns `Effect: "Allow"` for every result, including `invalid` and `expired`, and puts the JSON result into the context. This is a design choice so the app can redirect to sign-in, but any backend behind this authorizer that forgets to check `context.session.type === "valid"` is open. With `authorizerCache` set, an `Allow` result is also reused for the cache TTL, so a revoked session keeps working for that long. Document both clearly and prefer `disabled` or short TTL for sensitive APIs. The resource wildcard is limited to `<stage>/*` of the same API, which is reasonable.

### 9. Request URL from `Host` header (lambda-fetch-api)

`src/util.ts` `awsEventURL` uses `ORIGIN` when set, otherwise `X-Forwarded-Proto` and the `Host` header. Behind CloudFront without a forwarded `Host` this is the execute-api domain; if an app forwards a client-controlled `Host`, SvelteKit's `url.origin` and any generated links (password-reset style emails, redirects) take the attacker value. `X-Forwarded-Proto` can downgrade to `http` the same way. Recommendation: make `ORIGIN` required in the SvelteKit samples and mention it in DOCS. `event.headers` is dereferenced without a null check (`event.headers["X-Forwarded-Proto"]`), which throws for events without headers.

### 10. `iot:Connect` on `*` (realtime-server)

`src/policy.ts` grants `iot:Connect` on resource `*`. An authenticated user can connect with any client id, and IoT disconnects the existing connection that uses the same id, so one user can kick another if they learn the id (`rt-<uuid>`, not guessable but not secret either). Receive is correctly limited to `scope/<group>/*` topics and no `iot:Publish` is granted. Recommendation: scope Connect to `client/<prefix>*` with a per-user prefix derived from `principalId`.

### 11. `StaticWebsite` Referer secret (cdk-constructs)

`src/staticWebsite.ts` makes the S3 bucket readable by principal `*` when the `aws:Referer` header matches `refererId`. Referer is client-controlled; anyone who learns the value (it is in the synthesized template and CloudFormation console) can read the bucket directly. Also: no `enforceSSL`, CORS `allowedOrigins: ["*"]`, and the only response header added is `permissions-policy` (no HSTS, `nosniff`, frame or referrer policy). Recommendation: use CloudFront Origin Access Control with a private bucket, and attach a managed security-headers response policy.

## Low

### 12. `hmac`

- `Buffer.from(preSharedKey, "hex")` silently truncates at the first invalid hex character and accepts an empty key. Validate the key is hex and at least 32 bytes.
- `algorithm` is a free string (`md5`/`sha1` accepted). Restrict to SHA-256/384/512.
- `url.ts` sorts query params with `localeCompare`, which depends on ICU/locale. Signer and verifier on different runtimes can disagree. Use a code-unit comparison.
- Verification is correct otherwise: `timingSafeEqual`, length check, expiry check, signature covers the full URL (origin and path) with the signature param removed.

### 13. `action-tokens`

- Token `value` (OTP, challenge) is stored in plaintext and indexed by `value`. A DynamoDB read leak exposes live codes. Store a hash if values can be high-value.
- `use()` with `owner` consumes a use on a wrong value (good: brute-force protection). The value-only lookup (`owner == null`) returns `TokenDoesNotExistError` for unknown values without consuming anything, and reads from an eventually consistent index (`ConsistentRead: false`); rate-limit callers of that path.
- Validation errors are logged with `console.error(v.flatten(...))` on malformed items; make sure the item values are not part of the output.
- Timing-safe comparison, atomic conditional updates and TTL plus explicit expiry check are done correctly.

### 14. OTP strength (service-auth)

6 digits, 3 uses per token, 10 minute expiry. The attacker has to request the token themselves (the token id is returned to the requester), so the per-token success chance is about 3 in 1,000,000, and requests per email are throttled to one per cooldown (`createNewWithThrottling`). The throttle key is the email alone, so an attacker can also keep a victim in the cooldown window (nuisance). Consider an additional per-IP/WAF limit (WAF is optional, `waf` prop; default rate limit 100) and lengthen the code or lower the use count for high-risk apps.

### 15. WebAuthn checks (service-auth)

`passkeyAuthComplete` verifies type, origin, challenge (through a single-use action token), RP ID hash, user-present flag, signature and counter. It does not require the user-verified (UV) flag, does not check `crossOrigin`, and accepts a zero counter forever (`account.counter > 0 &&`). Acceptable for passkey-as-sign-in with `userVerification` set during options; confirm the options request `userVerification: "required"` where UV matters.

### 16. Session and cookie handling (service-auth)

- Cookies are well configured: `__Host-` prefix, `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`.
- `parseSid` and friends split on `=` and take index 1; safe for base64url tokens but breaks silently if the format changes (already noted in code).
- Session ids are the DynamoDB partition key in plaintext, so read access to the table equals live session takeover. Hash the id before storage if table read access is broader than the app.
- State-changing endpoints are POST-only with `SameSite=Strict`; there is no `Origin` header check as a second layer.
- `getBody` has no explicit size limit (API Gateway's 10 MB payload cap applies).
- Impersonation: `impersonate` in `sdkHandler.ts` accepts any `targetUserId`; authorization is left to the caller that holds the Lambda invoke permission. Keep invoke permission narrow.

### 17. HTML injection in invite email (dmarc-dashboard)

`src/lib/remote/users.remote.ts` `inviteUser` builds the email HTML with `${domains.join(", ")}`. Domains come from an admin form (`v.array(v.string())`) and are not checked against the known domain list. Admin-only, so low risk; escape the values or validate them against `domains.list()`.

### 18. No Content-Security-Policy (dashboards)

None of `dmarc-dashboard`, `service-email-dashboard`, `analytics-dashboard` set a CSP (the packages expose a `responseHeadersPolicy` prop, so this can be added at the CDN). No `{@html}` was found in the packages, and the email body viewer uses `<iframe sandbox="" srcdoc>`, which is good. A CSP would limit impact of any future XSS.

### 19. `analytics-processor`

- `cdk.ts` grants Athena and Glue actions on `*`. Athena workgroup and Glue database ARNs can be scoped.
- `src/athena.ts` interpolates `hourKey`/`dayKey`/`monthKey` into SQL; each is validated with strict patterns first, which is adequate.
- `command/compact.ts` interpolates `--external-location` into a `CREATE TABLE ... external_location = '...'` statement and `purgeS3Location` deletes every object under that prefix. This is an operator CLI, but a mistyped or quote-containing value is destructive. Validate against `^s3://[a-z0-9.-]+/[A-Za-z0-9/_-]*$`, and require confirmation before purging.
- `src/sitemap.ts` fetches a configured URL with no timeout or size cap and extracts `<loc>` with a regex (no XML entity expansion risk, but no limits).

### 20. Wildcard IAM resources (informational)

`file-storage/cdk.ts` (`cloudfront:CreatePublicKey` etc.), `dmarc-reports/cdk.ts` (`ses:SetActiveReceiptRuleSet`), `lambda-keep-active/index.ts` (`lambda:InvokeFunction`, `tag:GetResources`). The CloudFront and SES actions do not support resource-level scoping for these calls. `lambda:InvokeFunction` on `*` for the keep-active function can be limited to the tagged functions' ARNs or an account/region pattern; today any function in the account can be invoked by that role.

### 21. `aws-env-loader`

`src/cache.ts` writes the cache to `tmpdir()/aws-env-loader/<project>-<stage>-<fingerprint>.json` with default permissions and a predictable name. On a shared machine another local user can pre-create or modify the file and inject environment values (resource names, URLs) into the developer's command. The code stores only non-secret values; create the directory with mode `0700`, write with mode `0600`, and verify ownership. `spawnCommand` passes the merged environment to a child as designed. Secrets are not cached.

### 22. `ip-info`

`lookupIpInfo` uses `encodeURIComponent` on the IP and a bearer header (good) but has no fetch timeout, and `enrichMany` looks up addresses one after another. Add `AbortSignal.timeout` and a cap on lookups per call. API responses are validated with valibot.

### 23. Dependencies

`bun audit` (run in this audit) reports 2 findings, both transitive and dev/build-time: `semver` ReDoS (moderate, via `@changesets/cli` and `aws-cdk-lib`) and `minimatch` cache-key issue (low, via `aws-cdk-lib`). `bun audit fix` can resolve them within ranges. The publish workflow uses npm OIDC trusted publishing (`id-token: write`), which is good; pin third-party actions to commit SHAs for supply-chain hardening (`actions/*`, `oven-sh/setup-bun`, `changesets/action` use floating tags).

### 24. `realtime-client` / `realtime-core`

The chunk protocol lets a publisher announce bodies up to 32 MiB and 4096 chunks, which the client buffers before parsing. Publishers are trusted (server-side), so this is a resource-use concern only. Payloads are validated against the channel schema via `parsePayload`. Topic and group ids are restricted to `[A-Za-z0-9_-]`, which prevents topic injection. `Math.random` is used only for reconnect jitter.

## Reviewed with no significant findings

- `helpers`, `helpers-dynamo`, `sqs-handler`, `lint-config`: small utility code with no network, crypto or injection surface found.
- `helpers-dsql`: queries go through Drizzle; the only string-built SQL is migration tracking, which interpolates schema/table names from package constants and numeric values (`Number(...)`). IAM auth tokens are generated per connection.
- `image-optimizer`: `pathToKey` rejects `.`, `..`, empty and slash-containing decoded segments and requires a configured prefix; the CloudFront function also rejects traversal; width/height are capped (8192), DPR and quality bounded; responses use `no-store` for errors. Output size and decode of untrusted images happen in the native module, which was not reviewed.
- `image-optimizer`, `file-storage`, `service-email`, `dmarc-reports` buckets: `enforceSSL`, managed encryption, and (file-storage) block-public-access are set. `autoDeleteObjects` with `RemovalPolicy.DESTROY` is hard-coded in `image-optimizer` and `dmarc-reports` buckets; fine for derived data, review for `dmarc-reports` which stores received mail.
- `dmarc-dashboard`, `service-email-dashboard`, `analytics-dashboard` (`dmarc-consumer` and `dmarc-reports` only by pattern scan): per-domain authorization in remote functions uses `requireDomainAccess`/`requireAdmin`; all non-public routes are behind `authGuard` in `hooks.server.ts`.
- `cdk-email-alarms`, `samples`: no secrets or risky runtime code found in the files scanned (`samples` was only skimmed).

## Suggested order of work

1. Findings 1, 2, 3 (exploitable without credentials).
2. Findings 4, 7 (small code changes, close fail-open and stale-session paths).
3. Findings 5, 6, 9, 10, 11 (add limits and scoping; some need API additions, so use changesets and the pre-1.0 rules).
4. Remaining low-severity items as hardening.
