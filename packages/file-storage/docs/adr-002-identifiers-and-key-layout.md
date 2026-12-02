# ADR-002: Identifiers and Key Layout

## Status

Accepted

## Context

Callers need one id per file that they can persist, and the id must work as an S3 key, as a CloudFront path and as input to `@beesolve/image-optimizer`. The optimizer is routed by path pattern with extensions (`/prefix/*.jpg` and so on). A path without an extension cannot be told apart from a video or a PDF, and every file would have to pass through the optimizer Lambda.

## Decision

- The identifier is `${randomPart}.${extension}`. `randomPart` is `crypto.randomBytes(32).toString("base64url")` (43 characters) and is an internal detail.
- The extension comes from a built-in table keyed by normalized content type. When the type is not in the table, the lowercase extension of the filename is used if it matches `^[a-z0-9]{1,10}$`, otherwise `bin`. The content type always wins over the filename.
- The S3 key is `{prefix}/{identifier}` with `public` and `private` as default prefixes.
- Access is not encoded in the identifier. The caller persists `identifier` and `access` together.
- `parseIdentifier` validates `^[A-Za-z0-9_-]{43}\.[a-z0-9]{1,10}$` and throws on anything else. Every function that builds a key from caller input goes through `objectKey`, which calls it.

## Rationale

### 1. Extension in the identifier

CloudFront routes images to the optimizer and everything else to S3 by path pattern. The extension is the only routing signal available at the edge.

### 2. Content type wins over the filename

The filename is attacker-controlled text. The content type is signed into the upload, so the extension derived from it matches what S3 stores and what CloudFront serves.

### 3. 32 random bytes

256 bits make identifiers unguessable. Private files are protected by CloudFront signatures, but public files are protected only by not being guessable from other files, and unguessable ids also keep private ids from leaking through enumeration.

### 4. Access not encoded

The same identifier can be moved between prefixes by the consumer without changing what it persists, and the identifier stays opaque to callers.

### 5. Strict parsing

The identifier pattern excludes `/`, `.` sequences and uppercase letters, so no identifier can address another key or escape its prefix. The same parser filters EventBridge events, so objects written by other means do not break the consumer.

## Consequences

- Identifiers are 43 + 1 + up to 10 characters.
- A consumer cannot read the access level from an identifier and must store it.
- The extension table is part of the public behavior. A type missing from it falls back to the filename extension, which can make the same content type yield different extensions.

## Alternatives Considered

### UUID without extension

Rejected. CloudFront cannot route by type, so every file would pass through the optimizer Lambda.

### Encode access in the identifier

Rejected. It couples the identifier to the key layout and gives no security benefit, because access is enforced by CloudFront behaviors and signatures.

### Use the original filename in the key

Rejected. Names collide, leak personal data into URLs and need escaping in every layer.
