# @beesolve/ip-info

## 1.2.0

### Minor Changes

- 3d512a5: `enrichMany` now throws before any lookup when more than `maxEnrichLookups` (100) unique IPs are uncached. The constant is exported.

## 1.1.0

### Minor Changes

- 037fa18: `enrichMany` now throws before any lookup when more than `maxEnrichLookups` (100) unique IPs are uncached. The constant is exported.

## 1.0.2

### Patch Changes

- 77f0424: Abort `lookupIpInfo` requests after 10 seconds.

## 1.0.1

### Patch Changes

- 1424ccc: The published package now includes `CHANGELOG.md`, which `DOCS.md` links to. `@beesolve/analytics-processor` also publishes its `docs/how-to` guides, which `DOCS.md` already referenced.
- Updated dependencies [1424ccc]
  - @beesolve/helpers@1.0.1

## 1.0.0

### Major Changes

- 58e7624: Promote to 1.0.0. The API is considered stable; from this release on, breaking changes require a major version bump.

### Patch Changes

- Updated dependencies [58e7624]
  - @beesolve/helpers@1.0.0

## 0.3.1

### Patch Changes

- 010a478: Add a pre-1.0 stability banner to the README. The package is `0.x` and under
  active development, so breaking changes can land in any `0.x` release without a
  major version bump. The banner is removed when the package reaches `1.0.0`.
- Updated dependencies [010a478]
  - @beesolve/helpers@0.2.2

## 0.3.0

### Minor Changes

- 25b3bcf: Never persist raw IP addresses in the enrichment cache. Items are now keyed by
  `pk = ipinfo#<sha256(ip)>` and the plaintext `ip` attribute is removed from the
  stored record, so an IP cannot be read back out of the table. `get`/`getMany`/
  `enrich`/`enrichMany` are unchanged at the call site (they still take IPs and
  return results keyed by the input IP), but `IpInfoCacheItem` and
  `ipInfoCacheSchema` no longer carry an `ip` field. Existing cache entries written
  under the old plaintext-IP keys are not read by the new key scheme; they are
  harmlessly re-fetched on next access (and can be left to expire or be removed).

## 0.2.0

### Minor Changes

- dfc3824: Add `@beesolve/ip-info` — shared IP enrichment (country/ASN) with a DynamoDB-backed
  presence cache.

  This extracts the `IpInfoCache` implementation that was previously duplicated
  byte-for-byte inside `@beesolve/dmarc-consumer` and `@beesolve/analytics-processor`
  (and reached into by the DMARC dashboard) into a single, independently publishable
  leaf package. Behavior is unchanged.

  Public API (`.`): `IpInfoCache` (DynamoDB cache with `get`/`getMany`/`put`/`enrich`/`enrichMany`),
  `lookupIpInfo` (direct uncached ipinfo.io lite lookup), the `IpInfo` result shape, the
  `IpInfoCacheItem` stored-record shape, and the `ipInfoCacheSchema` Valibot schema. The
  cache stores one item per IP under `pk = ipinfo#<ip>`, `sk = ipinfo`; `enrich`/`enrichMany`
  only call the API for IPs not already cached and no-op when no API key is configured.
