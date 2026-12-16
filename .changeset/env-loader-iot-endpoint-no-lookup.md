---
"@beesolve/aws-env-loader": patch
---

Resolve the `iotDataEndpoint` transform without looking the resource up in the stack. The IoT data endpoint belongs to the account and region, so it now resolves before the first deploy too. Before, the build failed with "No CloudFormation resource matched" until the stack with the `Realtime` construct existed.
