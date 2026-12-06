import { execSync } from "node:child_process";

import { Aspects, type IAspect, type Stack, Tags } from "aws-cdk-lib";
import { Function, Runtime } from "aws-cdk-lib/aws-lambda";
import type { Construct, IConstruct } from "constructs";

import { type NodejsFunctionBaseProps, toFunctionProps } from "./functionCode";

export { parseHandlerName } from "./functionCode";

export type Nodejs24FunctionProps = NodejsFunctionBaseProps & {
  readonly runtime?: typeof Runtime.NODEJS_24_X;
};

/**
 * This construct provides easy way of deploying Node.js function with opinionated defaults.
 *
 * You need to provide `entry` - TypeScript file which exports `handler` function.
 * If your code is already built, you can provide directory ending with `/` or `.zip` as `entry` so the build step is skipped.
 *
 * By default, your code is built with esbuild in ESM format with provided CommonJS polyfills.
 * The code is minified for better performance and exteranl sourcemaps are provided.
 * All the libraries are bundled eg. the default aws-sdk from Nodejs runtime is not being used as it is slower and not always the latest version.
 *
 * **VPC**: When deploying functions that access DynamoDB or other AWS services,
 * consider placing them in a VPC with a DynamoDB VPC Gateway Endpoint.
 * Gateway endpoints are free and keep traffic off the public internet.
 * Pass the `vpc` and `vpcSubnets` props to enable this.
 *
 * @default
 *
 * {
 *    code: Code.fromAsset(esbuildOutputDirectory),
 *    handler: "filename.handler", // where filename is parsed from `entry`
 *    architecture: Architecture.ARM_64,
 *    runtime: Runtime.NODEJS_24_X,
 *    logGroup: new LogGroup(scope, `${id}LogGroup`, {
 *      retention: RetentionDays.TWO_WEEKS,
 *      removalPolicy: RemovalPolicy.DESTROY,
 *    }),
 *    loggingFormat = LoggingFormat.JSON,
 * }
 */
export class Nodejs24Function extends Function {
  constructor(scope: Construct, id: string, props: Nodejs24FunctionProps) {
    super(scope, id, {
      ...toFunctionProps({ scope, id, target: "node24", props }),
      runtime: Runtime.NODEJS_24_X,
    });
  }
}

/**
 * When function is being built the source maps are bundled without content for better performance.
 * It is good practice to tag resources with git revision for better debugging.
 *
 * You can use this helper function which tags all `Function` constructs within provided stack with `revision` tag.
 */
export function tagFunctionsWithRevision(
  stack: Stack,
  props: {
    /**
     * If current working directory does not contain git history the `NotAGitRepositoryError` is thrown.
     *
     * @default true
     */
    readonly enforceGit?: false;
  },
): void {
  const revision = getRevision(props.enforceGit ?? true);
  Aspects.of(stack).add(new TagFunctionsWithRevisionAspect({ revision }));
}

class TagFunctionsWithRevisionAspect implements IAspect {
  constructor(private readonly props: { readonly revision: string }) {}

  public visit(node: IConstruct): void {
    if (node instanceof Function) {
      // Restrict the tag to the Lambda function resource itself. Without
      // `includeResourceTypes`, CDK propagates the tag to every taggable
      // child construct (SQS queues, DLQs, SNS topics, alarms, IAM roles
      // nested under the function), and because `revision` changes on every
      // commit that forces a CloudFormation UPDATE on all of them each deploy.
      Tags.of(node).add("revision", this.props.revision, {
        includeResourceTypes: ["AWS::Lambda::Function"],
      });
    }
  }
}

let revisionCache: string | undefined;
export function getRevision(enforceGit: boolean): string {
  if (revisionCache == null) {
    revisionCache = _getRevision();
  }

  return revisionCache;

  function _getRevision() {
    try {
      const buffer = execSync("git rev-parse --short HEAD");
      const shortCommitId = buffer.toString("utf-8").trim();

      return `${shortCommitId}${isDirty() ? " - dirty" : ""}`;
    } catch {
      if (enforceGit) {
        throw new NotAGitRepositoryError();
      }
      return "cannot parse revision";
    }
  }

  function isDirty() {
    try {
      execSync("git diff --quiet && git diff --cached --quiet");
      return false;
    } catch {
      return true;
    }
  }
}

class NotAGitRepositoryError extends Error {
  constructor() {
    super(`Cannot deploy without using git.`);
  }
}
