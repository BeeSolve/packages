import { describe, expect, it } from "bun:test";

import { EmailAlarms } from "@beesolve/cdk-email-alarms";
import { createImageOptimizerDistribution } from "@beesolve/image-optimizer/cdk";
import { App, Stack } from "aws-cdk-lib";
import { Duration, RemovalPolicy } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { PublicKey } from "aws-cdk-lib/aws-cloudfront";
import { SnsTopic } from "aws-cdk-lib/aws-events-targets";
import { Bucket } from "aws-cdk-lib/aws-s3";
import { Topic } from "aws-cdk-lib/aws-sns";

import { FileStorage } from "../dist/cdk.js";
import type { FileStorageProps } from "../dist/cdk.js";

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
      Handler: Match.stringLikeRegexp("\\.handler$"),
      Architectures: ["arm64"],
      Timeout: 60,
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

describe("FileStorage malwareScan", () => {
  function createScanned(props: Partial<FileStorageProps["malwareScan"]> = {}): Created {
    return create({ malwareScan: props });
  }

  it("creates nothing scan related without the prop", () => {
    const { storage, template } = create();
    const built = template();
    built.resourceCountIs("AWS::GuardDuty::MalwareProtectionPlan", 0);
    built.resourceCountIs("AWS::Events::Rule", 0);
    expect(storage.promoter).toBeUndefined();
    expect(storage.malwareProtectionPlan).toBeUndefined();
    expect(JSON.stringify(built.toJSON())).not.toContain("quarantine");
  });

  it("protects only the quarantine prefix with tagging disabled", () => {
    const template = createScanned().template();
    template.resourceCountIs("AWS::GuardDuty::MalwareProtectionPlan", 1);
    template.hasResourceProperties("AWS::GuardDuty::MalwareProtectionPlan", {
      ProtectedResource: { S3Bucket: { ObjectPrefixes: ["quarantine/"] } },
      Actions: { Tagging: { Status: "DISABLED" } },
      Role: Match.anyValue(),
    });
  });

  it("gives the plan a role GuardDuty assumes with the documented permissions", () => {
    const template = createScanned().template();
    template.hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Principal: { Service: "malware-protection-plan.guardduty.amazonaws.com" },
          }),
        ],
      },
    });
    const policies = JSON.stringify(
      Object.entries(template.findResources("AWS::IAM::Policy"))
        .filter(([logicalId]) => logicalId.includes("MalwareProtectionRole"))
        .map(([, policy]) => policy),
    );
    expect(policies).toContain("ScanQuarantine");
    for (const action of [
      "events:PutRule",
      "events:DeleteRule",
      "events:PutTargets",
      "events:RemoveTargets",
      "events:DescribeRule",
      "events:ListTargetsByRule",
      "s3:PutBucketNotification",
      "s3:GetBucketNotification",
      "s3:GetObjectVersion",
      "malware-protection-resource-validation-object",
      "DO-NOT-DELETE-AmazonGuardDutyMalwareProtectionS3*",
    ]) {
      expect(policies).toContain(action);
    }
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Condition: {
              StringLike: { "events:ManagedBy": "malware-protection-plan.guardduty.amazonaws.com" },
            },
          }),
        ]),
      },
    });
    expect(policies).not.toContain("Tagging");
    expect(policies).not.toContain("kms:");
  });

  it("waits for the role policy before creating the plan", () => {
    const template = createScanned().template();
    const [plan] = Object.values(template.findResources("AWS::GuardDuty::MalwareProtectionPlan"));
    expect(JSON.stringify(plan?.DependsOn)).toContain("MalwareProtectionRole");
  });

  it("routes scan results of the quarantine prefix to the promoter", () => {
    const { storage, template } = createScanned();
    const built = template();
    built.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: {
        source: ["aws.guardduty"],
        "detail-type": ["GuardDuty Malware Protection Object Scan Result"],
        detail: {
          s3ObjectDetails: {
            bucketName: [Match.anyValue()],
            objectKey: [{ prefix: "quarantine/" }],
          },
        },
      },
      Targets: [Match.objectLike({ Arn: Match.anyValue() })],
    });
    built.resourceCountIs("AWS::Events::Rule", 1);
    expect(storage.promoter).toBeDefined();
  });

  it("configures the promoter Lambda", () => {
    const template = createScanned().template();
    template.hasResourceProperties("AWS::Lambda::Function", {
      Handler: Match.stringLikeRegexp("\\.handler$"),
      Runtime: "nodejs24.x",
      Architectures: ["arm64"],
      MemorySize: 256,
      Timeout: 900,
      Environment: {
        Variables: {
          BUCKET_NAME: Match.anyValue(),
          PUBLIC_PREFIX: "public",
          PRIVATE_PREFIX: "private",
          ON_SCAN_UNAVAILABLE: "reject",
          REJECTED_FILES: "keep",
        },
      },
    });
  });

  it("gives the promoter read and delete on quarantine, write on the targets, no tagging", () => {
    const template = createScanned().template();
    const [promoterPolicy] = Object.values(
      template.findResources("AWS::IAM::Policy", {
        Properties: {
          PolicyDocument: {
            Statement: Match.arrayWith([
              Match.objectLike({ Action: ["s3:GetObject", "s3:DeleteObject"] }),
            ]),
          },
        },
      }),
    );
    const text = JSON.stringify(promoterPolicy?.Properties.PolicyDocument.Statement);
    expect(text).toContain("quarantine/*");
    expect(text).toContain("/public/*");
    expect(text).toContain("/private/*");
    expect(text).toContain("/rejected/*");
    expect(text).toContain("s3:ListBucket");
    expect(text).not.toContain("Tagging");
  });

  it("passes custom prefixes and settings to the promoter", () => {
    const { template } = create({
      publicPrefix: "pub",
      privatePrefix: "priv",
      malwareScan: { onScanUnavailable: "accept", rejectedFiles: "delete" },
    });
    template().hasResourceProperties("AWS::Lambda::Function", {
      Environment: {
        Variables: Match.objectLike({
          PUBLIC_PREFIX: "pub",
          PRIVATE_PREFIX: "priv",
          ON_SCAN_UNAVAILABLE: "accept",
          REJECTED_FILES: "delete",
        }),
      },
    });
  });

  it("expires rejected files after 30 days by default", () => {
    createScanned()
      .template()
      .hasResourceProperties("AWS::S3::Bucket", {
        LifecycleConfiguration: {
          Rules: [
            Match.objectLike({ AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 } }),
            Match.objectLike({ Id: "ExpireQuarantine" }),
            Match.objectLike({
              Id: "ExpireRejectedFiles",
              Prefix: "rejected/",
              ExpirationInDays: 30,
              Status: "Enabled",
            }),
          ],
        },
      });
  });

  it("uses the given retention and adds no rule when rejected files are deleted", () => {
    createScanned({ rejectedRetention: Duration.days(7) })
      .template()
      .hasResourceProperties("AWS::S3::Bucket", {
        LifecycleConfiguration: {
          Rules: Match.arrayWith([Match.objectLike({ ExpirationInDays: 7 })]),
        },
      });
    const deleting = createScanned({ rejectedFiles: "delete" }).template();
    deleting.hasResourceProperties("AWS::S3::Bucket", {
      LifecycleConfiguration: {
        Rules: [
          Match.objectLike({ AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 } }),
          Match.objectLike({ Id: "ExpireQuarantine" }),
        ],
      },
    });
    expect(JSON.stringify(deleting.toJSON())).not.toContain("rejected/");
  });

  it("throws for a retention below one day", () => {
    expect(() => createScanned({ rejectedRetention: Duration.hours(1) })).toThrow(
      "rejectedRetention",
    );
    expect(() => createScanned({ quarantineRetention: Duration.hours(1) })).toThrow(
      "quarantineRetention",
    );
  });

  it("expires the quarantine prefix after 7 days by default", () => {
    createScanned()
      .template()
      .hasResourceProperties("AWS::S3::Bucket", {
        LifecycleConfiguration: {
          Rules: Match.arrayWith([
            Match.objectLike({
              Id: "ExpireQuarantine",
              Prefix: "quarantine/",
              ExpirationInDays: 7,
              Status: "Enabled",
            }),
          ]),
        },
      });
  });

  it("uses the given quarantine retention", () => {
    createScanned({ quarantineRetention: Duration.days(2) })
      .template()
      .hasResourceProperties("AWS::S3::Bucket", {
        LifecycleConfiguration: {
          Rules: Match.arrayWith([
            Match.objectLike({ Id: "ExpireQuarantine", ExpirationInDays: 2 }),
          ]),
        },
      });
  });

  it("delivers scan results to the promoter through a queue with a dead-letter queue", () => {
    const { storage, template } = createScanned();
    const built = template();
    expect(storage.promoterQueue).toBeDefined();
    built.resourceCountIs("AWS::SQS::Queue", 2);
    built.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 5400,
      RedrivePolicy: { maxReceiveCount: 5, deadLetterTargetArn: Match.anyValue() },
    });
    built.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 1,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
    });
    built.resourceCountIs("AWS::Lambda::EventInvokeConfig", 0);
    built.resourceCountIs("AWS::CloudWatch::Alarm", 0);
  });

  it("reports messages in the promoter dead-letter queue with alarms", () => {
    const stack = new Stack(new App(), "Alarms", { env });
    const distribution = createImageOptimizerDistribution({
      scope: stack,
      id: "Distribution",
      bucket: new Bucket(stack, "Unused"),
    });
    new FileStorage(stack, "Files", {
      distribution,
      allowedOrigins: ["https://app.example.com"],
      malwareScan: {
        alarms: new EmailAlarms(stack, "Alarms", { emailAddress: "ops@example.com" }),
      },
    });
    const built = Template.fromStack(stack);
    built.resourceCountIs("AWS::CloudWatch::Alarm", 1);
    built.hasResourceProperties("AWS::CloudWatch::Alarm", {
      MetricName: "ApproximateNumberOfMessagesVisible",
    });
  });

  it("adds a rule for threats only when onThreat is given", () => {
    const { stack } = create({ malwareScan: {} });
    expect(Object.keys(Template.fromStack(stack).findResources("AWS::Events::Rule"))).toHaveLength(
      1,
    );
    const created = create();
    const withTarget = new Stack(new App(), "Threat", { env });
    const distribution = createImageOptimizerDistribution({
      scope: withTarget,
      id: "Distribution",
      bucket: new Bucket(withTarget, "Unused"),
    });
    new FileStorage(withTarget, "Files", {
      distribution,
      allowedOrigins: ["https://app.example.com"],
      malwareScan: { onThreat: new SnsTopic(new Topic(withTarget, "Topic")) },
    });
    const template = Template.fromStack(withTarget);
    template.resourceCountIs("AWS::Events::Rule", 2);
    template.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: {
        source: ["aws.guardduty"],
        detail: Match.objectLike({
          scanResultDetails: { scanResultStatus: ["THREATS_FOUND"] },
        }),
      },
      Targets: [Match.objectLike({ Arn: Match.anyValue() })],
    });
    expect(created.storage.promoter).toBeUndefined();
  });

  it("keeps the onUploaded rule on the final prefixes only", () => {
    const { stack, storage } = createScanned();
    storage.onUploaded("Uploaded", { target: new SnsTopic(new Topic(stack, "Topic")) });
    Template.fromStack(stack).hasResourceProperties("AWS::Events::Rule", {
      EventPattern: Match.objectLike({
        detail: Match.objectLike({
          object: { key: [{ prefix: "public/" }, { prefix: "private/" }] },
        }),
      }),
    });
  });

  it("tells the optimizer where pending uploads wait, only with the scan on", () => {
    createScanned()
      .template()
      .hasResourceProperties("AWS::Lambda::Function", {
        Environment: {
          Variables: Match.objectLike({
            ASSETS_PREFIXES: "public,private",
            PENDING_SCAN_PREFIXES: '{"public":"quarantine/public","private":"quarantine/private"}',
          }),
        },
      });
    expect(JSON.stringify(create().template().toJSON())).not.toContain("PENDING_SCAN_PREFIXES");
  });

  it("keeps the quarantine prefix out of the CloudFront behaviors", () => {
    const behaviors = cacheBehaviors(createScanned().template());
    for (const behavior of behaviors) {
      expect(String(behavior.PathPattern)).not.toContain("quarantine");
      expect(String(behavior.PathPattern)).not.toContain("rejected");
    }
  });
});
