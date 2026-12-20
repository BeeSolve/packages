import { describe, expect, it } from "bun:test";
import { fileURLToPath } from "node:url";

import { AuthGateway } from "@beesolve/auth-service/cdk";
import { Emails } from "@beesolve/email-service/cdk";
import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Distribution } from "aws-cdk-lib/aws-cloudfront";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { strictCsp } from "kit-on-lambda/csp";

import {
  addAuthEventConsumer,
  addDashboardAuthBehaviors,
  authorizedDashboardOrigin,
  createUsersTable,
  dashboardResponseHeadersPolicy,
  grantUsersTable,
} from "../src/cdk.ts";

function makeStack() {
  const stack = new Stack(new App(), "Test", {
    env: { account: "123456789012", region: "eu-central-1" },
  });
  const auth = new AuthGateway(stack, "Auth", {
    stage: "dev",
    frontendUri: "https://placeholder.cloudfront.net",
    allowSignUp: false,
    authorizerCache: "disabled",
  });
  const handler = new Function(stack, "Handler", {
    runtime: Runtime.NODEJS_24_X,
    handler: "index.handler",
    code: Code.fromInline("exports.handler = async () => {};"),
  });
  return { stack, auth, handler };
}

describe("createUsersTable", () => {
  it("creates a retained table with the reverse index", () => {
    const { stack } = makeStack();

    const users = createUsersTable({ scope: stack });

    expect(users.reverseIndexName).toBe("reverse");
    Template.fromStack(stack).hasResource("AWS::DynamoDB::GlobalTable", {
      DeletionPolicy: "Retain",
      Properties: {
        KeySchema: [
          { AttributeName: "pk", KeyType: "HASH" },
          { AttributeName: "sk", KeyType: "RANGE" },
        ],
        GlobalSecondaryIndexes: [
          {
            IndexName: "reverse",
            KeySchema: [
              { AttributeName: "sk", KeyType: "HASH" },
              { AttributeName: "pk", KeyType: "RANGE" },
            ],
            Projection: { ProjectionType: "ALL" },
          },
        ],
      },
    });
  });
});

describe("grantUsersTable", () => {
  it("sets both environment variables with the given prefix", () => {
    const { stack, handler } = makeStack();
    const users = createUsersTable({ scope: stack });

    grantUsersTable({ handler, users, envPrefix: "CLIENT_ERRORS" });

    Template.fromStack(stack).hasResourceProperties("AWS::Lambda::Function", {
      Environment: {
        Variables: {
          CLIENT_ERRORS_USERS_TABLE: Match.anyValue(),
          CLIENT_ERRORS_USERS_REVERSE_INDEX: "reverse",
        },
      },
    });
  });
});

describe("authorizedDashboardOrigin", () => {
  it("returns the auth API origin", () => {
    const { auth, handler } = makeStack();

    const origin = authorizedDashboardOrigin({ auth, handler });

    expect(origin).toBeInstanceOf(HttpOrigin);
  });

  it("sends the handler's generated origin token as x-origin-token", () => {
    const { stack, auth, handler } = makeStack();
    new Distribution(stack, "Distribution", {
      defaultBehavior: { origin: authorizedDashboardOrigin({ auth, handler }) },
    });

    const template = Template.fromStack(stack);
    template.resourceCountIs("AWS::SecretsManager::Secret", 1);
    const secretId = Object.keys(template.findResources("AWS::SecretsManager::Secret")).join();
    const [lambda] = Object.values(
      template.findResources("AWS::Lambda::Function", {
        Properties: { Environment: { Variables: { ORIGIN_TOKEN: Match.anyValue() } } },
      }),
    );
    const [distributionResource] = Object.values(
      template.findResources("AWS::CloudFront::Distribution"),
    );
    const [origin] =
      distributionResource == null
        ? []
        : distributionResource.Properties.DistributionConfig.Origins;

    const envToken = lambda?.Properties.Environment.Variables.ORIGIN_TOKEN;
    expect(JSON.stringify(envToken)).toContain(secretId);
    expect(origin?.OriginCustomHeaders).toEqual([
      { HeaderName: "x-origin-token", HeaderValue: envToken },
    ]);
  });

  it("sets ORIGIN to the gateway's frontend URI", () => {
    const { stack, auth, handler } = makeStack();
    authorizedDashboardOrigin({ auth, handler });

    Template.fromStack(stack).hasResourceProperties("AWS::Lambda::Function", {
      Environment: { Variables: { ORIGIN: "https://placeholder.cloudfront.net" } },
    });
  });
});

describe("addDashboardAuthBehaviors", () => {
  it("adds the auth behavior and the viewer-request function on the default behavior", () => {
    const { stack, auth, handler } = makeStack();
    const distribution = new Distribution(stack, "Distribution", {
      defaultBehavior: { origin: authorizedDashboardOrigin({ auth, handler }) },
    });

    addDashboardAuthBehaviors({ auth, distribution });

    const [resource] = Object.values(
      Template.fromStack(stack).findResources("AWS::CloudFront::Distribution"),
    );
    const config = resource?.Properties.DistributionConfig;
    expect(config.DefaultCacheBehavior.FunctionAssociations).toEqual([
      { EventType: "viewer-request", FunctionARN: expect.anything() },
    ]);
    expect(
      config.CacheBehaviors.map((behavior: { PathPattern: string }) => behavior.PathPattern),
    ).toContain("/auth/*");
  });
});

describe("addAuthEventConsumer", () => {
  it("creates the consumer Lambda and a rule for the sign-in events", () => {
    const { stack, auth } = makeStack();
    const emails = new Emails(stack, "Emails", {
      defaultSender: { name: "Dashboard", emailAddress: "no-reply@example.com" },
    });

    addAuthEventConsumer({
      scope: stack,
      auth,
      emails,
      entry: `${fileURLToPath(new URL(".", import.meta.url))}/`,
      description: "Test auth consumer",
    });

    const template = Template.fromStack(stack);
    template.hasResourceProperties("AWS::Lambda::Function", {
      Description: "Test auth consumer",
      Handler: "authConsumer.handler",
    });
    template.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: {
        "detail-type": ["EmailCodeAuth", "UnsuccessfulAuth"],
      },
    });
  });
});

describe("dashboardResponseHeadersPolicy", () => {
  it("carries the strict CSP header-only directives without overriding the origin", () => {
    const { stack } = makeStack();

    dashboardResponseHeadersPolicy({ scope: stack, id: "Headers" });

    const { contentSecurityPolicy } = strictCsp().headers.securityHeadersBehavior;
    expect(contentSecurityPolicy.contentSecurityPolicy).toContain("frame-ancestors");
    const template = Template.fromStack(stack);
    template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
    template.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          ContentSecurityPolicy: {
            ContentSecurityPolicy: contentSecurityPolicy.contentSecurityPolicy,
            Override: contentSecurityPolicy.override,
          },
        },
      },
    });
  });
});
