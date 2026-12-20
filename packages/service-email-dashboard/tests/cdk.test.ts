import { describe, expect, test } from "bun:test";

import { AuthGateway } from "@beesolve/auth-service/cdk";
import { App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { ResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";

import { EmailServiceDashboard } from "../dist/cdk.js";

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

  new EmailServiceDashboard(stack, "Dashboard", {
    auth,
    emailSender: { name: "Dashboard", emailAddress: "no-reply@example.com" },
    responseHeadersPolicy:
      props.withHeadersPolicy === true
        ? new ResponseHeadersPolicy(stack, "Headers", {})
        : undefined,
  });

  return Template.fromStack(stack);
}

describe("EmailServiceDashboard", () => {
  test("creates a CloudFront distribution", () => {
    makeTemplate().resourceCountIs("AWS::CloudFront::Distribution", 1);
  });

  test("attaches the response headers policy to the default and static asset behaviors", () => {
    const [distribution] = Object.values(
      makeTemplate({ withHeadersPolicy: true }).findResources("AWS::CloudFront::Distribution"),
    );
    const config = distribution?.Properties.DistributionConfig;
    const staticBehaviors = config.CacheBehaviors.filter(
      (behavior: { PathPattern: string }) => behavior.PathPattern !== "/auth/*",
    );

    expect(config.DefaultCacheBehavior.ResponseHeadersPolicyId).toBeDefined();
    expect(staticBehaviors.length).toBeGreaterThan(0);
    for (const behavior of staticBehaviors) {
      expect(behavior.ResponseHeadersPolicyId).toBeDefined();
    }
  });

  test("keeps the logical ids of the auth and data resources stable", () => {
    const template = makeTemplate();

    expect(Object.keys(template.findResources("AWS::DynamoDB::GlobalTable"))).toContain(
      "DashboardTable85F7C0B3",
    );
    expect(Object.keys(template.findResources("AWS::Lambda::Function"))).toEqual(
      expect.arrayContaining(["DashboardAuthConsumer934D2353", "DashboardEventConsumer2282371A"]),
    );
    expect(Object.keys(template.findResources("AWS::Events::Rule"))).toEqual(
      expect.arrayContaining([
        "DashboardAuthEventsRuleDB5F798F",
        "DashboardEmailEventsRule13A4EE79",
      ]),
    );
  });
});
