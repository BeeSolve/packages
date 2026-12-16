---
"@beesolve/aws-env-loader": minor
---

Resolve the IoT data endpoint. `Fn::GetAtt` on `endpointAddress` (the `endpoint` of the `Realtime` construct from `@beesolve/realtime-server`) is now emitted as a mapping with the new `{ kind: "iotDataEndpoint" }` tag, and the loader looks the endpoint up with `iot:DescribeEndpoint` (`iot:Data-ATS`). Before, the emitter threw and the endpoint had to be passed as a literal.
