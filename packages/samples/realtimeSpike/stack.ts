import { resolve } from "node:path";

import { AuthGateway } from "@beesolve/auth-service/cdk";
import { Nodejs24Function } from "@beesolve/cdk-constructs";
import { EmailAlarms } from "@beesolve/cdk-email-alarms";
import type { App, StackProps } from "aws-cdk-lib";
import { CfnOutput, Duration, Fn, RemovalPolicy, Stack } from "aws-cdk-lib";
import {
  AllowedMethods,
  CachePolicy,
  Function as CfFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  OriginProtocolPolicy,
  OriginRequestCookieBehavior,
  OriginRequestHeaderBehavior,
  OriginRequestPolicy,
  OriginRequestQueryStringBehavior,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { Rule } from "aws-cdk-lib/aws-events";
import { LambdaFunction } from "aws-cdk-lib/aws-events-targets";
import { Effect, PolicyStatement, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { CfnAuthorizer } from "aws-cdk-lib/aws-iot";
import { InvokeMode } from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from "aws-cdk-lib/custom-resources";
import { SvelteKit } from "kit-on-lambda/cdk";

export class RealtimeSpikeStack extends Stack {
  constructor(scope: App, id: string, props: StackProps) {
    super(scope, id, props);

    const frontendUri = process.env.SPIKE_FRONTEND_URI;
    if (frontendUri == null) throw new Error("SPIKE_FRONTEND_URI must be set");

    const alarms = new EmailAlarms(this, "Alarms", { emailAddress: "spike@example.com" });
    const auth = new AuthGateway(this, "Auth", {
      stage: "dev",
      frontendUri,
      allowSignUp: true,
      alarms,
    });

    const endpointCall = {
      service: "Iot",
      action: "describeEndpoint",
      physicalResourceId: PhysicalResourceId.of("iot-endpoint"),
      parameters: { endpointType: "iot:Data-ATS" },
    };
    const endpoint = new AwsCustomResource(this, "IotEndpoint", {
      onCreate: endpointCall,
      onUpdate: endpointCall,
      installLatestAwsSdk: false,
      policy: AwsCustomResourcePolicy.fromSdkCalls({
        resources: AwsCustomResourcePolicy.ANY_RESOURCE,
      }),
      logGroup: new LogGroup(this, "IotEndpointLogs", {
        retention: RetentionDays.ONE_DAY,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    });
    const iotHost = endpoint.getResponseField("endpointAddress");

    const authorizerFn = new Nodejs24Function(this, "IotAuthorizer", {
      entry: resolve(import.meta.dirname, "authorizer.ts"),
      memorySize: 256,
      timeout: Duration.seconds(10),
    });
    auth.grantSessionAccess(authorizerFn);

    const authorizerName = `${id}Authorizer`;
    const cfnAuthorizer = new CfnAuthorizer(this, "IotCfnAuthorizer", {
      authorizerName,
      authorizerFunctionArn: authorizerFn.functionArn,
      signingDisabled: true,
      enableCachingForHttp: false,
      status: "ACTIVE",
    });
    authorizerFn.addPermission("AllowIot", {
      principal: new ServicePrincipal("iot.amazonaws.com"),
      sourceArn: cfnAuthorizer.attrArn,
    });

    const site = new SvelteKit(this, "Site", {
      runtime: "node",
      invokeMode: InvokeMode.BUFFERED,
      buildDirectory: resolve(import.meta.dirname, "./site/build"),
      toDefaultOrigin: ({ handler }) => {
        handler.addEnvironment("IOT_ENDPOINT", iotHost);
        handler.addEnvironment("REALTIME_SCOPE", "spike");
        auth.addPublicEndpoint({ lambda: handler });
        auth.grantSessionAccess(handler);
        auth.grantSdkAccess(handler);
        handler.addToRolePolicy(
          new PolicyStatement({ actions: ["iot:Publish"], resources: ["*"] }),
        );
        if (auth.api.url == null) throw Error(`Unexpected error - missing api url`);
        return new HttpOrigin(Fn.parseDomainName(auth.api.url));
      },
    });

    const authBehaviour = auth.createAuthBehavior(site.distribution);
    site.distribution.addBehavior("/auth/*", authBehaviour.origin, authBehaviour);

    const addAuthorizerName = new CfFunction(this, "AddAuthorizerName", {
      runtime: FunctionRuntime.JS_2_0,
      code: FunctionCode.fromInline(`function handler(event) {
  var request = event.request;
  request.querystring = { "x-amz-customauthorizer-name": { value: "${authorizerName}" } };
  return request;
}`),
    });
    site.distribution.addBehavior(
      "/mqtt",
      new HttpOrigin(iotHost, {
        protocolPolicy: OriginProtocolPolicy.HTTPS_ONLY,
        readTimeout: Duration.seconds(60),
        keepaliveTimeout: Duration.seconds(60),
      }),
      {
        allowedMethods: AllowedMethods.ALLOW_ALL,
        viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
        cachePolicy: CachePolicy.CACHING_DISABLED,
        originRequestPolicy: new OriginRequestPolicy(this, "MqttOriginRequest", {
          cookieBehavior: OriginRequestCookieBehavior.allowList("__Host-SID"),
          headerBehavior: OriginRequestHeaderBehavior.allowList(
            "Sec-WebSocket-Key",
            "Sec-WebSocket-Version",
            "Sec-WebSocket-Protocol",
            "Sec-WebSocket-Extensions",
          ),
          queryStringBehavior: OriginRequestQueryStringBehavior.allowList(
            "x-amz-customauthorizer-name",
          ),
        }),
        functionAssociations: [
          { function: addAuthorizerName, eventType: FunctionEventType.VIEWER_REQUEST },
        ],
      },
    );

    const loggingRole = new Role(this, "IotLoggingRole", {
      assumedBy: new ServicePrincipal("iot.amazonaws.com"),
    });
    loggingRole.addToPolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [`arn:aws:logs:${this.region}:${this.account}:log-group:AWSIotLogsV2:*`],
      }),
    );
    const loggingCall = {
      service: "Iot",
      action: "setV2LoggingOptions",
      physicalResourceId: PhysicalResourceId.of("iot-logging"),
      parameters: { defaultLogLevel: "INFO", roleArn: loggingRole.roleArn },
    };
    const logging = new AwsCustomResource(this, "IotLogging", {
      onCreate: loggingCall,
      onUpdate: loggingCall,
      onDelete: {
        service: "Iot",
        action: "setV2LoggingOptions",
        physicalResourceId: PhysicalResourceId.of("iot-logging"),
        parameters: { disableAllLogs: true, defaultLogLevel: "DISABLED" },
      },
      installLatestAwsSdk: false,
      policy: AwsCustomResourcePolicy.fromStatements([
        new PolicyStatement({ actions: ["iot:SetV2LoggingOptions"], resources: ["*"] }),
        new PolicyStatement({ actions: ["iam:PassRole"], resources: [loggingRole.roleArn] }),
      ]),
      logGroup: new LogGroup(this, "IotLoggingLogs", {
        retention: RetentionDays.ONE_DAY,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    });
    logging.node.addDependency(loggingRole);

    const consumer = new Nodejs24Function(this, "Consumer", {
      entry: resolve(import.meta.dirname, "consumer.ts"),
      memorySize: 256,
      timeout: Duration.seconds(10),
    });
    new Rule(this, "AuthEventsRule", {
      eventPattern: {
        source: ["beesolve.auth.api"],
        detailType: ["EmailCodeAuth", "UnsuccessfulAuth"],
      },
      targets: [new LambdaFunction(consumer)],
    });

    new CfnOutput(this, "Url", { value: `https://${site.distribution.distributionDomainName}` });
  }
}
