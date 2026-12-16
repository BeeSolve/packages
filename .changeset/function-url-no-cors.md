---
"@beesolve/lambda-function-url-protection": minor
---

`allowedOrigins: []` now configures no CORS on the Function URL. Before, the Function URL always answered with `Access-Control-Allow-Origin` for every origin (the default `["*"]`), which reached browsers through CloudFront even when the site is only used on its own origin. The default is unchanged.
