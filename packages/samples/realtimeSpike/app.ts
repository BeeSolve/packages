import { App, Aspects, type IAspect } from "aws-cdk-lib";
import { CfnFunction } from "aws-cdk-lib/aws-lambda";
import type { IConstruct } from "constructs";

import { RealtimeSpikeStack } from "./stack.ts";

class NoReservedConcurrency implements IAspect {
  visit(node: IConstruct): void {
    if (node instanceof CfnFunction) node.reservedConcurrentExecutions = undefined;
  }
}

const app = new App();
const stack = new RealtimeSpikeStack(app, "RealtimeSpike", {
  env: { account: process.env.AWS_ACCOUNT, region: process.env.AWS_REGION },
});
Aspects.of(stack).add(new NoReservedConcurrency());
