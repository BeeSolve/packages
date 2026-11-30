import { RemovalPolicy, Stack } from "aws-cdk-lib";
import { Effect, PolicyStatement, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";

export type RealtimeLogLevel = "ERROR" | "WARN" | "INFO" | "DEBUG";

export type RealtimeLogEventLevel = RealtimeLogLevel | "DISABLED";

export interface RealtimeLogEventOverride {
  readonly eventType: string;
  readonly level: RealtimeLogEventLevel;
}

export interface RealtimeLoggingProps {
  /** Default log level for all IoT events. Defaults to `"ERROR"`. */
  readonly level?: RealtimeLogLevel;
  /** Retention of the `AWSIotLogsV2` log group. Defaults to two weeks. */
  readonly retention?: RetentionDays;
  /**
   * Create the `AWSIotLogsV2` log group with retention before IoT can create it without one.
   * Defaults to `true`.
   */
  readonly createLogGroup?: boolean;
  /**
   * Per event level overrides. IoT merges them per event and cannot clear them. AWS defaults
   * `Connection.AuthNError` and `Ping` to `DISABLED`.
   */
  readonly eventOverrides?: ReadonlyArray<RealtimeLogEventOverride>;
}

/**
 * Opt-in IoT v2 logging. IoT logging is a singleton per account and region, so create at most
 * one per account and region. Deleting the construct disables IoT logging for the whole account
 * and region.
 */
export class RealtimeLogging extends Construct {
  readonly logGroupName: string = "AWSIotLogsV2";

  constructor(scope: Construct, id: string, props: RealtimeLoggingProps = {}) {
    super(scope, id);

    const { account, region } = Stack.of(this);
    const role = new Role(this, "Role", { assumedBy: new ServicePrincipal("iot.amazonaws.com") });
    role.addToPolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [`arn:aws:logs:${region}:${account}:log-group:${this.logGroupName}:*`],
      }),
    );

    const iotLogGroup =
      props.createLogGroup === false
        ? undefined
        : new LogGroup(this, "IotLogGroup", {
            logGroupName: this.logGroupName,
            retention: props.retention ?? RetentionDays.TWO_WEEKS,
            removalPolicy: RemovalPolicy.DESTROY,
          });

    const eventConfigurations = props.eventOverrides?.map((override) => ({
      eventType: override.eventType,
      logLevel: override.level,
    }));
    const call = {
      service: "Iot",
      action: "setV2LoggingOptions",
      physicalResourceId: PhysicalResourceId.of("beesolve-realtime-logging"),
      parameters: {
        roleArn: role.roleArn,
        defaultLogLevel: props.level ?? "ERROR",
        ...(eventConfigurations == null ? {} : { eventConfigurations }),
      },
    };
    const logging = new AwsCustomResource(this, "Logging", {
      onCreate: call,
      onUpdate: call,
      onDelete: {
        service: "Iot",
        action: "setV2LoggingOptions",
        physicalResourceId: PhysicalResourceId.of("beesolve-realtime-logging"),
        parameters: { disableAllLogs: true },
      },
      installLatestAwsSdk: false,
      policy: AwsCustomResourcePolicy.fromStatements([
        new PolicyStatement({ actions: ["iot:SetV2LoggingOptions"], resources: ["*"] }),
        new PolicyStatement({ actions: ["iam:PassRole"], resources: [role.roleArn] }),
      ]),
      logGroup: new LogGroup(this, "LoggingLogs", {
        retention: RetentionDays.ONE_WEEK,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    });
    logging.node.addDependency(role);
    if (iotLogGroup != null) logging.node.addDependency(iotLogGroup);
  }
}
