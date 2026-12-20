import { describe, expect, test } from "bun:test";

import { AuthGateway } from "@beesolve/auth-service/cdk";
import { DmarcConsumer } from "@beesolve/dmarc-consumer/cdk";
import { App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { ResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
import { strictCsp } from "kit-on-lambda/csp";

import { DmarcDashboard } from "../dist/cdk.js";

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

  const consumer = new DmarcConsumer(stack, "Consumer");

  new DmarcDashboard(stack, "Dashboard", {
    auth,
    consumer,
    emailSender: { name: "Dashboard", emailAddress: "no-reply@example.com" },
    responseHeadersPolicy:
      props.withHeadersPolicy === true
        ? new ResponseHeadersPolicy(stack, "Headers", {})
        : undefined,
  });

  return Template.fromStack(stack);
}

describe("DmarcDashboard", () => {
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

  test("keeps the logical ids of the kit-provisioned resources stable", () => {
    const template = makeTemplate();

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
