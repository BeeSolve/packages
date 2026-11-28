---
"@beesolve/lambda-fetch-api": patch
"@beesolve/lambda-function-url-protection": patch
"@beesolve/sqs-handler": patch
---

`@types/aws-lambda` is now a dependency instead of a dev dependency. The published type declarations import from `aws-lambda`, so consumers without `@types/aws-lambda` installed got type errors such as TS2883 ("cannot be named without a reference to ...").
