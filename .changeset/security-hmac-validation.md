---
"@beesolve/hmac": major
---

Breaking: `HmacSigner` now throws unless `preSharedKey` is hex and at least 32 bytes, and `algorithm` is restricted to `SHA256`, `SHA384` or `SHA512`. Signed URL query parameters are sorted by code unit instead of `localeCompare`, so URLs signed by earlier versions with mixed-case or non-ASCII parameter names no longer verify.
