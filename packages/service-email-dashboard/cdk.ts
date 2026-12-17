import { fileURLToPath } from "node:url";

import type { AuthGateway } from "@beesolve/auth-service/cdk";
import { Nodejs26Function, SqsWithDlq } from "@beesolve/cdk-constructs";
import { Emails } from "@beesolve/email-service/cdk";
import { Realtime } from "@beesolve/realtime-server/cdk";
import { Duration, Fn, type RemovalPolicy } from "aws-cdk-lib";
import type {
  CfnDistribution,
  Distribution,
  IResponseHeadersPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { AttributeType, Billing, ProjectionType, TableV2 } from "aws-cdk-lib/aws-dynamodb";
import { Rule } from "aws-cdk-lib/aws-events";
import { LambdaFunction, SqsQueue } from "aws-cdk-lib/aws-events-targets";
import { InvokeMode } from "aws-cdk-lib/aws-lambda";
import {
  BlockPublicAccess,
  Bucket,
  BucketAccessControl,
  BucketEncryption,
} from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import { SvelteKit } from "kit-on-lambda/cdk";

export interface EmailServiceDashboardProps {
  readonly auth: AuthGateway;
  readonly emailSender: {
    readonly name: string;
    readonly emailAddress: string;
  };
  /**
   * Enables live updates: message status, the messages list and the overview update as delivery
   * events arrive. Adds an AWS IoT Core endpoint behind the CloudFront distribution.
   * @default undefined - no live updates
   */
  readonly realtime?: {
    /** Topic prefix, unique per app and stage. `[A-Za-z0-9_-]{1,128}`. */
    readonly scope: string;
  };
  readonly isProd?: boolean;
  readonly removalPolicy?: RemovalPolicy;
  /**
   * Response headers policy attached to the default behavior and every static asset behavior.
   *
   * @default No response headers policy.
   */
  readonly responseHeadersPolicy?: IResponseHeadersPolicy;
}

export class EmailServiceDashboard extends Construct {
  readonly distribution: Distribution;

  constructor(scope: Construct, id: string, props: EmailServiceDashboardProps) {
    super(scope, id);

    const dir = fileURLToPath(new URL(".", import.meta.url));
    const buildDirectory = `${dir}build`;

    const reverseIndexName = "reverse";

    const table = new TableV2(this, "Table", {
      partitionKey: { name: "pk", type: AttributeType.STRING },
      sortKey: { name: "sk", type: AttributeType.STRING },
      billing: Billing.onDemand(),
      timeToLiveAttribute: "ttl",
      pointInTimeRecoverySpecification:
        props.isProd === true ? { pointInTimeRecoveryEnabled: true } : undefined,
      removalPolicy: props.removalPolicy,
    });

    table.addGlobalSecondaryIndex({
      indexName: reverseIndexName,
      partitionKey: { name: "sk", type: AttributeType.STRING },
      sortKey: { name: "pk", type: AttributeType.STRING },
      projectionType: ProjectionType.INCLUDE,
      nonKeyAttributes: [
        "received",
        "sent",
        "delivered",
        "bounced",
        "complained",
        "rejected",
        "failed",
        "email",
        "type",
        "createdAt",
      ],
    });

    const requests = new Bucket(this, "Requests", {
      accessControl: BucketAccessControl.PRIVATE,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: props.removalPolicy,
    });

    const site = new SvelteKit(this, "Site", {
      runtime: "node",
      invokeMode: InvokeMode.BUFFERED,
      buildDirectory,
      responseHeadersPolicy: props.responseHeadersPolicy,
      toDefaultOrigin: ({ handler }) => {
        props.auth.addAuthorizedEndpoint({ lambda: handler, path: "/{proxy+}" });
        props.auth.grantSdkAccess(handler);
        table.grantReadWriteData(handler);
        requests.grantRead(handler);
        handler.addEnvironment("DASHBOARD_TABLE_NAME", table.tableName);
        handler.addEnvironment("DASHBOARD_REVERSE_INDEX", reverseIndexName);
        handler.addEnvironment("DASHBOARD_REQUESTS_BUCKET", requests.bucketName);

        if (props.auth.api.url == null) throw new Error("Unexpected error - missing api url");
        return new HttpOrigin(Fn.parseDomainName(props.auth.api.url));
      },
    });

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const cfnDist = site.distribution.node.defaultChild as CfnDistribution;
    cfnDist.addPropertyOverride("DistributionConfig.DefaultCacheBehavior.FunctionAssociations", [
      {
        EventType: "viewer-request",
        FunctionARN: props.auth.ensureCookieFunction.functionArn,
      },
    ]);

    const authBehaviour = props.auth.createAuthBehavior(site.distribution);
    site.distribution.addBehavior("/auth/*", authBehaviour.origin, authBehaviour);

    const emails = new Emails(this, "Emails", {
      defaultSender: props.emailSender,
    });

    emails.grantAccess(site.handler);

    const authConsumer = new Nodejs26Function(this, "AuthConsumer", {
      description: "Email service dashboard auth events consumer — sends OTP emails",
      entry: `${dir}authConsumer/`,
      handler: "authConsumer.handler",
      memorySize: 256,
      timeout: Duration.seconds(10),
    });

    emails.grantAccess(authConsumer);

    new Rule(this, "AuthEventsRule", {
      eventBus: props.auth.eventBus,
      eventPattern: {
        source: [props.auth.eventSource],
        detailType: ["EmailCodeAuth", "UnsuccessfulAuth"],
      },
      targets: [new LambdaFunction(authConsumer)],
    });

    const eventConsumer = new Nodejs26Function(this, "EventConsumer", {
      description: "Email service dashboard email events consumer — persists delivery status",
      entry: `${dir}eventConsumer/`,
      handler: "eventConsumer.handler",
      memorySize: 256,
      timeout: Duration.seconds(30),
    });

    table.grantReadWriteData(eventConsumer);
    requests.grantWrite(eventConsumer);
    eventConsumer.addEnvironment("DASHBOARD_TABLE_NAME", table.tableName);
    eventConsumer.addEnvironment("DASHBOARD_REVERSE_INDEX", reverseIndexName);
    eventConsumer.addEnvironment("DASHBOARD_REQUESTS_BUCKET", requests.bucketName);

    if (props.realtime != null) {
      const realtime = new Realtime(this, "Realtime", {
        scope: props.realtime.scope,
        authorizer: props.auth.createRealtimeAuthorizer(this, "RealtimeAuthorizer"),
      });
      realtime.addToDistribution(site.distribution);
      realtime.grantPublish(eventConsumer);
      site.handler.addEnvironment("REALTIME_SCOPE", props.realtime.scope);
    }

    const { queue } = SqsWithDlq.asLambdaInput({ lambda: eventConsumer });

    new Rule(this, "EmailEventsRule", {
      eventPattern: {
        source: ["beesolve.email.api", "aws.ses"],
      },
      targets: [new SqsQueue(queue)],
    });

    this.distribution = site.distribution;
  }
}
