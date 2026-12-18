---
"@beesolve/ip-info": minor
---

`enrichMany` now throws before any lookup when more than `maxEnrichLookups` (100) unique IPs are uncached. The constant is exported.
