---
"@beesolve/image-optimizer": patch
---

New optional `pendingScanKeyPrefix` on `ImageOptimizerPrefix`. When an image key is missing and its unscanned copy exists under that key prefix, the function answers `202` with `X-Image-Optimizer: pending-scan`, `Retry-After: 2` and `Cache-Control: no-store` instead of 404. The function receives the mapping as `PENDING_SCAN_PREFIXES` (only set when a prefix uses it) and needs no new permission. Without the option nothing changes.

See ADR-027.
