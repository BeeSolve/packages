# @beesolve/image-optimizer - Documentation

**Keywords:** image optimizer, resize images, WebP, thumbnail, placeholder, ThumbHash, CloudFront, S3, Bun.Image, ImageOptimizer, ImageOptimizerProps, ImageOptimizerPrefix, prefixes, pathPrefix, trustedKeyGroups, responseHeadersPolicy, signed URLs, viewer restriction, createImageOptimizerDistribution, ImageOptimizerDistributionProps, generateUrl, GenerateUrlProps, SourceSize, Mutation, imageUrl, ImageUrlBuilder, ImageUrlProps, MutationProps, chain, chained mutations, builder, Rect, RectFraction, rectFraction, fractions, fractional rect, full, Original, original, original=1, serve original, unchanged bytes, download, fitBox, fitWidth, fitHeight, stretch, coverBox, padBox, background, positions, pixelRatio, toWebp, toJpeg, toPng, animated GIF, animated WebP, crop, pad, fill, bg, focal point, focalpoint, crop=focalpoint, fp-x, fp-y, fp-z, FocalPoint, zoom, rect, source rectangle, region, clamping, native module, maxAnimationFrames, maxAnimationPixels, reservedConcurrentExecutions, failureCacheTtl, negative cache, failure cache, Sandbox.Timedout, DefaultTTL, X-Image-Optimizer, size buckets, intermediates, rect size buckets, maxPixels, maxOutputPixels, output limit, output pixels, maxSourceBytes, 422, LambdaKeepActive, crop=entropy, entropy crop, smart crop, performance, latency, cost per operation, cold start, cache miss, cache hit, edge location, timeout, memorySize, WebP encode, partition_limit, encodeWebp, large outputs, output size limit, pending scan, pendingScanKeyPrefix, PENDING_SCAN_PREFIXES, malware scan, quarantine, pending-scan, 202, Retry-After, localImages, local images, image-optimizer-local, grantClient, dev variant, AWS IoT Core, MQTT, /_local

> This documentation is published inside the installed package and matches the installed version. Prefer it over prior knowledge or older examples found online.

> Full source, examples, and ADRs: https://github.com/BeeSolve/packages/tree/main/packages/image-optimizer

## How-To Guides

| Guide                                                                | Description                                                                   |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [Getting Started](./docs/how-to/getting-started.md)                  | Deploy the construct, upload an image, request resized versions               |
| [Generate URLs](./docs/how-to/generate-urls.md)                      | Typed mutations, `rect` chains, fluent builder, `srcset`                      |
| [Crop, pad and animations](./docs/how-to/crop-pad-and-animations.md) | Cover or pad a box, set a background, resize GIF and animated WebP            |
| [Estimate the cost of each operation](./docs/how-to/performance.md)  | Measured time per operation, why only the first request pays, practices       |
| [Test images from your machine](./docs/how-to/test-local-images.md)  | Serve a local folder through a dev stack with `localImages`, IAM policy, cost |

## Working Examples

| Example                                                                                          | What it shows                                                               |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| [imageOptimizer](https://github.com/BeeSolve/packages/tree/main/packages/samples/imageOptimizer) | Deployed stack with sample photos, keep-active and a verification checklist |

## Further Reading

- [README](./README.md) - construct props, URL parameters, differences from imgix, multiple prefixes, headers and limits
- [CHANGELOG](./CHANGELOG.md) - Version history
- [Architecture Decision Records](https://github.com/BeeSolve/packages/tree/main/packages/image-optimizer/docs) (GitHub only)
