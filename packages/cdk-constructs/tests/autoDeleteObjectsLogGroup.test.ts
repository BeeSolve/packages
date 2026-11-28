import { describe, expect, test } from "bun:test";

import { App, RemovalPolicy, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { RetentionDays } from "aws-cdk-lib/aws-logs";
import { Bucket } from "aws-cdk-lib/aws-s3";

import { ownAutoDeleteObjectsLogGroup } from "../src/autoDeleteObjectsLogGroup";

interface Resource {
  Type: string;
  Properties?: Record<string, unknown>;
  DependsOn?: Array<string>;
  DeletionPolicy?: string;
}

function makeStack(): Stack {
  return new Stack(new App(), "TestStack", {
    env: { account: "123456789012", region: "eu-central-1" },
  });
}

function addAutoDeleteBucket(props: { stack: Stack; id: string }): void {
  new Bucket(props.stack, props.id, {
    removalPolicy: RemovalPolicy.DESTROY,
    autoDeleteObjects: true,
  });
}

function entriesOfType(props: { stack: Stack; type: string }): Array<[string, Resource]> {
  const resources: Record<string, Resource> = Template.fromStack(props.stack).toJSON().Resources;
  return Object.entries(resources).filter(([, resource]) => resource.Type === props.type);
}

describe("ownAutoDeleteObjectsLogGroup", () => {
  test("creates one log group named after the provider handler, deleted with the stack", () => {
    const stack = makeStack();
    ownAutoDeleteObjectsLogGroup(stack);
    addAutoDeleteBucket({ stack, id: "First" });
    addAutoDeleteBucket({ stack, id: "Second" });

    const logGroups = entriesOfType({ stack, type: "AWS::Logs::LogGroup" });
    const handlers = entriesOfType({ stack, type: "AWS::Lambda::Function" });

    expect(logGroups).toHaveLength(1);
    expect(handlers).toHaveLength(1);
    const logGroup = logGroups[0]?.[1];
    expect(logGroup?.DeletionPolicy).toBe("Delete");
    expect(logGroup?.Properties?.RetentionInDays).toBe(7);
    expect(logGroup?.Properties?.LogGroupName).toEqual({
      "Fn::Join": ["", ["/aws/lambda/", { Ref: handlers[0]?.[0] }]],
    });
  });

  test("makes every auto-delete custom resource depend on the log group", () => {
    const stack = makeStack();
    addAutoDeleteBucket({ stack, id: "First" });
    ownAutoDeleteObjectsLogGroup(stack);
    addAutoDeleteBucket({ stack, id: "Second" });

    const logGroupId = entriesOfType({ stack, type: "AWS::Logs::LogGroup" })[0]?.[0];
    const customResources = entriesOfType({ stack, type: "Custom::S3AutoDeleteObjects" });

    expect(customResources).toHaveLength(2);
    for (const [, customResource] of customResources) {
      expect(customResource.DependsOn).toContain(logGroupId);
    }
  });

  test("removes logs:CreateLogGroup from the provider role", () => {
    const stack = makeStack();
    addAutoDeleteBucket({ stack, id: "Bucket" });
    ownAutoDeleteObjectsLogGroup(stack);

    const role = entriesOfType({ stack, type: "AWS::IAM::Role" }).find(([id]) =>
      id.startsWith("CustomS3AutoDeleteObjectsCustomResourceProviderRole"),
    )?.[1];
    const policies = JSON.stringify(role?.Properties?.Policies);

    expect(role?.Properties?.ManagedPolicyArns).toBeUndefined();
    expect(policies).toContain("logs:CreateLogStream");
    expect(policies).toContain("logs:PutLogEvents");
    expect(policies).not.toContain("logs:CreateLogGroup");
  });

  test("uses the given retention", () => {
    const stack = makeStack();
    addAutoDeleteBucket({ stack, id: "Bucket" });
    ownAutoDeleteObjectsLogGroup(stack, { retention: RetentionDays.ONE_MONTH });

    const logGroup = entriesOfType({ stack, type: "AWS::Logs::LogGroup" })[0]?.[1];
    expect(logGroup?.Properties?.RetentionInDays).toBe(30);
  });

  test("leaves a stack without auto-delete buckets unchanged", () => {
    const stack = makeStack();
    new Bucket(stack, "Plain");
    ownAutoDeleteObjectsLogGroup(stack);

    expect(entriesOfType({ stack, type: "AWS::Logs::LogGroup" })).toHaveLength(0);
    expect(entriesOfType({ stack, type: "AWS::Lambda::Function" })).toHaveLength(0);
  });
});
