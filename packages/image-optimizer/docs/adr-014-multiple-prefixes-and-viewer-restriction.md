# ADR-014: Multiple Prefixes and Per-Prefix Viewer Restriction

## Status

Accepted

## Context

`@beesolve/file-storage` uses one `ImageOptimizer` to serve files from two CloudFront
path prefixes - one public (`public/`) and one private (`private/`). The private prefix
requires CloudFront signed URLs (a trusted key group), while the public prefix has no
restriction. The original `ImageOptimizer` construct accepted only a single
`assetsPathPrefix` string with no way to attach a key group or a response headers policy
per prefix.

## Decision

Add a `prefixes` prop accepting `ReadonlyArray<ImageOptimizerPrefix>`, where each entry
carries a `pathPrefix`, optional `trustedKeyGroups`, and optional `responseHeadersPolicy`.
The existing `assetsPathPrefix` shorthand stays as a convenience for the common
single-unrestricted-prefix case. Passing both throws at construct time.

The Lambda environment variable `ASSETS_PREFIX` is renamed to `ASSETS_PREFIXES` and
carries a comma-separated list. `pathToKey` picks the longest matching prefix and returns
404 for paths outside all configured prefixes.

`src/edge.ts` is unchanged: CloudFront validates the signed-URL parameters before the
viewer-request function runs, so the function stripping unknown query parameters does not
affect signature validation.

## Rationale

### 1. Behavior-level option, not a property override

The `trustedKeyGroups` and `responseHeadersPolicy` props on `addBehavior` are the
supported CDK API. Using them avoids fragile `addPropertyOverride` calls and keeps the
construct synthesizable without escape hatches.

### 2. Backward compatibility through the shorthand

Keeping `assetsPathPrefix` means every existing consumer continues to work without
change. The new `prefixes` prop is opt-in.

### 3. Longest-prefix match in `pathToKey`

A request for `/public/abc.jpg` must not match a hypothetical prefix `pub`. Sorting
prefixes by descending length and taking the first match is unambiguous and O(n) on the
(small) prefix list.

### 4. No change to the edge function

CloudFront evaluates the trusted key group before invoking the viewer-request Lambda@Edge
function. This was verified in the Task 2 spike: an unsigned request returned 403 with 0
Lambda invocations. The edge function already drops `Expires`, `Signature`, `Key-Pair-Id`
and `Policy` from the canonical query before the cache lookup, which is the correct
behavior - signed and unsigned requests for the same image share a cache entry.

## Consequences

- Consumers using `assetsPathPrefix` are unaffected.
- The Lambda environment variable name changes: deployments must redeploy the Lambda to
  pick up `ASSETS_PREFIXES`. The CDK construct handles this automatically.
- Overlapping prefixes (`a` and `a/b`) and duplicate prefixes are rejected at synth time
  with a descriptive error.
- Empty prefix strings, prefixes containing `/` or `*`, and passing both
  `assetsPathPrefix` and `prefixes` are also rejected at synth time.

## Alternatives Considered

### Keep a single prefix, deploy two separate ImageOptimizer instances

Rejected: doubles the Lambda, the intermediate bucket, and the CloudFront behaviors.
Sharing one optimizer means one cache and one set of Lambda invocations.

### Use addPropertyOverride to set TrustedKeyGroups

The spike used this approach and confirmed it works, but it is fragile - the behavior
index in `DistributionConfig.CacheBehaviors` is positional and can shift if the construct
adds or removes behaviors. The first-class `trustedKeyGroups` option on `addBehavior` is
stable and intention-revealing.
