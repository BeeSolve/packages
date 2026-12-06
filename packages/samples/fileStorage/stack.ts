import { resolve } from "node:path";

import { AuthGateway } from "@beesolve/auth-service/cdk";
import { Nodejs26Function, StaticWebsite } from "@beesolve/cdk-constructs";
import { FileStorage } from "@beesolve/file-storage/cdk";
import type { App, StackProps } from "aws-cdk-lib";
import { CfnOutput, Duration, Fn, RemovalPolicy, Stack } from "aws-cdk-lib";
import {
  AllowedMethods,
  CachePolicy,
  FunctionEventType,
  OriginRequestPolicy,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import { Rule } from "aws-cdk-lib/aws-events";
import { LambdaFunction } from "aws-cdk-lib/aws-events-targets";
import { Source } from "aws-cdk-lib/aws-s3-deployment";

const byUserIndexName = "byUser";

/**
 * Demonstrates `@beesolve/file-storage` behind the auth gateway:
 * - one CloudFront distribution serves the site, `/api/*`, `/auth/*`, `/public/*` and `/private/*`
 * - the API Lambda calls the file storage SDK and keeps an ownership table
 * - a notification Lambda confirms uploads that arrive in the bucket
 * - with `SAMPLES_FILE_STORAGE_MALWARE_SCAN=true` uploads are scanned by GuardDuty Malware Protection
 *   for S3 before they are served, `threat.ts` marks infected uploads as rejected
 * - no email delivery: a consumer stores the sign-in codes in the `DevCodes` table and logs them
 */
export class FileStorageStack extends Stack {
  constructor(scope: App, id: string, props: StackProps) {
    super(scope, id, props);

    const frontendUri = process.env.SAMPLES_FILE_STORAGE_FRONTEND_URI;
    if (frontendUri == null) {
      throw new Error("SAMPLES_FILE_STORAGE_FRONTEND_URI must be set (see mise.toml)");
    }

    const auth = new AuthGateway(this, "Auth", {
      stage: "dev",
      frontendUri,
      allowSignUp: true,
      authorizerCache: "disabled",
    });

    const site = new StaticWebsite(this, "Site", {
      source: Source.asset(resolve(__dirname, "./site/dist")),
      mode: { type: "multiPageApplication", customErrorPage: false },
      domain: undefined,
      refererId: "samples-file-storage",
      contentSecurityPolicy: {
        connectSrc: ["'self'", `https://*.s3.${this.region}.amazonaws.com`],
        requireTrustedTypesFor: [],
      },
      deploymentLambdaMemoryLimit: 3008,
    });

    const files = new Table(this, "Files", {
      partitionKey: { name: "pk", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    files.addGlobalSecondaryIndex({
      indexName: byUserIndexName,
      partitionKey: { name: "userId", type: AttributeType.STRING },
      sortKey: { name: "createdAt", type: AttributeType.STRING },
    });

    const malwareScan = process.env.SAMPLES_FILE_STORAGE_MALWARE_SCAN === "true";
    const threat = malwareScan
      ? new Nodejs26Function(this, "Threat", {
          entry: `${__dirname}/threat.ts`,
          handler: "threat.handler",
          memorySize: 256,
          timeout: Duration.seconds(10),
          environment: { TABLE_NAME: files.tableName, BY_USER_INDEX_NAME: byUserIndexName },
        })
      : undefined;
    if (threat != null) files.grantWriteData(threat);

    const storage = new FileStorage(this, "Storage", {
      distribution: site.distribution,
      allowedOrigins: [frontendUri],
      removalPolicy: RemovalPolicy.DESTROY,
      malwareScan:
        threat == null
          ? undefined
          : { onThreat: new LambdaFunction(threat), rejectedRetention: Duration.days(1) },
    });

    const environment = { TABLE_NAME: files.tableName, BY_USER_INDEX_NAME: byUserIndexName };
    const privateKeySecret = storage.privateKeySecret;
    if (privateKeySecret == null) throw new Error("The sample uses the generated key pair");

    const api = new Nodejs26Function(this, "Api", {
      entry: `${__dirname}/api/handler.ts`,
      handler: "handler.handler",
      memorySize: 512,
      timeout: Duration.seconds(15),
      environment: {
        ...environment,
        BUCKET_NAME: storage.bucket.bucketName,
        BASE_URL: frontendUri,
        MALWARE_SCAN: String(malwareScan),
        KEY_PAIR_ID: storage.keyPairId,
        PRIVATE_KEY_SECRET_ARN: privateKeySecret.secretArn,
      },
    });
    files.grantReadWriteData(api);
    storage.bucket.grantReadWrite(api);
    privateKeySecret.grantRead(api);
    auth.addAuthorizedEndpoint({ lambda: api, path: "/api/{proxy+}" });

    const consumer = new Nodejs26Function(this, "Consumer", {
      entry: `${__dirname}/consumer.ts`,
      handler: "consumer.handler",
      memorySize: 256,
      timeout: Duration.seconds(10),
      environment: {
        ...environment,
        BUCKET_NAME: storage.bucket.bucketName,
        BASE_URL: frontendUri,
      },
    });
    files.grantWriteData(consumer);
    storage.bucket.grantRead(consumer);
    storage.onUploaded("Uploaded", { target: new LambdaFunction(consumer) });

    const devCodes = new Table(this, "DevCodes", {
      partitionKey: { name: "pk", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: "ttl",
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const authCodes = new Nodejs26Function(this, "AuthCodes", {
      entry: `${__dirname}/authCodes.ts`,
      handler: "authCodes.handler",
      memorySize: 256,
      timeout: Duration.seconds(10),
      environment: { DEV_CODES_TABLE_NAME: devCodes.tableName },
    });
    devCodes.grantWriteData(authCodes);
    new Rule(this, "AuthCodesRule", {
      eventBus: auth.eventBus,
      eventPattern: { source: ["beesolve.auth.api"], detailType: ["EmailCodeAuth"] },
      targets: [new LambdaFunction(authCodes)],
    });

    if (auth.api.url == null) throw Error(`Unexpected error - missing api url`);
    site.distribution.addBehavior("/api/*", new HttpOrigin(Fn.parseDomainName(auth.api.url)), {
      allowedMethods: AllowedMethods.ALLOW_ALL,
      cachePolicy: CachePolicy.CACHING_DISABLED,
      originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
      functionAssociations: [
        {
          function: auth.ensureCookieFunction,
          eventType: FunctionEventType.VIEWER_REQUEST,
        },
      ],
    });

    const authBehaviour = auth.createAuthBehavior(site.distribution);
    site.distribution.addBehavior("/auth/*", authBehaviour.origin, authBehaviour);

    new CfnOutput(this, "Url", { value: `https://${site.distribution.distributionDomainName}` });
    new CfnOutput(this, "BucketName", { value: storage.bucket.bucketName });
    new CfnOutput(this, "DevCodesTableName", { value: devCodes.tableName });
  }
}
