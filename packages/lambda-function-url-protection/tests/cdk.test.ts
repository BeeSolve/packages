import { describe, expect, test } from "bun:test";

import { App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { Code, Function as LambdaFunction, Runtime } from "aws-cdk-lib/aws-lambda";

import { protectedFunctionUrlOrigin } from "../index";

function functionUrlProperties(props: { readonly allowedOrigins?: Array<string> }) {
  const stack = new Stack(new App(), "Test");
  const handler = new LambdaFunction(stack, "Handler", {
    runtime: Runtime.NODEJS_24_X,
    handler: "index.handler",
    code: Code.fromInline("export const handler = () => {}"),
  });
  protectedFunctionUrlOrigin({ handler, ...props });

  const [url] = Object.values(Template.fromStack(stack).findResources("AWS::Lambda::Url"));
  return url?.Properties;
}

describe("protectedFunctionUrlOrigin CORS", () => {
  test("allows every origin by default", () => {
    expect(functionUrlProperties({}).Cors.AllowOrigins).toEqual(["*"]);
  });

  test("uses the given origins", () => {
    expect(
      functionUrlProperties({ allowedOrigins: ["https://example.com"] }).Cors.AllowOrigins,
    ).toEqual(["https://example.com"]);
  });

  test("configures no CORS for an empty list", () => {
    expect(functionUrlProperties({ allowedOrigins: [] }).Cors).toBeUndefined();
  });
});
