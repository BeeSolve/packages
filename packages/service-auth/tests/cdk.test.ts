/* oxlint-disable typescript/no-non-null-assertion */
import { describe, expect, it } from "bun:test";

import { App, Duration, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";

import { AuthGateway, AuthService } from "../dist/cdk.js";

describe.each([
  ["AuthService", AuthService],
  ["AuthGateway", AuthGateway],
] as const)("%s.grantSessionVerifyAccess", (_name, Construct) => {
  it("grants read-only access to the sessions table and sets the session environment", () => {
    const stack = new Stack(new App(), "Test", {
      env: { account: "111122223333", region: "eu-central-1" },
    });
    const auth = new Construct(stack, "Auth", {
      stage: "stg",
      frontendUri: "https://app.example.com",
      allowSignUp: true,
    });
    const handler = new Function(stack, "Handler", {
      runtime: Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: Code.fromInline("exports.handler = async () => {};"),
    });

    auth.grantSessionVerifyAccess(handler);

    const template = Template.fromStack(stack);
    const policies = template.findResources("AWS::IAM::Policy", {
      Properties: { Roles: [{ Ref: Match.stringLikeRegexp("^Handler") }] },
    });
    const actions = Object.values(policies).flatMap((policy) =>
      policy.Properties.PolicyDocument.Statement.flatMap(
        (statement: { Action: string | Array<string> }) => [statement.Action].flat(),
      ),
    );
    expect(actions).toContain("dynamodb:GetItem");
    expect(actions).not.toContain("dynamodb:PutItem");
    expect(actions).not.toContain("dynamodb:UpdateItem");
    expect(actions).not.toContain("dynamodb:DeleteItem");

    const handlerFunction = Object.values(template.findResources("AWS::Lambda::Function")).find(
      (resource) => resource.Properties.Handler === "index.handler",
    );
    expect(Object.keys(handlerFunction?.Properties.Environment.Variables ?? {})).toEqual(
      expect.arrayContaining([
        "BEESOLVE_AUTH_SESSIONS_TABLE_NAME",
        "BEESOLVE_AUTH_SESSIONS_USER_ID_INDEX_NAME",
        "BEESOLVE_AUTH_SESSION_MAX_AGE",
      ]),
    );
  });
});

describe.each([
  ["AuthService", AuthService],
  ["AuthGateway", AuthGateway],
] as const)("%s devices table", (_name, Construct) => {
  function synth(extra: Record<string, unknown> = {}) {
    const stack = new Stack(new App(), "Test", {
      env: { account: "111122223333", region: "eu-central-1" },
    });
    new Construct(stack, "Auth", {
      stage: "stg",
      frontendUri: "https://app.example.com",
      allowSignUp: true,
      ...extra,
    });
    return Template.fromStack(stack);
  }

  const authHandler = (template: Template) =>
    Object.entries(template.findResources("AWS::Lambda::Function")).find(
      ([, resource]) => resource.Properties.Handler === "api.handler",
    )!;

  it("creates an on-demand table keyed by pk and sk with expiresAt TTL", () => {
    synth().hasResourceProperties("AWS::DynamoDB::GlobalTable", {
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
      BillingMode: "PAY_PER_REQUEST",
      TimeToLiveSpecification: { AttributeName: "expiresAt", Enabled: true },
    });
  });

  it("passes the table name and 365 day retention to the auth handler", () => {
    const [, fn] = authHandler(synth());
    const env = fn.Properties.Environment.Variables;
    expect(env.DEVICES_TABLE_NAME).toBeDefined();
    expect(env.DEVICE_MAX_AGE).toBe("31536000");
  });

  it("sets ALLOWED_ORIGINS only when allowedOrigins is given", () => {
    const [, unset] = authHandler(synth());
    expect(unset.Properties.Environment.Variables.ALLOWED_ORIGINS).toBeUndefined();
    const [, set] = authHandler(
      synth({ allowedOrigins: ["https://a.example.com", "https://b.example.com"] }),
    );
    expect(set.Properties.Environment.Variables.ALLOWED_ORIGINS).toBe(
      "https://a.example.com,https://b.example.com",
    );
  });

  it("honors deviceRetention", () => {
    const [, fn] = authHandler(synth({ deviceRetention: Duration.days(30) }));
    expect(fn.Properties.Environment.Variables.DEVICE_MAX_AGE).toBe("2592000");
  });

  it("grants the auth handler only UpdateItem (no Query) on the devices table", () => {
    const template = synth();
    const [, fn] = authHandler(template);
    const role = fn.Properties.Role["Fn::GetAtt"][0];
    const devicesStatements = Object.values(template.findResources("AWS::IAM::Policy"))
      .filter((policy) => policy.Properties.Roles.some((r: { Ref: string }) => r.Ref === role))
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement)
      .filter((statement: { Resource: unknown }) =>
        JSON.stringify(statement.Resource).includes("Devices"),
      );
    const actions = devicesStatements.flatMap((statement: { Action: string | Array<string> }) =>
      [statement.Action].flat(),
    );
    expect(actions.toSorted()).toEqual(["dynamodb:UpdateItem"]);
  });

  it("grants the SDK handler only Query on the devices table and passes its name", () => {
    const template = synth();
    const [, fn] = Object.entries(template.findResources("AWS::Lambda::Function")).find(
      ([, resource]) => resource.Properties.Handler === "sdkHandler.handler",
    )!;
    expect(fn.Properties.Environment.Variables.DEVICES_TABLE_NAME).toBeDefined();
    const role = fn.Properties.Role["Fn::GetAtt"][0];
    const actions = Object.values(template.findResources("AWS::IAM::Policy"))
      .filter((policy) => policy.Properties.Roles.some((r: { Ref: string }) => r.Ref === role))
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement)
      .filter((statement: { Resource: unknown }) =>
        JSON.stringify(statement.Resource).includes("Devices"),
      )
      .flatMap((statement: { Action: string | Array<string> }) => [statement.Action].flat());
    expect(actions).toEqual(["dynamodb:Query"]);
  });
});
