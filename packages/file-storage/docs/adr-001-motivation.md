# ADR-001: Why This Package Exists

## Status

Accepted

## Context

Applications that let users upload files (images, PDFs, videos) need three things that are individually small but must agree with each other:

- a safe way to upload straight to S3 without proxying bytes through the application backend
- a way to serve the files back, either publicly or only to authorized users
- for images, on-the-fly mutation through `@beesolve/image-optimizer`

The upload code in the backend, the upload code in the browser and the CloudFront and S3 infrastructure share assumptions. They must use the same identifier format (the extension is part of the identifier because CloudFront routes images to the optimizer by path pattern), the same key prefixes, the same signed headers and the same CloudFront key group. If each side defines these on its own, uploads succeed but files are not served, or private files are served without a signature.

## Decision

Ship one standalone package, `@beesolve/file-storage`, with three entry points that share one definition of identifiers, prefixes and headers:

- `"."`: a server-side SDK used inside the consumer's own authenticated backend. It creates presigned single and multipart upload requests, builds public URLs and signs private URLs.
- `"./client"`: a dependency-free browser helper that performs an upload from a presigned request and reports progress, so a frontend bundle never imports the AWS SDK.
- `"./cdk"`: a construct that creates a private bucket with `public/` and `private/` prefixes, a CloudFront key group for private files and one `ImageOptimizer` over both prefixes.

`public` and `private` are CloudFront behaviors over a bucket with all public access blocked. Public means no signature is required, private means CloudFront requires a signed URL.

## Rationale

### 1. One contract for SDK, browser helper and infrastructure

The identifier format, key layout, signed headers and key group are a contract between the backend, the browser and the stack. Keeping them in one versioned package removes the possibility of drift.

### 2. Separate from `@beesolve/image-optimizer`

Storage and access control are a different concern from image transformation. The optimizer stays usable with a bucket the consumer fills by other means, and it does not gain a dependency on upload or signing code. This package depends on the optimizer, not the other way around. The only change to the optimizer is the ability to serve several path prefixes with a different viewer restriction per prefix.

### 3. SDK instead of an HTTP endpoint

Presigning is local cryptography with the caller's credentials and needs no Lambda. The consumer's backend is already authenticated, so the package ships no authentication surface.

## Consequences

- Consumers get one package for upload, serving and private access, and one construct that wires them.
- The SDK takes `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` and `@aws-sdk/cloudfront-signer` as peer dependencies, so the consumer's versions are used.
- The package takes on the CloudFront key group lifecycle (key generation, storage of the private key, rotation) that a consumer would otherwise write.
- Content verification of uploaded bytes is not provided.

## Boundaries

- No HTTP endpoint, no authentication or authorization of upload requests. The consumer's backend decides who may upload.
- No upload completion tracking. The construct exposes S3 `Object Created` events through EventBridge and the SDK parses them, delivery is at least once.
- No remote (third-party) image sources and no HMAC protection against use as an image proxy. That is the deferred ADR-005 of `@beesolve/image-optimizer`.
- No content scanning or validation beyond content type allow lists.

## Alternatives Considered

### Put the code into `@beesolve/image-optimizer`

Rejected. It would force every optimizer user to take upload and signing code, and it mixes access control with transformation.

### Ship an upload HTTP endpoint

Rejected. It requires its own authentication model, while the consumer's backend already has one. Presigning in the consumer's backend avoids an extra deployed surface.

### Inline code in each application

Rejected. Every application would copy the identifier rules, header handling and key group wiring, and drift between them leads to broken or insecure setups.
