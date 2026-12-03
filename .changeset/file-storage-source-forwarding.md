---
"@beesolve/file-storage": minor
---

`publicUrl` and `signPrivateUrl` accept an optional `source: { width, height }` (for example from `readImageDimensions`) and pass it to `generateUrl`, so `rect` chains that cut after a resize work through the SDK. `signPrivateUrl` validates it as positive integers. Without `source` such a chain still throws.
