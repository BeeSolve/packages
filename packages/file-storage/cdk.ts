import { fileURLToPath } from "node:url";

import { Nodejs24Function, SqsWithDlq } from "@beesolve/cdk-constructs";
import type { EmailAlarms } from "@beesolve/cdk-email-alarms";
import { ImageOptimizer } from "@beesolve/image-optimizer/cdk";
import type { ImageOptimizerProps } from "@beesolve/image-optimizer/cdk";
import { CustomResource, Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import { ResponseHeadersPolicy, KeyGroup, PublicKey } from "aws-cdk-lib/aws-cloudfront";
import type { Distribution, IPublicKey } from "aws-cdk-lib/aws-cloudfront";
import { Rule } from "aws-cdk-lib/aws-events";
import type { EventPattern, IRuleTarget } from "aws-cdk-lib/aws-events";
import { SqsQueue } from "aws-cdk-lib/aws-events-targets";
import { CfnMalwareProtectionPlan } from "aws-cdk-lib/aws-guardduty";
import { Effect, PolicyStatement, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { BlockPublicAccess, Bucket, BucketEncryption, HttpMethods } from "aws-cdk-lib/aws-s3";
import type { LifecycleRule } from "aws-cdk-lib/aws-s3";
import { Secret } from "aws-cdk-lib/aws-secretsmanager";
import { Provider } from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";

import { defaultPrefixes, quarantinePrefix, rejectedPrefix } from "./src/identifier";
import type { Access, RejectedFileAction, ScanUnavailableAction } from "./src/types";

export { rejectedFileActions, scanUnavailableActions } from "./src/types";
export type { RejectedFileAction, ScanUnavailableAction } from "./src/types";

const guardDutyPrincipal = "malware-protection-plan.guardduty.amazonaws.com";

export interface FileStorageProps {
  /**
   * Distribution created by `createImageOptimizerDistribution`. Its default behavior answers 404,
   * only the `public` and `private` prefixes are served.
   */
  readonly distribution: Distribution;
  /** Origins that may upload from a browser, for example `https://app.example.com`. */
  readonly allowedOrigins: ReadonlyArray<string>;
  /** @default "public" */
  readonly publicPrefix?: string;
  /** @default "private" */
  readonly privatePrefix?: string;
  /**
   * Public keys of the key group that signs private URLs. When absent, a key pair is generated at
   * deploy time and the private key is stored in `privateKeySecret`. The first key is the one the
   * SDK signs with, `keyPairId`.
   *
   * @default a generated key pair
   */
  readonly publicKeys?: ReadonlyArray<IPublicKey>;
  /**
   * Settings of the image optimizer over the bucket.
   *
   * @default image optimizer defaults
   */
  readonly optimizer?: Omit<
    ImageOptimizerProps,
    "bucket" | "distribution" | "prefixes" | "assetsPathPrefix"
  >;
  /**
   * The bucket holds user data, so it is retained by default. `DESTROY` also empties the bucket
   * on stack deletion and deletes the generated private key secret.
   *
   * @default RemovalPolicy.RETAIN
   */
  readonly removalPolicy?: RemovalPolicy;
  /**
   * Scans uploads with GuardDuty Malware Protection for S3 before they are served. New uploads
   * land in `quarantine/{access}/{identifier}`, a promoter Lambda moves clean files to
   * `{access}/{identifier}`. Pass `createFileStorage({ malwareScan: true })` in the backend. Files
   * that are already in the final prefixes stay valid, turning it on needs no migration. GuardDuty
   * itself does not have to be enabled, but the scan is billed per object and per GB.
   *
   * @default no scan
   */
  readonly malwareScan?: MalwareScanProps;
}

export interface MalwareScanProps {
  /**
   * Receives the GuardDuty `Object Scan Result` event of every upload with `THREATS_FOUND`
   * (`detail.s3ObjectDetails.objectKey` is the quarantine key, `detail.scanResultDetails.threats`
   * lists the findings).
   */
  readonly onThreat?: IRuleTarget;
  /**
   * What happens to a file the scanner could not judge (`UNSUPPORTED` such as password protected
   * archives, `ACCESS_DENIED`, `FAILED`, `SKIPPED`). `accept` serves it unscanned.
   *
   * @default "reject"
   */
  readonly onScanUnavailable?: ScanUnavailableAction;
  /**
   * `keep` moves files with threats to `rejected/{access}/{identifier}` (outside the scanned
   * prefix) until `rejectedRetention` passes, `delete` removes them at once.
   *
   * @default "keep"
   */
  readonly rejectedFiles?: RejectedFileAction;
  /** @default Duration.days(30) */
  readonly rejectedRetention?: Duration;
  /**
   * Uploads that are still in `quarantine/` after this time expire. This bounds the storage of
   * unscanned data when the scan result never arrives or the promoter keeps failing.
   *
   * @default Duration.days(7)
   */
  readonly quarantineRetention?: Duration;
  /**
   * Scan results reach the promoter through `promoterQueue` (`SqsWithDlq`). A result the promoter
   * fails to handle five times moves to its dead-letter queue. With `alarms`, messages in that
   * dead-letter queue are reported by email.
   */
  readonly alarms?: EmailAlarms;
}

export interface OnUploadedProps {
  readonly target: IRuleTarget;
  /** @default both access levels */
  readonly access?: Access;
}

/**
 * One private bucket for public and private files, a CloudFront key group for signed URLs of
 * private files and an `ImageOptimizer` that serves both prefixes. Uploads and URL signing are
 * done by the SDK in the consumer's backend, there is no HTTP endpoint.
 */
export class FileStorage extends Construct {
  readonly bucket: Bucket;
  readonly optimizer: ImageOptimizer;
  readonly keyGroup: KeyGroup;
  /** Private key in PEM, only when the key pair is generated. */
  readonly privateKeySecret: Secret | undefined;
  /** Id of the first public key, the `cloudFront.keyPairId` of the SDK. */
  readonly keyPairId: string;
  /** Moves scanned uploads out of quarantine. Only with `malwareScan`. */
  readonly promoter: Nodejs24Function | undefined;
  /** Queue between the scan result rule and the promoter, with its dead-letter queue. Only with `malwareScan`. */
  readonly promoterQueue: SqsWithDlq | undefined;
  /** Only with `malwareScan`. */
  readonly malwareProtectionPlan: CfnMalwareProtectionPlan | undefined;

  private readonly prefixes = { ...defaultPrefixes };

  constructor(scope: Construct, id: string, props: FileStorageProps) {
    super(scope, id);

    if (props.allowedOrigins.length === 0) {
      throw new Error("FileStorage: allowedOrigins must not be empty");
    }
    if (props.publicKeys?.length === 0) {
      throw new Error("FileStorage: publicKeys must not be empty");
    }
    this.prefixes = {
      public: props.publicPrefix ?? defaultPrefixes.public,
      private: props.privatePrefix ?? defaultPrefixes.private,
    };
    const removalPolicy = props.removalPolicy ?? RemovalPolicy.RETAIN;

    this.bucket = new Bucket(this, "Bucket", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      eventBridgeEnabled: true,
      removalPolicy,
      autoDeleteObjects: removalPolicy === RemovalPolicy.DESTROY,
      cors: [
        {
          allowedMethods: [HttpMethods.PUT, HttpMethods.GET, HttpMethods.HEAD],
          allowedOrigins: [...props.allowedOrigins],
          allowedHeaders: ["*"],
          exposedHeaders: ["ETag"],
        },
      ],
      lifecycleRules: lifecycleRules(props.malwareScan),
    });

    const keys =
      props.publicKeys == null
        ? this.createGeneratedKey(removalPolicy)
        : { publicKeys: props.publicKeys, secret: undefined };
    this.privateKeySecret = keys.secret;
    this.keyGroup = new KeyGroup(this, "KeyGroup", { items: [...keys.publicKeys] });
    const [firstKey] = keys.publicKeys;
    if (firstKey == null) throw new Error("FileStorage: no public key");
    this.keyPairId = firstKey.publicKeyId;

    const responseHeadersPolicy = new ResponseHeadersPolicy(this, "ResponseHeadersPolicy", {
      comment: "File storage: no content type sniffing",
      securityHeadersBehavior: { contentTypeOptions: { override: true } },
    });

    this.optimizer = new ImageOptimizer(this, "Optimizer", {
      ...props.optimizer,
      bucket: this.bucket,
      distribution: props.distribution,
      prefixes: [
        {
          pathPrefix: this.prefixes.public,
          responseHeadersPolicy,
          ...pendingScan(props.malwareScan, "public"),
        },
        {
          pathPrefix: this.prefixes.private,
          trustedKeyGroups: [this.keyGroup],
          responseHeadersPolicy,
          ...pendingScan(props.malwareScan, "private"),
        },
      ],
    });

    const scan = props.malwareScan == null ? undefined : this.createMalwareScan(props.malwareScan);
    this.promoter = scan?.promoter;
    this.promoterQueue = scan?.promoterQueue;
    this.malwareProtectionPlan = scan?.plan;
  }

  /**
   * Adds an EventBridge rule for `Object Created` events of the bucket, a single PUT and a
   * completed multipart upload each produce one. Parse the event with `parseUploadedEvent`.
   * Delivery is at least once.
   */
  onUploaded(id: string, props: OnUploadedProps): Rule {
    const accessLevels: ReadonlyArray<Access> =
      props.access == null ? ["public", "private"] : [props.access];
    return new Rule(this, id, {
      eventPattern: {
        source: ["aws.s3"],
        detailType: ["Object Created"],
        detail: {
          bucket: { name: [this.bucket.bucketName] },
          object: {
            key: accessLevels.map((access) => ({ prefix: `${this.prefixes[access]}/` })),
          },
        },
      },
      targets: [props.target],
    });
  }

  private createMalwareScan(props: MalwareScanProps): MalwareScan {
    const rejectedFiles = props.rejectedFiles ?? "keep";
    if (props.rejectedRetention != null && props.rejectedRetention.toSeconds() < 86_400) {
      throw new Error("FileStorage: malwareScan.rejectedRetention must be at least one day");
    }
    if (props.quarantineRetention != null && props.quarantineRetention.toSeconds() < 86_400) {
      throw new Error("FileStorage: malwareScan.quarantineRetention must be at least one day");
    }

    const role = new Role(this, "MalwareProtectionRole", {
      assumedBy: new ServicePrincipal(guardDutyPrincipal),
      description: "GuardDuty Malware Protection for S3 of the file storage quarantine prefix",
    });
    const managedRules = Stack.of(this).formatArn({
      service: "events",
      resource: "rule",
      resourceName: "DO-NOT-DELETE-AmazonGuardDutyMalwareProtectionS3*",
    });
    role.addToPolicy(
      new PolicyStatement({
        sid: "ManageGuardDutyRule",
        actions: [
          "events:PutRule",
          "events:DeleteRule",
          "events:PutTargets",
          "events:RemoveTargets",
        ],
        resources: [managedRules],
        conditions: { StringLike: { "events:ManagedBy": guardDutyPrincipal } },
      }),
    );
    role.addToPolicy(
      new PolicyStatement({
        sid: "ReadGuardDutyRule",
        actions: ["events:DescribeRule", "events:ListTargetsByRule"],
        resources: [managedRules],
      }),
    );
    role.addToPolicy(
      new PolicyStatement({
        sid: "BucketNotifications",
        actions: ["s3:PutBucketNotification", "s3:GetBucketNotification", "s3:ListBucket"],
        resources: [this.bucket.bucketArn],
      }),
    );
    role.addToPolicy(
      new PolicyStatement({
        sid: "ValidationObject",
        actions: ["s3:PutObject"],
        resources: [this.bucket.arnForObjects("malware-protection-resource-validation-object")],
      }),
    );
    role.addToPolicy(
      new PolicyStatement({
        sid: "ScanQuarantine",
        actions: ["s3:GetObject", "s3:GetObjectVersion"],
        resources: [this.bucket.arnForObjects(`${quarantinePrefix}/*`)],
      }),
    );

    const plan = new CfnMalwareProtectionPlan(this, "MalwareProtectionPlan", {
      role: role.roleArn,
      protectedResource: {
        s3Bucket: {
          bucketName: this.bucket.bucketName,
          objectPrefixes: [`${quarantinePrefix}/`],
        },
      },
      actions: { tagging: { status: "DISABLED" } },
    });
    plan.node.addDependency(role);

    const builtDir = fileURLToPath(new URL(".", import.meta.url));

    const promoter = new Nodejs24Function(this, "Promoter", {
      entry: `${builtDir}promoter/`,
      handler: "promoter.handler",
      memorySize: 256,
      timeout: Duration.minutes(15),
      description: "Moves scanned uploads out of the file storage quarantine",
      environment: {
        BUCKET_NAME: this.bucket.bucketName,
        PUBLIC_PREFIX: this.prefixes.public,
        PRIVATE_PREFIX: this.prefixes.private,
        ON_SCAN_UNAVAILABLE: props.onScanUnavailable ?? "reject",
        REJECTED_FILES: rejectedFiles,
      },
    });
    const targetPrefixes = [
      this.prefixes.public,
      this.prefixes.private,
      ...(rejectedFiles === "keep" ? [rejectedPrefix] : []),
    ];
    promoter.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["s3:GetObject", "s3:DeleteObject"],
        resources: [this.bucket.arnForObjects(`${quarantinePrefix}/*`)],
      }),
    );
    promoter.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["s3:PutObject", "s3:AbortMultipartUpload"],
        resources: targetPrefixes.map((prefix) => this.bucket.arnForObjects(`${prefix}/*`)),
      }),
    );
    promoter.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["s3:ListBucket"],
        resources: [this.bucket.bucketArn],
      }),
    );

    const promoterQueue = SqsWithDlq.asLambdaInput({
      lambda: promoter,
      batching: { batchSize: 1 },
    });
    new Rule(this, "ScanResult", {
      description: "File storage: promote or reject scanned uploads",
      eventPattern: this.scanResultPattern(),
      targets: [new SqsQueue(promoterQueue.queue)],
    });
    if (props.onThreat != null) {
      new Rule(this, "Threat", {
        description: "File storage: uploads with threats",
        eventPattern: this.scanResultPattern(["THREATS_FOUND"]),
        targets: [props.onThreat],
      });
    }
    props.alarms?.reportSqsErrors(promoterQueue);
    return { promoter, promoterQueue, plan };
  }

  private scanResultPattern(resultStatuses?: ReadonlyArray<string>): EventPattern {
    return {
      source: ["aws.guardduty"],
      detailType: ["GuardDuty Malware Protection Object Scan Result"],
      detail: {
        s3ObjectDetails: {
          bucketName: [this.bucket.bucketName],
          objectKey: [{ prefix: `${quarantinePrefix}/` }],
        },
        ...(resultStatuses == null
          ? {}
          : { scanResultDetails: { scanResultStatus: [...resultStatuses] } }),
      },
    };
  }

  private createGeneratedKey(removalPolicy: RemovalPolicy): GeneratedKey {
    const secret = new Secret(this, "PrivateKey", {
      description: "CloudFront private key for signed URLs of private files",
      removalPolicy,
    });

    const handler = new Nodejs24Function(this, "KeyPairHandler", {
      entry: `${fileURLToPath(new URL(".", import.meta.url))}keyPair/`,
      handler: "keyPair.handler",
      timeout: Duration.seconds(60),
      description: "Generates the CloudFront key pair of file storage",
    });
    handler.addToRolePolicy(
      new PolicyStatement({
        actions: [
          "cloudfront:CreatePublicKey",
          "cloudfront:GetPublicKey",
          "cloudfront:DeletePublicKey",
        ],
        resources: ["*"],
      }),
    );
    secret.grantWrite(handler);

    const provider = new Provider(this, "KeyPairProvider", {
      onEventHandler: handler,
      logGroup: new LogGroup(this, "KeyPairProviderLogs", {
        retention: RetentionDays.TWO_WEEKS,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    });
    const resource = new CustomResource(this, "KeyPair", {
      serviceToken: provider.serviceToken,
      properties: { SecretArn: secret.secretArn, NamePrefix: this.node.addr.slice(0, 16) },
    });
    resource.node.addDependency(secret);

    return {
      publicKeys: [
        PublicKey.fromPublicKeyId(this, "GeneratedPublicKey", resource.getAttString("PublicKeyId")),
      ],
      secret,
    };
  }
}

interface MalwareScan {
  promoter: Nodejs24Function;
  promoterQueue: SqsWithDlq;
  plan: CfnMalwareProtectionPlan;
}

interface GeneratedKey {
  publicKeys: ReadonlyArray<IPublicKey>;
  secret: Secret;
}

function lifecycleRules(malwareScan: MalwareScanProps | undefined): Array<LifecycleRule> {
  const abortIncomplete: LifecycleRule = { abortIncompleteMultipartUploadAfter: Duration.days(7) };
  if (malwareScan == null) return [abortIncomplete];
  const expireQuarantine: LifecycleRule = {
    id: "ExpireQuarantine",
    prefix: `${quarantinePrefix}/`,
    expiration: malwareScan.quarantineRetention ?? Duration.days(7),
  };
  if (malwareScan.rejectedFiles === "delete") return [abortIncomplete, expireQuarantine];
  return [
    abortIncomplete,
    expireQuarantine,
    {
      id: "ExpireRejectedFiles",
      prefix: `${rejectedPrefix}/`,
      expiration: malwareScan.rejectedRetention ?? Duration.days(30),
    },
  ];
}

function pendingScan(
  malwareScan: MalwareScanProps | undefined,
  access: Access,
): { pendingScanKeyPrefix?: string } {
  if (malwareScan == null) return {};
  return { pendingScanKeyPrefix: `${quarantinePrefix}/${access}` };
}
