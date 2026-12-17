---
"@beesolve/email-service": major
---

Breaking: public URL attachments must use `https:`, must resolve only to public addresses (loopback, private, link-local and reserved ranges are rejected, the validated address is the one connected to), redirects are not followed, non-2xx responses fail, and the body is streamed with a 25 MB cap that does not rely on `content-length`.
