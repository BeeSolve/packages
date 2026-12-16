# ADR-001: Motivation

## Status

Accepted

## Context

`@beesolve/image-optimizer` reads originals from an S3 bucket. While a developer works on a page, the images are often still files on their machine, and uploading each of them to the bucket only to see how they look after resizing is a manual step.

## Decision

Ship a CLI, `@beesolve/image-optimizer-local`, that answers requests for files of one local folder. The optimizer keeps running in AWS in a dev variant of its Lambda, the CLI stages the requested file in a bucket and the Lambda continues with the normal pipeline. The transport, the protocol and the cost analysis are in ADR-028 of `@beesolve/image-optimizer`.

## Boundaries

- The package is a CLI only. It has no importable API (`exports` has only `package.json`).
- It does not deploy anything. The stack opts in with the `localImages` prop of `ImageOptimizer`, and the IAM policy comes from `ImageOptimizer.grantClient`.
- It only serves `jpg`, `jpeg`, `png`, `webp` and `gif` files below the folder it was started with.
- It is for development stacks. Production stacks must not set `localImages`.

## Consequences

- The CLI is a separate package because `@beesolve/image-optimizer` has no runtime dependencies and `generateUrl` must stay browser safe.
- The message protocol is shared through `@beesolve/image-optimizer/local`, so the Lambda and the CLI cannot drift.
- The CLI needs AWS credentials with the policy from `ImageOptimizer.grantClient`.
