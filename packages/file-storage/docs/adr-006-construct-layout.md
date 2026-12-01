# ADR-006: Construct Layout

## Status

Accepted

## Context

`FileStorage` has to provide a bucket for uploads, a way to serve public and private files, and image mutation, without shipping an upload endpoint. The decisions here are how many buckets and optimizers to create, where the signing key pair comes from, what happens to the data on stack deletion, and where HTTP surface lives.

## Decision

- One bucket holds both access levels, separated by the `public/` and `private/` key prefixes.
- One `ImageOptimizer` serves both prefixes. Only the `private` prefix has `trustedKeyGroups`.
- By default a custom resource generates an RSA 2048 key pair at deploy time, registers the public key with CloudFront and stores the private key in a Secrets Manager secret (`privateKeySecret`). The `publicKeys` prop brings your own keys, then no custom resource and no secret exist.
- The bucket is retained by default. `autoDeleteObjects` is only set when the consumer passes `RemovalPolicy.DESTROY`.
- There is no HTTP endpoint. The consumer's backend uses the SDK.
- A `ResponseHeadersPolicy` with `X-Content-Type-Options: nosniff` is attached to both prefixes. Images already get the header from the optimizer Lambda, S3-served files get it from the policy.
- The key pair handler is plain Node.js 24 code, shipped as the directory `dist/keyPair` and copied there by `build.ts`. It needs no bundling because the Lambda runtime provides the AWS SDK clients.
- The construct owns the log groups of the key pair functions, so stack deletion leaves none behind. The log group of the `autoDeleteObjects` provider is covered by `ownAutoDeleteObjectsLogGroup` from `@beesolve/cdk-constructs`, which the consuming stack calls.

## Rationale

### 1. One bucket and one optimizer

The optimizer keys intermediates by source key and ETag, and all objects are private to the bucket anyway. Two prefixes are two CloudFront behaviors, not two storage systems. A second bucket would double the origin access control, policies and the optimizer's cost for no isolation gain.

### 2. Generated key pair by default

Signing private URLs needs a key pair before the first deploy is useful. Generating it removes a manual openssl step. Update keeps the existing key, rotation is a manual action: add a second public key to the group through `publicKeys`, then remove the old one.

### 3. Retained bucket

The bucket holds user data. Deleting a stack must not silently delete it. The generated secret follows the same removal policy. The generated public key is always deleted with the stack, because CloudFront public keys count against a low account quota.

### 4. No endpoint

Presigning is local cryptography with credentials. The consumer's backend is already authenticated, so there is no authorization surface to ship.

## Consequences

- Key rotation with the generated key is manual.
- With `RETAIN`, a retained secret outlives the public key it belongs to after stack deletion.
- Consumers who use `DESTROY` should call `ownAutoDeleteObjectsLogGroup` on the stack.
- The nosniff policy also sits on image behaviors, where the header is then set twice with the same value.

## Alternatives Considered

### Separate buckets per access level

Rejected: more resources and policies, no extra protection since both are private behind CloudFront.

### Always require a user-supplied key pair

Rejected: forces every adopter through key generation before they can deploy.

### Upload endpoint in the construct

Rejected, see ADR-001: an endpoint needs its own authentication model.
