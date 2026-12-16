# ADR-001: Motivation

## Status

Accepted

## Context

`@beesolve/image-optimizer` reads originals from an S3 bucket. While a developer works on a page, the images are often still files on their machine, and uploading each of them to the bucket only to see how they look after resizing is a manual step.

## Decision

Ship a CLI, `@beesolve/image-optimizer-local`, that answers requests for files of one local folder. The optimizer keeps running in AWS in a dev variant of its Lambda, the CLI stages the requested file in a bucket and the Lambda continues with the normal pipeline. The transport, the protocol and the cost analysis are in ADR-028 of `@beesolve/image-optimizer`.

## Consequences

- The CLI is a separate package because `@beesolve/image-optimizer` has no runtime dependencies and `generateUrl` must stay browser safe.
- The CLI needs AWS credentials with the policy from `ImageOptimizer.grantClient`.
