import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Duration, Stack } from "aws-cdk-lib";
import type { IDistribution } from "aws-cdk-lib/aws-cloudfront";
import { Policy, PolicyStatement } from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";

import { Nodejs26Function } from "./nodejs26Function";

const singletonId = "BeesolveBucketDeploymentHandler";

/** One handler per stack serves every `StagedBucketDeployment` and `StaticWebsite` in it. */
export function bucketDeploymentHandler(scope: Construct): Nodejs26Function {
  const stack = Stack.of(scope);
  const existing = stack.node.tryFindChild(singletonId);
  if (existing instanceof Nodejs26Function) return existing;

  return new Nodejs26Function(stack, singletonId, {
    description: "Finalizes @beesolve/cdk-constructs bucket deployments",
    memorySize: 512,
    timeout: Duration.minutes(15),
    ...toCode(),
  });
}

/**
 * A separate policy instead of the role's default policy: the handler must not depend on the
 * distribution, because a distribution can depend on the handler (release id in its origin path).
 */
export function grantInvalidation(props: {
  readonly scope: Construct;
  readonly handler: Nodejs26Function;
  readonly distribution: IDistribution;
}): Policy {
  const stack = Stack.of(props.distribution);
  if (props.handler.role == null) throw new Error("Bucket deployment handler has no role.");

  return new Policy(props.scope, "InvalidationPolicy", {
    roles: [props.handler.role],
    statements: [
      new PolicyStatement({
        actions: ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"],
        resources: [
          `arn:${stack.partition}:cloudfront::${stack.account}:distribution/${props.distribution.distributionId}`,
        ],
      }),
    ],
  });
}

function toCode(): { readonly entry: `${string}/` | `${string}.ts`; readonly handler?: string } {
  const built = [
    new URL("./bucket-deployment-handler/", import.meta.url),
    new URL("../dist/bucket-deployment-handler/", import.meta.url),
  ]
    .map((url) => fileURLToPath(url))
    .find((path) => existsSync(path));
  if (built != null)
    return { entry: `${built.replace(/\/$/, "")}/`, handler: "bucketDeployment.handler" };

  const source = fileURLToPath(new URL("../lambda/bucketDeployment.ts", import.meta.url));
  if (existsSync(source)) return { entry: `${source.replace(/\.ts$/, "")}.ts` };

  throw new Error("@beesolve/cdk-constructs: bucket deployment handler code not found.");
}
