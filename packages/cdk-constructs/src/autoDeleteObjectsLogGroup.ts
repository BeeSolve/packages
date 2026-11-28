import { ArnFormat, Aspects, CfnResource, RemovalPolicy, Stack } from "aws-cdk-lib";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import type { IConstruct } from "constructs";

const autoDeleteCustomResourceId = "AutoDeleteObjectsCustomResource";
const autoDeleteProviderId = "Custom::S3AutoDeleteObjectsCustomResourceProvider";

export interface OwnAutoDeleteObjectsLogGroupProps {
  /**
   * Retention of the provider's log group.
   *
   * @default RetentionDays.ONE_WEEK
   */
  readonly retention?: RetentionDays;
}

/**
 * Makes the stack own the log group of the Lambda behind `autoDeleteObjects: true`, so deleting
 * the stack leaves no log group behind. Without it Lambda creates the log group itself, it never
 * expires, and it outlives the stack.
 *
 * The log group is created and deleted by CloudFormation, every auto-delete custom resource in the
 * stack depends on it, and the provider's role loses `logs:CreateLogGroup`, because Lambda
 * delivers the provider's last log lines after the stack deletion has already removed the group.
 * Stacks without an `autoDeleteObjects` bucket are not changed.
 */
export function ownAutoDeleteObjectsLogGroup(
  stack: Stack,
  props: OwnAutoDeleteObjectsLogGroupProps = {},
): void {
  const logGroups: Record<string, LogGroup> = {};

  Aspects.of(stack).add({
    visit(node: IConstruct): void {
      if (node.node.id !== autoDeleteCustomResourceId) return;
      const owner = Stack.of(node);
      const logGroup =
        logGroups[owner.node.addr] ??
        ownProviderLogGroup({ stack: owner, retention: props.retention ?? RetentionDays.ONE_WEEK });
      logGroups[owner.node.addr] = logGroup;
      node.node.addDependency(logGroup);
    },
  });
}

interface OwnProviderLogGroupProps {
  stack: Stack;
  retention: RetentionDays;
}

function ownProviderLogGroup(props: OwnProviderLogGroupProps): LogGroup {
  const provider = props.stack.node.tryFindChild(autoDeleteProviderId);
  const handler = provider?.node.tryFindChild("Handler");
  const role = provider?.node.tryFindChild("Role");
  if (!(handler instanceof CfnResource) || !(role instanceof CfnResource)) {
    throw new Error(
      `ownAutoDeleteObjectsLogGroup: ${autoDeleteProviderId} handler or role not found in ${props.stack.stackName}`,
    );
  }

  role.addPropertyDeletionOverride("ManagedPolicyArns");
  role.addPropertyOverride("Policies", [
    {
      PolicyName: "WriteOwnedLogGroup",
      PolicyDocument: {
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
            Resource: props.stack.formatArn({
              service: "logs",
              resource: "log-group",
              resourceName: "/aws/lambda/*:*",
              arnFormat: ArnFormat.COLON_RESOURCE_NAME,
            }),
          },
        ],
      },
    },
  ]);

  return new LogGroup(props.stack, "AutoDeleteObjectsLogGroup", {
    logGroupName: `/aws/lambda/${handler.ref}`,
    retention: props.retention,
    removalPolicy: RemovalPolicy.DESTROY,
  });
}
