import { describe, expect, it } from "bun:test";

import { App, Stack } from "aws-cdk-lib";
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
