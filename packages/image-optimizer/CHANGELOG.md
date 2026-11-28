# @beesolve/image-optimizer

## 0.1.1

### Patch Changes

- 85d735e: `@beesolve/cdk-constructs`: new `ownAutoDeleteObjectsLogGroup(stack, { retention? })`. It gives the Lambda behind `autoDeleteObjects: true` a log group owned and deleted by the stack, makes every auto-delete custom resource depend on it, and removes `logs:CreateLogGroup` from the provider role so late log delivery cannot recreate the group after the stack is deleted.

  `@beesolve/image-optimizer`: the README and getting-started guide point to `ownAutoDeleteObjectsLogGroup` for the log group the intermediate bucket's `autoDeleteObjects` provider leaves behind.

## 0.1.0

### Minor Changes

- a1e9a5a: First release. `ImageOptimizer` CDK construct and `createImageOptimizerDistribution` (`@beesolve/image-optimizer/cdk`). The construct resizes and re-encodes JPEG, PNG and WebP images from an S3 bucket behind CloudFront with a subset of the imgix Rendering API (`w`, `h`, `dpr`, `fit`, `q`, `fm`, `rot`, `flip`, `placeholder`), WebP negotiation, a canonicalizing CloudFront Function, size-bucket intermediates and the `X-Image-Optimizer` outcome header. Includes `generateUrl` with typed mutations (`@beesolve/image-optimizer`).

### Patch Changes

- Updated dependencies [9a52fba]
  - @beesolve/lambda-keep-active@2.2.0
