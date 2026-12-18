# @beesolve/hmac

## 2.0.0

### Major Changes

- 77f0424: Breaking: `HmacSigner` now throws unless `preSharedKey` is hex and at least 32 bytes, and `algorithm` is restricted to `SHA256`, `SHA384` or `SHA512`. Signed URL query parameters are sorted by code unit instead of `localeCompare`, so URLs signed by earlier versions with mixed-case or non-ASCII parameter names no longer verify.

## 1.0.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

## 0.3.4

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.

## 0.3.3

### Patch Changes

- b7cfa56: Use constant-time comparison (`crypto.timingSafeEqual`) when verifying secrets to remove a timing side-channel.

  - `@beesolve/hmac`: `HmacSigner.isValidSignature` now compares the decoded signature bytes in constant time instead of using `===`. This also hardens `ensureValidUrl` (signed URL verification), which routes through it.
  - `@beesolve/action-tokens`: `ActionTokens.use` now compares the token value in constant time instead of using `===`.

  No API changes; behaviour is identical for matching and non-matching inputs.

## 0.3.2

### Patch Changes

- b9e6f26: Publish agent-readable documentation inside the package tarball.

  Each package now ships a `DOCS.md` index at its root and, for user-facing packages, how-to guides under `docs/how-to/`, so AI agents can read usage directly from `node_modules`. The `files` allowlist was extended to include `DOCS.md` (and `docs/how-to` for user-facing packages); ADRs remain unpublished. Every `DOCS.md` carries a keyword line for grep-based discovery, a directive to prefer the installed docs over prior knowledge, and absolute links to the GitHub repository for full working examples. No runtime code changed.

## 0.3.1

### Patch Changes

- 05c4043: Fix `@beesolve/hmac/url` so a signer created with `new HmacSigner(...)` from `@beesolve/hmac` can be passed to `signUrl`/`ensureValidUrl`. The `url` entry point's generated declarations inlined a second `HmacSigner` class whose `private` field made it nominally incompatible with the exported one, so consumers hit a type error. `signUrl` now accepts `Pick<HmacSigner, "sign">` and `ensureValidUrl` accepts `Pick<HmacSigner, "isValidSignature">`, which any `HmacSigner` instance satisfies.

## 0.3.0

### Minor Changes

- f02c1a4: Add `signUrl` and `ensureValidUrl` (exported from `@beesolve/hmac/url`) for HMAC-signed URLs with expiry. `signUrl` appends an `expiresAt` timestamp and a `signature` query parameter derived from a stable, query-parameter-sorted URL. `ensureValidUrl` recomputes the signature over the same stable form and throws a `SignedUrlError` (with a string `code` of type `SignedUrlErrorCode`: `MISSING_SIGNATURE`, `MISSING_EXPIRES_AT`, `MALFORMED_EXPIRES_AT`, `EXPIRED`, or `INVALID_SIGNATURE`) explaining why verification failed.

## 0.2.0

### Minor Changes

- 99fa173: Add `@beesolve/hmac` — HMAC signer for creating and validating HMAC signatures, moved into the monorepo from its standalone repository.
