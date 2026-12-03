---
"@beesolve/image-optimizer": patch
---

Document the cost of each operation measured on a deployed stack: new how-to `docs/how-to/performance.md` and a README section. Only the first request for a URL (per edge location) pays, a function timeout is not cached but repeats on every request (see the cache policy changeset), `rect` decodes the whole original on every miss. The documented cost of a 30 frame 2000x2000 animation is corrected to the measured 1.7 seconds and 156 MB. No behavior change.
