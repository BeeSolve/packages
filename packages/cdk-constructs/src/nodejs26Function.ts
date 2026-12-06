import { Function, Runtime } from "aws-cdk-lib/aws-lambda";
import type { Construct } from "constructs";

import { type NodejsFunctionBaseProps, toFunctionProps } from "./functionCode";

export type Nodejs26FunctionProps = NodejsFunctionBaseProps & {
  readonly runtime?: typeof Runtime.NODEJS_26_X;
};

/**
 * Same as `Nodejs24Function` but runs on the Node.js 26 Lambda runtime and builds with esbuild target `node26`.
 *
 * You need to provide `entry` - TypeScript file which exports `handler` function.
 * If your code is already built, you can provide directory ending with `/` or `.zip` as `entry` so the build step is skipped.
 *
 * When the code is built, a `package-lock.json` listing the bundled packages (names and versions only) is written
 * to the root of the artifact so dependency scanners can see bundled dependencies.
 *
 * @default
 *
 * {
 *    code: Code.fromAsset(esbuildOutputDirectory),
 *    handler: "filename.handler", // where filename is parsed from `entry`
 *    architecture: Architecture.ARM_64,
 *    runtime: Runtime.NODEJS_26_X,
 *    logGroup: new LogGroup(scope, `${id}LogGroup`, {
 *      retention: RetentionDays.TWO_WEEKS,
 *      removalPolicy: RemovalPolicy.DESTROY,
 *    }),
 *    loggingFormat = LoggingFormat.JSON,
 * }
 */
export class Nodejs26Function extends Function {
  constructor(scope: Construct, id: string, props: Nodejs26FunctionProps) {
    super(scope, id, {
      ...toFunctionProps({ scope, id, target: "node26", props }),
      runtime: Runtime.NODEJS_26_X,
    });
  }
}
