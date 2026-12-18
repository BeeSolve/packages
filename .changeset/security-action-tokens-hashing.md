---
"@beesolve/action-tokens": minor
---

Add optional `valueHashKey` to store token values as HMAC-SHA256 instead of plaintext (off by default). Validation errors for malformed items no longer log received values. Document that value-only lookup must not be used for low-entropy or sensitive flows.
