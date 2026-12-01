import { describe, expect, it } from "bun:test";

import { createImageOptimizerDistribution } from "@beesolve/image-optimizer/cdk";
import { App, Stack } from "aws-cdk-lib";
import { RemovalPolicy } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { PublicKey } from "aws-cdk-lib/aws-cloudfront";
import { SnsTopic } from "aws-cdk-lib/aws-events-targets";
import { Bucket } from "aws-cdk-lib/aws-s3";
import { Topic } from "aws-cdk-lib/aws-sns";

import { FileStorage } from "../cdk";
import type { FileStorageProps } from "../cdk";

const env = { account: "123456789012", region: "eu-central-1" };

interface Created {
  stack: Stack;
  storage: FileStorage;
  template: () => Template;
}

function create(props: Partial<FileStorageProps> = {}): Created {
  const stack = new Stack(new App(), "Test", { env });
  const distribution = createImageOptimizerDistribution({
    scope: stack,
    id: "Distribution",
    bucket: new Bucket(stack, "Unused"),
  });
  const storage = new FileStorage(stack, "Files", {
    distribution,
    allowedOrigins: ["https://app.example.com"],
    ...props,
  });
  return { stack, storage, template: () => Template.fromStack(stack) };
}

function cacheBehaviors(template: Template): Array<Record<string, unknown>> {
  const [distribution] = Object.values(template.findResources("AWS::CloudFront::Distribution"));
  return distribution?.Properties.DistributionConfig.CacheBehaviors ?? [];
}

function keyPairLogGroups(template: Template): Array<string> {
  return Object.keys(template.findResources("AWS::Logs::LogGroup")).filter((logicalId) =>
    logicalId.includes("KeyPair"),
  );
}

describe("FileStorage bucket", () => {
  it("blocks public access, enforces TLS and aborts incomplete multipart uploads", () => {
    const template = create().template();
    template.hasResourceProperties("AWS::S3::Bucket", {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      LifecycleConfiguration: {
        Rules: [
          Match.objectLike({
            AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
            Status: "Enabled",
          }),
        ],
      },
    });
    template.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Condition: { Bool: { "aws:SecureTransport": "false" } } }),
        ]),
      },
    });
  });

  it("allows the given origins and exposes ETag", () => {
    const template = create().template();
    template.hasResourceProperties("AWS::S3::Bucket", {
      CorsConfiguration: {
        CorsRules: [
          {
            AllowedMethods: ["PUT", "GET", "HEAD"],
            AllowedOrigins: ["https://app.example.com"],
            AllowedHeaders: ["*"],
            ExposedHeaders: ["ETag"],
          },
        ],
      },
    });
  });

  it("enables EventBridge notifications", () => {
    const template = create().template();
    template.hasResourceProperties("Custom::S3BucketNotifications", {
      NotificationConfiguration: { EventBridgeConfiguration: {} },
    });
  });

  it("is retained by default and is not emptied", () => {
    const template = create().template();
    const [bucket] = Object.values(
      template.findResources("AWS::S3::Bucket", {
        Properties: { CorsConfiguration: Match.anyValue() },
      }),
    );
    expect(bucket?.DeletionPolicy).toBe("Retain");
    expect(Object.keys(template.findResources("Custom::S3AutoDeleteObjects"))).toHaveLength(1);
  });

  it("empties and deletes the bucket and secret with DESTROY", () => {
    const template = create({ removalPolicy: RemovalPolicy.DESTROY }).template();
    template.hasResource("AWS::S3::Bucket", {
      Properties: { CorsConfiguration: Match.anyValue() },
      DeletionPolicy: "Delete",
    });
    template.hasResource("AWS::SecretsManager::Secret", { DeletionPolicy: "Delete" });
    expect(Object.keys(template.findResources("Custom::S3AutoDeleteObjects"))).toHaveLength(2);
  });

  it("throws when allowedOrigins is empty", () => {
    expect(() => create({ allowedOrigins: [] })).toThrow("allowedOrigins");
  });
});

describe("FileStorage key group", () => {
  it("trusts the key group only on private behaviors", () => {
    const template = create().template();
    const behaviors = cacheBehaviors(template);
    const privateBehaviors = behaviors.filter((behavior) =>
      String(behavior.PathPattern).startsWith("/private/"),
    );
    const publicBehaviors = behaviors.filter((behavior) =>
      String(behavior.PathPattern).startsWith("/public/"),
    );
    expect(privateBehaviors.length).toBeGreaterThan(0);
    expect(publicBehaviors.length).toBeGreaterThan(0);
    for (const behavior of privateBehaviors) {
      expect(behavior.TrustedKeyGroups).toHaveLength(1);
    }
    for (const behavior of publicBehaviors) {
      expect(behavior.TrustedKeyGroups).toBeUndefined();
    }
    template.resourceCountIs("AWS::CloudFront::KeyGroup", 1);
  });

  it("applies the nosniff response headers policy to both prefixes", () => {
    const template = create().template();
    template.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: { ContentTypeOptions: { Override: true } },
      },
    });
    const behaviors = cacheBehaviors(template).filter((behavior) =>
      String(behavior.PathPattern).endsWith("/*"),
    );
    expect(behaviors.length).toBeGreaterThan(0);
    for (const behavior of behaviors) {
      expect(behavior.ResponseHeadersPolicyId).toBeDefined();
    }
  });

  it("generates a key pair with a secret and owned log groups", () => {
    const { storage, template } = create();
    const built = template();
    built.resourceCountIs("AWS::SecretsManager::Secret", 1);
    built.resourceCountIs("AWS::CloudFront::PublicKey", 0);
    built.resourceCountIs("AWS::CloudFormation::CustomResource", 1);
    expect(keyPairLogGroups(built)).toHaveLength(2);
    built.hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs24.x",
      Handler: "index.handler",
    });
    expect(storage.privateKeySecret).toBeDefined();
    expect(storage.keyPairId).toBeDefined();
  });

  it("creates no custom resource and no secret for bring-your-own keys", () => {
    const stack = new Stack(new App(), "Own", { env });
    const publicKey = PublicKey.fromPublicKeyId(stack, "Key", "K123");
    const distribution = createImageOptimizerDistribution({
      scope: stack,
      id: "Distribution",
      bucket: new Bucket(stack, "Unused"),
    });
    const storage = new FileStorage(stack, "Files", {
      distribution,
      allowedOrigins: ["https://app.example.com"],
      publicKeys: [publicKey],
    });
    const template = Template.fromStack(stack);
    template.resourceCountIs("AWS::SecretsManager::Secret", 0);
    template.resourceCountIs("AWS::CloudFormation::CustomResource", 0);
    expect(keyPairLogGroups(template)).toHaveLength(0);
    template.hasResourceProperties("AWS::CloudFront::KeyGroup", {
      KeyGroupConfig: { Items: ["K123"] },
    });
    expect(storage.privateKeySecret).toBeUndefined();
    expect(storage.keyPairId).toBe("K123");
  });

  it("throws when publicKeys is empty", () => {
    expect(() => create({ publicKeys: [] })).toThrow("publicKeys");
  });
});

describe("FileStorage onUploaded", () => {
  function createWithRule(access?: "public" | "private"): Template {
    const { stack, storage } = create();
    storage.onUploaded("Uploaded", {
      target: new SnsTopic(new Topic(stack, "Topic")),
      ...(access == null ? {} : { access }),
    });
    return Template.fromStack(stack);
  }

  function expectedPattern(keys: Array<{ prefix: string }>): Record<string, unknown> {
    return {
      source: ["aws.s3"],
      "detail-type": ["Object Created"],
      detail: { bucket: { name: [Match.anyValue()] }, object: { key: keys } },
    };
  }

  it("matches both prefixes by default and attaches the target", () => {
    createWithRule().hasResourceProperties("AWS::Events::Rule", {
      EventPattern: expectedPattern([{ prefix: "public/" }, { prefix: "private/" }]),
      Targets: [Match.objectLike({ Arn: Match.anyValue() })],
    });
  });

  it("matches only the public prefix", () => {
    createWithRule("public").hasResourceProperties("AWS::Events::Rule", {
      EventPattern: expectedPattern([{ prefix: "public/" }]),
    });
  });

  it("matches only the private prefix", () => {
    createWithRule("private").hasResourceProperties("AWS::Events::Rule", {
      EventPattern: expectedPattern([{ prefix: "private/" }]),
    });
  });

  it("watches only the file storage bucket, not the optimizer intermediates", () => {
    const template = createWithRule();
    template.resourceCountIs("Custom::S3BucketNotifications", 1);
    template.resourceCountIs("AWS::Events::Rule", 1);
  });
});
