import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ImageOptimizer } from "@beesolve/image-optimizer/cdk";
import type { ImageOptimizerProps } from "@beesolve/image-optimizer/cdk";
import { CustomResource, Duration, RemovalPolicy } from "aws-cdk-lib";
import { ResponseHeadersPolicy, KeyGroup, PublicKey } from "aws-cdk-lib/aws-cloudfront";
import type { Distribution, IPublicKey } from "aws-cdk-lib/aws-cloudfront";
import { Rule } from "aws-cdk-lib/aws-events";
import type { IRuleTarget } from "aws-cdk-lib/aws-events";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Code, Function as LambdaFunction, Runtime } from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { BlockPublicAccess, Bucket, BucketEncryption, HttpMethods } from "aws-cdk-lib/aws-s3";
import { Secret } from "aws-cdk-lib/aws-secretsmanager";
import { Provider } from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";

import { defaultPrefixes } from "./src/identifier";
import type { Access } from "./src/types";

const here = fileURLToPath(new URL(".", import.meta.url));
const keyPairHandlerPath = [`${here}keyPair`, `${here}src/keyPair`].find((path) =>
  existsSync(path),
);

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
      lifecycleRules: [{ abortIncompleteMultipartUploadAfter: Duration.days(7) }],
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
        { pathPrefix: this.prefixes.public, responseHeadersPolicy },
        {
          pathPrefix: this.prefixes.private,
          trustedKeyGroups: [this.keyGroup],
          responseHeadersPolicy,
        },
      ],
    });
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

  private createGeneratedKey(removalPolicy: RemovalPolicy): GeneratedKey {
    const secret = new Secret(this, "PrivateKey", {
      description: "CloudFront private key for signed URLs of private files",
      removalPolicy,
    });

    if (keyPairHandlerPath == null) {
      throw new Error("FileStorage: key pair handler not found next to the construct");
    }
    const handler = new LambdaFunction(this, "KeyPairHandler", {
      runtime: Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: Code.fromAsset(keyPairHandlerPath),
      timeout: Duration.seconds(60),
      description: "Generates the CloudFront key pair of file storage",
      logGroup: ownedLogGroup(this, "KeyPairHandlerLogs"),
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
      logGroup: ownedLogGroup(this, "KeyPairProviderLogs"),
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

interface GeneratedKey {
  publicKeys: ReadonlyArray<IPublicKey>;
  secret: Secret;
}

function ownedLogGroup(scope: Construct, id: string): LogGroup {
  return new LogGroup(scope, id, {
    retention: RetentionDays.ONE_WEEK,
    removalPolicy: RemovalPolicy.DESTROY,
  });
}
