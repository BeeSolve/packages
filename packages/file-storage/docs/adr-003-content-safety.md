# ADR-003: Content Safety Defaults

## Status

Accepted. The "No virus scanning" line under "Deliberately Not Done" is superseded by ADR-008.

## Context

Users upload arbitrary bytes with a self-declared content type and filename. Files are later served from the distribution domain, which the application's own pages may trust. Uploaded HTML or SVG rendered inline on that domain can run script in the application's origin. Filenames end up in HTTP headers, where quotes and newlines can break the header.

## Decision

- `Content-Disposition` is `inline` only for content types in `inlineContentTypes` (default: JPEG, PNG, WebP, GIF, AVIF, PDF, MP4, WebM and common audio and video types). Everything else, including `text/html` and `image/svg+xml`, is stored as `attachment`. Entries are exact types or `type/*` patterns.
- The filename in the header follows RFC 6266: `filename="ascii-fallback"; filename*=UTF-8''percent-encoded`. Control characters, quotes, `/` and `\` are removed, the length is capped at 255 characters, an empty result becomes `file`.
- The content type is normalized (lowercase, parameters stripped) and validated against `^[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+$` before it is signed.
- `allowedContentTypes` restricts which types can be uploaded at all and throws `Content type not allowed: ...`.
- `Content-Type` is enforced by passing `signableHeaders: new Set(["content-type"])` to the presigner. Without it the presigner does not sign `Content-Type` and any type is accepted (verified in the Task 2 spike).
- The distribution adds `X-Content-Type-Options: nosniff` to non-image responses (construct, later task). The optimizer sets it on image responses.

## Rationale

### 1. Attachment by default

An allow list for `inline` fails safe: a new or unknown type downloads instead of rendering. A deny list would have to name every dangerous type.

### 2. Signed headers

`Content-Type` and `Content-Disposition` are part of the signature. The uploader cannot change the type or drop the disposition, S3 answers 403 `SignatureDoesNotMatch`.

### 3. Header-safe filenames

Removing quotes and control characters before building the header prevents header injection. The ASCII fallback keeps old clients working, `filename*` carries the real name.

## Consequences

- SVG and HTML uploads download instead of rendering. A consumer that needs inline SVG must add it to `inlineContentTypes` and accept the risk.
- Callers must send exactly the returned `Content-Type` and `Content-Disposition` headers.

## Deliberately Not Done

- The declared content type is not checked against the uploaded bytes. Only the image optimizer sniffs the real format of images.
- No virus scanning and no content moderation by default. Superseded for virus scanning by ADR-008, which adds an optional GuardDuty scan with quarantine (`malwareScan`). Content moderation stays with the consumer, the EventBridge notification can drive it.
- No file size limit unless the caller passes `size`, which signs `Content-Length`. Without it S3 accepts up to 5 GiB.

## Alternatives Considered

### Deny list of dangerous types

Rejected. It cannot be complete.

### Trust the browser-supplied content type for disposition

Rejected. The type is attacker-controlled, so the allow list is what decides.

### Serve uploads from a separate cookieless domain only

Not excluded, but out of this package's control. The defaults here are the second layer for consumers who serve from their main domain.
