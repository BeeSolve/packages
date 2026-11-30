import { join } from "node:path";

import { BunFunction } from "@beesolve/lambda-bun-runtime";
import { App, CfnOutput, Duration, Stack } from "aws-cdk-lib";

const app = new App();
const stack = new Stack(app, "ImageOptimizerNativeSpike", {
  env: { account: process.env.AWS_ACCOUNT, region: "eu-central-1" },
});
for (const memorySize of [512, 1024, 2048, 3008]) {
  const fn = new BunFunction(stack, `Probe${memorySize}`, {
    entrypoint: join(import.meta.dirname, "fn/handler.js"),
    memorySize,
    timeout: Duration.seconds(120),
  });
  new CfnOutput(stack, `Function${memorySize}`, { value: fn.functionName });
}
