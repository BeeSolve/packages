---
"@beesolve/dmarc-parser": minor
---

Cap decompression: attachments over 10 MiB are rejected, gzip/deflate output is limited to 10 MiB via `maxOutputLength`, zips are limited to 100 entries, and zip offsets and declared sizes are validated against the buffer. Only the first `.xml` zip entry is inflated.
