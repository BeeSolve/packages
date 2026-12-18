---
"@beesolve/aws-env-loader": patch
---

Create the cache directory with mode 0700 and write cache files with mode 0600. The cache is only read when the directory and file are owned by the current user, are not symlinks and are not group or world writable.
