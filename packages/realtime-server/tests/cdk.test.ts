import { describe, expect, it } from "bun:test";

import { App, Duration, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Distribution } from "aws-cdk-lib/aws-cloudfront";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { Code, Function as LambdaFunction, Runtime } from "aws-cdk-lib/aws-lambda";
import { RetentionDays } from "aws-cdk-lib/aws-logs";

import { Realtime, RealtimeLogging } from "../dist/cdk.js";

function makeStack(): Stack {
  return new Stack(new App(), "TestStack", {
    env: { account: "123456789012", region: "eu-central-1" },
  });
}

function makeFunction(stack: Stack, id: string): LambdaFunction {
  return new LambdaFunction(stack, id, {
    runtime: Runtime.NODEJS_24_X,
    handler: "index.handler",
    code: Code.fromInline("exports.handler = async () => ({})"),
  });
}

function makeRealtime(stack: Stack, props: { refreshAfter?: Duration; scope?: string } = {}) {
  const handler = makeFunction(stack, "AuthorizerFn");
  const realtime = new Realtime(stack, "Realtime", {
    scope: props.scope ?? "myapp-dev",
    authorizer: { handler, cookies: ["__Host-SID", "__Host-SID", "other"] },
    refreshAfter: props.refreshAfter,
  });
  return { realtime, handler };
}

function makeDistribution(stack: Stack): Distribution {
  return new Distribution(stack, "Distribution", {
    defaultBehavior: { origin: new HttpOrigin("example.com") },
  });
}

function loggingCreateCall(template: Template): string {
  const [resource] = Object.values(template.findResources("Custom::AWS"));
  return JSON.stringify(resource?.Properties.Create);
}

describe("Realtime construct", () => {
  it("creates an active authorizer without signing or caching", () => {
    const stack = makeStack();
    const { realtime } = makeRealtime(stack);
    const template = Template.fromStack(stack);
    template.resourceCountIs("AWS::IoT::Authorizer", 1);
    template.hasResourceProperties("AWS::IoT::Authorizer", {
      SigningDisabled: true,
      EnableCachingForHttp: false,
      Status: "ACTIVE",
      AuthorizerName: realtime.authorizerName,
    });
    expect(realtime.authorizerName.length).toBeLessThanOrEqual(128);
  });

  it("allows IoT to invoke the authorizer for that authorizer only", () => {
    const stack = makeStack();
    makeRealtime(stack);
    Template.fromStack(stack).hasResourceProperties("AWS::Lambda::Permission", {
      Action: "lambda:InvokeFunction",
      Principal: "iot.amazonaws.com",
      SourceArn: { "Fn::GetAtt": [Match.stringLikeRegexp("RealtimeAuthorizer"), "Arn"] },
    });
  });

  it("sets the authorizer environment with defaults", () => {
    const stack = makeStack();
    makeRealtime(stack);
    Template.fromStack(stack).hasResourceProperties("AWS::Lambda::Function", {
      Environment: {
        Variables: {
          BEESOLVE_REALTIME_SCOPE: "myapp-dev",
          BEESOLVE_REALTIME_REFRESH_SECONDS: "3600",
          BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS: "86400",
        },
      },
    });
  });

  it("clamps durations to 5m..24h", () => {
    const low = makeStack();
    makeRealtime(low, { refreshAfter: Duration.seconds(10) });
    Template.fromStack(low).hasResourceProperties("AWS::Lambda::Function", {
      Environment: { Variables: Match.objectLike({ BEESOLVE_REALTIME_REFRESH_SECONDS: "300" }) },
    });
    const high = makeStack();
    makeRealtime(high, { refreshAfter: Duration.days(7) });
    Template.fromStack(high).hasResourceProperties("AWS::Lambda::Function", {
      Environment: { Variables: Match.objectLike({ BEESOLVE_REALTIME_REFRESH_SECONDS: "86400" }) },
    });
  });

  it("throws on an unsafe scope", () => {
    expect(() => makeRealtime(makeStack(), { scope: "a/b" })).toThrow("Invalid realtime scope");
  });

  it("describes the IoT data endpoint with a retained-short log group", () => {
    const stack = makeStack();
    makeRealtime(stack);
    const template = Template.fromStack(stack);
    template.hasResourceProperties("Custom::AWS", {
      Create: Match.stringLikeRegexp("describeEndpoint"),
    });
    template.hasResourceProperties("AWS::Logs::LogGroup", { RetentionInDays: 1 });
  });

  describe("addToDistribution", () => {
    it("adds the /mqtt behavior with a function that sets the authorizer name", () => {
      const stack = makeStack();
      const { realtime } = makeRealtime(stack);
      realtime.addToDistribution(makeDistribution(stack));
      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: {
          CacheBehaviors: [
            Match.objectLike({
              PathPattern: "/mqtt",
              ViewerProtocolPolicy: "https-only",
              AllowedMethods: ["GET", "HEAD", "OPTIONS", "PUT", "PATCH", "POST", "DELETE"],
              FunctionAssociations: [Match.objectLike({ EventType: "viewer-request" })],
            }),
          ],
        },
      });
      template.hasResourceProperties("AWS::CloudFront::Function", {
        FunctionCode: Match.stringLikeRegexp(
          `x-amz-customauthorizer-name.*${realtime.authorizerName}`,
        ),
        FunctionConfig: { Runtime: "cloudfront-js-2.0" },
      });
    });

    it("forwards only the allowlisted cookies, websocket headers and authorizer query string", () => {
      const stack = makeStack();
      const { realtime } = makeRealtime(stack);
      realtime.addToDistribution(makeDistribution(stack));
      Template.fromStack(stack).hasResourceProperties("AWS::CloudFront::OriginRequestPolicy", {
        OriginRequestPolicyConfig: Match.objectLike({
          CookiesConfig: { CookieBehavior: "whitelist", Cookies: ["__Host-SID", "other"] },
          HeadersConfig: {
            HeaderBehavior: "whitelist",
            Headers: [
              "Sec-WebSocket-Key",
              "Sec-WebSocket-Version",
              "Sec-WebSocket-Protocol",
              "Sec-WebSocket-Extensions",
            ],
          },
          QueryStringsConfig: {
            QueryStringBehavior: "whitelist",
            QueryStrings: ["x-amz-customauthorizer-name"],
          },
        }),
      });
    });

    it("throws when called twice", () => {
      const stack = makeStack();
      const { realtime } = makeRealtime(stack);
      const distribution = makeDistribution(stack);
      realtime.addToDistribution(distribution);
      expect(() => realtime.addToDistribution(distribution)).toThrow("once");
    });
  });

  describe("grantPublish", () => {
    it("scopes iot:Publish to the scope and sets the env variables", () => {
      const stack = makeStack();
      const { realtime } = makeRealtime(stack);
      realtime.grantPublish(makeFunction(stack, "PublisherFn"));
      const template = Template.fromStack(stack);
      template.hasResourceProperties("AWS::IAM::Policy", {
        PolicyDocument: {
          Statement: Match.arrayWith([
            {
              Action: "iot:Publish",
              Effect: "Allow",
              Resource: "arn:aws:iot:eu-central-1:123456789012:topic/myapp-dev/*",
            },
          ]),
          Version: "2012-10-17",
        },
      });
      template.hasResourceProperties("AWS::Lambda::Function", {
        Environment: {
          Variables: {
            BEESOLVE_REALTIME_ENDPOINT: Match.anyValue(),
            BEESOLVE_REALTIME_SCOPE: "myapp-dev",
          },
        },
      });
    });
  });
});

describe("RealtimeLogging construct", () => {
  it("creates a role assumable by IoT that writes to AWSIotLogsV2", () => {
    const stack = makeStack();
    new RealtimeLogging(stack, "Logging");
    const template = Template.fromStack(stack);
    template.hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({ Principal: { Service: "iot.amazonaws.com" }, Effect: "Allow" }),
        ],
        Version: "2012-10-17",
      },
    });
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
            Resource: "arn:aws:logs:eu-central-1:123456789012:log-group:AWSIotLogsV2:*",
          }),
        ]),
        Version: "2012-10-17",
      },
    });
  });

  it("creates the AWSIotLogsV2 log group with two weeks retention by default", () => {
    const stack = makeStack();
    new RealtimeLogging(stack, "Logging");
    Template.fromStack(stack).hasResourceProperties("AWS::Logs::LogGroup", {
      LogGroupName: "AWSIotLogsV2",
      RetentionInDays: 14,
    });
  });

  it("honors custom retention and skips the log group on request", () => {
    const custom = makeStack();
    new RealtimeLogging(custom, "Logging", { retention: RetentionDays.ONE_MONTH });
    Template.fromStack(custom).hasResourceProperties("AWS::Logs::LogGroup", {
      LogGroupName: "AWSIotLogsV2",
      RetentionInDays: 30,
    });
    const skipped = makeStack();
    new RealtimeLogging(skipped, "Logging", { createLogGroup: false });
    Template.fromStack(skipped).resourcePropertiesCountIs(
      "AWS::Logs::LogGroup",
      { LogGroupName: "AWSIotLogsV2" },
      0,
    );
  });

  it("makes the custom resource depend on the log group", () => {
    const stack = makeStack();
    new RealtimeLogging(stack, "Logging");
    const resources = Template.fromStack(stack).findResources("Custom::AWS");
    const [logging] = Object.values(resources);
    const logGroups = Template.fromStack(stack).findResources("AWS::Logs::LogGroup", {
      Properties: { LogGroupName: "AWSIotLogsV2" },
    });
    expect(logging?.DependsOn).toEqual(expect.arrayContaining(Object.keys(logGroups)));
  });

  it("defaults to ERROR and scopes PassRole to the role", () => {
    const stack = makeStack();
    new RealtimeLogging(stack, "Logging");
    const template = Template.fromStack(stack);
    expect(loggingCreateCall(template)).toMatch(/defaultLogLevel\\+":\\+"ERROR/);
    template.hasResourceProperties("Custom::AWS", {
      Delete: Match.stringLikeRegexp("disableAllLogs"),
    });
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: "iam:PassRole",
            Resource: { "Fn::GetAtt": [Match.stringLikeRegexp("LoggingRole"), "Arn"] },
          }),
        ]),
        Version: "2012-10-17",
      },
    });
  });

  it("passes event overrides", () => {
    const stack = makeStack();
    new RealtimeLogging(stack, "Logging", {
      level: "INFO",
      eventOverrides: [{ eventType: "Publish-In", level: "DISABLED" }],
    });
    const call = loggingCreateCall(Template.fromStack(stack));
    expect(call).toMatch(/defaultLogLevel\\+":\\+"INFO/);
    expect(call).toMatch(/eventConfigurations.*Publish-In.*DISABLED/);
  });
});
