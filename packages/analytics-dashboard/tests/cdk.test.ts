import { describe, expect, test } from "bun:test";

import { AnalyticsProcessor } from "@beesolve/analytics-processor/cdk";
import { AuthGateway } from "@beesolve/auth-service/cdk";
import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { ResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
import { strictCsp } from "kit-on-lambda/csp";

import { AnalyticsDashboard } from "../dist/cdk.js";

function makeTemplate(props: { readonly withHeadersPolicy?: boolean } = {}): Template {
  const app = new App();
  const stack = new Stack(app, "TestStack", {
    env: { account: "123456789012", region: "eu-central-1" },
  });

  const auth = new AuthGateway(stack, "Auth", {
    stage: "dev",
    frontendUri: "https://placeholder.cloudfront.net",
    allowSignUp: false,
    authorizerCache: "disabled",
  });

  const processor = new AnalyticsProcessor(stack, "Processor", {
    athenaDatabase: "cf_logs_db",
    athenaV2Table: "cf_logs_v2_table",
    athenaWorkgroup: "cf_workgroup",
    logBucketArn: "arn:aws:s3:::example-log-bucket",
  });

  new AnalyticsDashboard(stack, "Dashboard", {
    auth,
    processor,
    emailSender: { name: "Analytics Dashboard", emailAddress: "no-reply@example.com" },
    responseHeadersPolicy:
      props.withHeadersPolicy === true
        ? new ResponseHeadersPolicy(stack, "Headers", {})
        : undefined,
  });

  return Template.fromStack(stack);
}

describe("AnalyticsDashboard", () => {
  test("provisions a CloudFront distribution for the SvelteKit site", () => {
    makeTemplate().resourceCountIs("AWS::CloudFront::Distribution", 1);
  });

  test("creates a strict CSP response headers policy by default and uses it on every behavior", () => {
    const template = makeTemplate();

    template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
    template.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          ContentSecurityPolicy: {
            ContentSecurityPolicy:
              strictCsp().headers.securityHeadersBehavior.contentSecurityPolicy
                .contentSecurityPolicy,
            Override: false,
          },
        },
      },
    });
    const [policyId] = Object.keys(
      template.findResources("AWS::CloudFront::ResponseHeadersPolicy"),
    );
    expect(policyId).toMatch(/^DashboardResponseHeadersPolicy/);
    expectPolicyOnBehaviors({ template, policyId: policyId ?? "" });
  });

  test("does not create the default policy when one is passed", () => {
    const template = makeTemplate({ withHeadersPolicy: true });

    template.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
    const [policyId] = Object.keys(
      template.findResources("AWS::CloudFront::ResponseHeadersPolicy"),
    );
    expect(policyId).toMatch(/^Headers/);
    expectPolicyOnBehaviors({ template, policyId: policyId ?? "" });
  });

  test("adds an /auth/* cache behavior", () => {
    makeTemplate().hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CacheBehaviors: Match.arrayWith([Match.objectLike({ PathPattern: "/auth/*" })]),
      },
    });
  });

  test("creates a users table with a reverse GSI", () => {
    const template = makeTemplate();
    const tables = template.findResources("AWS::DynamoDB::GlobalTable");
    const usersTables = Object.values(tables).filter((table) =>
      (table.Properties.GlobalSecondaryIndexes ?? []).some(
        (index: { IndexName?: string }) => index.IndexName === "reverse",
      ),
    );
    expect(usersTables.length).toBeGreaterThanOrEqual(1);

    template.hasResourceProperties("AWS::DynamoDB::GlobalTable", {
      GlobalSecondaryIndexes: Match.arrayWith([
        Match.objectLike({
          IndexName: "reverse",
          KeySchema: [
            { AttributeName: "sk", KeyType: "HASH" },
            { AttributeName: "pk", KeyType: "RANGE" },
          ],
        }),
      ]),
    });
  });

  test("creates an auth-events consumer Lambda and EventBridge rule", () => {
    const template = makeTemplate();
    template.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: Match.objectLike({
        "detail-type": ["EmailCodeAuth", "UnsuccessfulAuth"],
      }),
    });
    const consumers = template.findResources("AWS::Lambda::Function", {
      Properties: {
        Description: Match.stringLikeRegexp("auth events consumer"),
      },
    });
    expect(Object.keys(consumers).length).toBeGreaterThanOrEqual(1);
  });

  test("keeps the logical ids of the kit-provisioned resources stable", () => {
    const template = makeTemplate();

    const tables = template.findResources("AWS::DynamoDB::GlobalTable");
    expect(Object.keys(tables)).toContain("DashboardUsersTable6BE9CA05");
    const usersTable = tables["DashboardUsersTable6BE9CA05"];
    expect(usersTable?.DeletionPolicy).toBe("Retain");
    expect(usersTable?.Properties.GlobalSecondaryIndexes).toEqual([
      {
        IndexName: "reverse",
        KeySchema: [
          { AttributeName: "sk", KeyType: "HASH" },
          { AttributeName: "pk", KeyType: "RANGE" },
        ],
        Projection: { ProjectionType: "ALL" },
      },
    ]);

    expect(Object.keys(template.findResources("AWS::Lambda::Function"))).toContain(
      "DashboardAuthConsumer934D2353",
    );
    expect(Object.keys(template.findResources("AWS::Events::Rule"))).toContain(
      "DashboardAuthEventsRuleDB5F798F",
    );
  });
});

function expectPolicyOnBehaviors(props: { template: Template; policyId: string }): void {
  const [distribution] = Object.values(
    props.template.findResources("AWS::CloudFront::Distribution"),
  );
  const config = distribution?.Properties.DistributionConfig;
  const behaviors = [
    config.DefaultCacheBehavior,
    ...config.CacheBehaviors.filter(
      (behavior: { PathPattern: string }) => behavior.PathPattern !== "/auth/*",
    ),
  ];

  expect(behaviors.length).toBeGreaterThan(1);
  for (const behavior of behaviors) {
    expect(behavior.ResponseHeadersPolicyId).toEqual({ Ref: props.policyId });
  }
}
