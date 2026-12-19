import { fileURLToPath } from "node:url";

import { BunFunction } from "@beesolve/lambda-bun-runtime";
import type { LambdaKeepActive } from "@beesolve/lambda-keep-active";
import { Annotations, ArnFormat, CfnOutput, Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import type {
  DistributionProps,
  IKeyGroup,
  IResponseHeadersPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import {
  AllowedMethods,
  CacheCookieBehavior,
  CacheHeaderBehavior,
  CachePolicy,
  CacheQueryStringBehavior,
  Distribution,
  Function as CloudFrontFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { FunctionUrlOrigin, S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import type { IGrantable } from "aws-cdk-lib/aws-iam";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { FunctionUrlAuthType, InvokeMode } from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { BlockPublicAccess, Bucket, BucketEncryption } from "aws-cdk-lib/aws-s3";
import type { IBucket } from "aws-cdk-lib/aws-s3";
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";

import { defaultMinSourceToBucketRatio, defaultSizeBuckets } from "./src/buckets";
import { environmentNames, localEnvironmentNames } from "./src/environment";
import { scopePattern } from "./src/localProtocol";

const here = `${fileURLToPath(new URL(".", import.meta.url))}`;
const imageExtensions = ["jpg", "jpeg", "png", "webp", "gif"];

const notFoundFunctionCode = `function handler() {
  return {
    statusCode: 404,
    statusDescription: "Not Found",
    headers: {
      "content-type": { value: "text/plain; charset=utf-8" },
      "cache-control": { value: "no-store" },
    },
    body: "Not Found",
  };
}
`;

export interface ImageOptimizerPrefix {
  /**
   * Path prefix under which images are served, `/{pathPrefix}/photos/cat.jpg?w=400`. Must not
   * be empty, contain wildcards, repeat or overlap with another prefix.
   */
  readonly pathPrefix: string;
  /**
   * Viewers must present a CloudFront signed URL or signed cookies for one of these key groups.
   * Applies to the image behaviors and the bucket behavior of this prefix.
   *
   * @default no restriction
   */
  readonly trustedKeyGroups?: ReadonlyArray<IKeyGroup>;
  /**
   * Response headers policy of the image behaviors and the bucket behavior of this prefix.
   *
   * @default none
   */
  readonly responseHeadersPolicy?: IResponseHeadersPolicy;
  /**
   * Key prefix in the bucket where an upload of this path prefix waits for a malware scan, for
   * example `quarantine/public` for `pathPrefix: "public"`. When an image is missing and
   * `{pendingScanKeyPrefix}/{rest of the key}` exists, the function answers 202 with
   * `X-Image-Optimizer: pending-scan` and `Retry-After` instead of 404. The prefix must not be
   * served by the distribution. The existing `bucket.grantRead` includes `s3:List*`, so no further
   * permission is needed.
   *
   * @default no pending scan answer
   */
  readonly pendingScanKeyPrefix?: string;
}

/**
 * Serves images from a folder on a developer machine through the deployed optimizer. Development
 * only: it adds a dev variant of the image optimizer Lambda that runs in AWS and asks the local
 * client (`@beesolve/image-optimizer-local`) for files over AWS IoT Core. Never set it on a
 * production stack.
 */
export interface ImageOptimizerLocalImages {
  /**
   * First segment of the IoT topics. Lowercase letters, digits and hyphens, at most 32.
   *
   * @default "image-local"
   */
  readonly scope?: string;
  /**
   * How long the local client has to stage a file, counted from the request. Whole seconds, at
   * least one, below `timeout`. Raise it together with `timeout` for large originals.
   *
   * @default Duration.seconds(10)
   */
  readonly requestTimeout?: Duration;
}

export interface ImageOptimizerProps {
  /**
   * Bucket with the original images. The image function gets read access, CloudFront reads
   * it through origin access control. Use a bucket created in the same stack.
   */
  readonly bucket: IBucket;
  /**
   * Shorthand for a single unrestricted prefix, `/{assetsPathPrefix}/photos/cat.jpg?w=400`.
   * Requests under the prefix that are not JPEG, PNG or WebP are served from the bucket as they are.
   * Cannot be combined with `prefixes`.
   *
   * @default "assets" when `prefixes` is not given
   */
  readonly assetsPathPrefix?: string;
  /**
   * Path prefixes served by this optimizer, each with its own viewer restriction and response
   * headers policy. Requests under a prefix that are not JPEG, PNG or WebP are served from the
   * bucket as they are. Cannot be combined with `assetsPathPrefix`.
   *
   * @default [{ pathPrefix: "assets" }]
   */
  readonly prefixes?: ReadonlyArray<ImageOptimizerPrefix>;
  /**
   * How long CloudFront and browsers cache a processed image (`Cache-Control` max-age and the
   * CloudFront TTLs).
   *
   * @default Duration.days(365)
   */
  readonly cacheTtl?: Duration;
  /**
   * How long CloudFront caches responses that carry no `Cache-Control`, which are the errors
   * the Lambda platform produces itself (timeout answered as HTTP 200 `Sandbox.Timedout`, runtime
   * errors, out-of-memory kills). It repeats of one failing URL per edge location, not distinct
   * URLs. Whole seconds, `Duration.seconds(0)` disables it, must not exceed `cacheTtl`. Becomes
   * the `DefaultTTL` of the image cache policy. 4xx and 5xx statuses are governed by CloudFront
   * error caching instead.
   *
   * @default Duration.minutes(5)
   */
  readonly failureCacheTtl?: Duration;
  /**
   * Longest edge, in pixels, of the intermediate copies that bound the cost of requests for many
   * different sizes. Ascending and unique.
   *
   * @default [500, 1000, 1500, 2000, 2500, 3000]
   */
  readonly sizeBuckets?: ReadonlyArray<number>;
  /**
   * Days until intermediate copies expire. They are created again when needed.
   *
   * @default 180
   */
  readonly intermediateRetentionDays?: number;
  /**
   * Originals larger than this are not processed (HTTP 422).
   *
   * @default 52428800
   */
  readonly maxSourceBytes?: number;
  /**
   * Originals with more pixels than this are not processed (HTTP 422).
   *
   * @default 50000000
   */
  readonly maxPixels?: number;
  /**
   * Requests for an image with more output pixels than this (width times height after `dpr`,
   * `fit`, `crop` and `pad`) are not processed (HTTP 400, the body names the limit and
   * `maxOutputPixels`). Placeholders (always 64 pixels on the longest edge) and `original=1` are
   * not affected. WebP encoding of very large outputs is slow on Lambda (libwebp runs its encoder
   * pass again when the prediction modes do not fit its 512 KB partition), so raise the limit
   * together with `timeout`. `maxPixels` also limits the output (`Bun.Image` refuses more pixels,
   * HTTP 422), raise it too when this is higher. With the default, 5000x5000, a request for
   * `w=8192` of a 3:2 photo (8192x5461, 44.7 million pixels) is rejected.
   *
   * @default 25000000
   */
  readonly maxOutputPixels?: number;
  /**
   * Animated images with more frames are not processed (HTTP 422).
   *
   * @default 300
   */
  readonly maxAnimationFrames?: number;
  /**
   * Animated images with more frames times pixels per frame than this are not processed (HTTP 422).
   * Decoding costs about 14 ms and 0.8 MB of memory per million frame pixels (a 30 frame 2000x2000 animation takes about 1.7 s and 156 MB),
   * so the default stays well inside the default memory and timeout.
   *
   * @default 300000000
   */
  readonly maxAnimationPixels?: number;
  /**
   * An intermediate is only created when the original is at least this many times larger.
   *
   * @default 1.5
   */
  readonly minSourceToBucketRatio?: number;
  /**
   * Caps how many image function instances run at once. Limits the cost of a flood of requests
   * for distinct sizes, at the price of throttled (HTTP 429/502) responses for cache misses while
   * the cap is reached. The value is taken from the account's unreserved concurrency.
   *
   * @default undefined (no reserved concurrency, the account limit applies)
   */
  readonly reservedConcurrentExecutions?: number;
  /** @default 2048 */
  readonly memorySize?: number;
  /** @default Duration.seconds(30) */
  readonly timeout?: Duration;
  /**
   * Distribution to add the image behaviors to. `createImageOptimizerDistribution` creates one
   * that answers 404 outside the assets prefix. The behaviors are appended, so behaviors added
   * to the distribution earlier take precedence for overlapping path patterns.
   */
  readonly distribution: Distribution;
  /**
   * Keeps the image function from becoming inactive after weeks without requests.
   */
  readonly keepActive?: LambdaKeepActive;
  /**
   * Adds the `/_local/*` behavior and the dev variant of the image optimizer Lambda that serves
   * images from a developer machine. Development only, `cdk synth` prints a warning.
   *
   * @default no local images
   */
  readonly localImages?: ImageOptimizerLocalImages;
}

/**
 * Serves resized and re-encoded images from an S3 bucket through CloudFront. The URL protocol
 * is a subset of the imgix Rendering API. Requests for JPEG, PNG and WebP under the assets prefix
 * are canonicalized by a CloudFront Function and processed by a Bun Lambda, everything else
 * under the prefix is served from the bucket.
 */
export class ImageOptimizer extends Construct {
  readonly handler: BunFunction;
  readonly intermediateBucket: Bucket;
  readonly edgeFunction: CloudFrontFunction;
  /** Staging bucket of the local images, set only with `localImages`. */
  readonly stagingBucket?: Bucket;

  private readonly localScope?: string;

  constructor(scope: Construct, id: string, props: ImageOptimizerProps) {
    super(scope, id);

    const settings = resolveSettings(props);

    this.intermediateBucket = new Bucket(this, "Intermediates", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [
        {
          expiration: Duration.days(settings.intermediateRetentionDays),
          abortIncompleteMultipartUploadAfter: Duration.days(1),
        },
      ],
    });

    const local = settings.localImages;
    const staging = local == null ? undefined : this.createLocalStaging();
    this.stagingBucket = staging?.bucket;
    this.localScope = local?.scope;

    this.handler = new BunFunction(this, "Handler", {
      description:
        local == null ? "Image optimizer" : "Image optimizer (dev variant, local images)",
      entrypoint: `${here}${local == null ? "handler/handler.js" : "localHandler/localHandler.js"}`,
      memorySize: settings.memorySize,
      timeout: settings.timeout,
      reservedConcurrentExecutions: settings.reservedConcurrentExecutions,
      environment: {
        [environmentNames.sourceBucket]: props.bucket.bucketName,
        [environmentNames.intermediateBucket]: this.intermediateBucket.bucketName,
        [environmentNames.assetsPrefixes]: settings.prefixes
          .map((prefix) => prefix.pathPrefix)
          .join(","),
        ...pendingScanEnvironment(settings.prefixes),
        [environmentNames.cacheTtlSeconds]: String(settings.cacheTtl.toSeconds()),
        [environmentNames.sizeBuckets]: settings.sizeBuckets.join(","),
        [environmentNames.maxSourceBytes]: String(settings.maxSourceBytes),
        [environmentNames.maxPixels]: String(settings.maxPixels),
        [environmentNames.maxOutputPixels]: String(settings.maxOutputPixels),
        [environmentNames.minSourceToBucketRatio]: String(settings.minSourceToBucketRatio),
        [environmentNames.maxAnimationFrames]: String(settings.maxAnimationFrames),
        [environmentNames.maxAnimationPixels]: String(settings.maxAnimationPixels),
        ...(local == null || staging == null
          ? {}
          : {
              [localEnvironmentNames.stagingBucket]: staging.bucket.bucketName,
              [localEnvironmentNames.scope]: local.scope,
              [localEnvironmentNames.iotEndpoint]: staging.endpoint,
              [localEnvironmentNames.requestTimeoutSeconds]: String(
                local.requestTimeout.toSeconds(),
              ),
            }),
      },
    });
    props.bucket.grantRead(this.handler);
    this.intermediateBucket.grantReadWrite(this.handler);
    if (local != null && staging != null) {
      this.handler.addToRolePolicy(
        new PolicyStatement({
          actions: ["iot:Publish"],
          resources: [iotArn({ scope: this, resource: `topic/${local.scope}/*` })],
        }),
      );
      this.handler.addToRolePolicy(
        new PolicyStatement({
          actions: ["s3:GetObject"],
          resources: ["blobs/*", "res/*", "ack/*"].map((pattern) =>
            staging.bucket.arnForObjects(pattern),
          ),
        }),
      );
      this.handler.addToRolePolicy(
        new PolicyStatement({ actions: ["s3:ListBucket"], resources: [staging.bucket.bucketArn] }),
      );
    }
    props.keepActive?.keepActive(this.handler);

    const functionUrl = this.handler.addFunctionUrl({
      authType: FunctionUrlAuthType.AWS_IAM,
      invokeMode: InvokeMode.RESPONSE_STREAM,
    });
    const imageOrigin = FunctionUrlOrigin.withOriginAccessControl(functionUrl, {
      readTimeout: Duration.seconds(Math.min(120, settings.timeout.toSeconds() + 5)),
    });
    const bucketOrigin = S3BucketOrigin.withOriginAccessControl(props.bucket);

    this.edgeFunction = new CloudFrontFunction(this, "EdgeFunction", {
      comment: "Canonicalizes image query strings and normalizes Accept",
      runtime: FunctionRuntime.JS_2_0,
      code: FunctionCode.fromFile({ filePath: `${here}edge/function.js` }),
    });

    const imageCachePolicy = new CachePolicy(this, "CachePolicy", {
      comment: "Image optimizer: canonical query string and Accept",
      defaultTtl: settings.failureCacheTtl,
      minTtl: Duration.seconds(0),
      maxTtl: settings.cacheTtl,
      // A cache policy allows 10 query strings, there are 11 parameters. The viewer request function
      // already drops everything else, so the cache key only ever sees the canonical query.
      queryStringBehavior: CacheQueryStringBehavior.all(),
      headerBehavior: CacheHeaderBehavior.allowList("Accept"),
      cookieBehavior: CacheCookieBehavior.none(),
      enableAcceptEncodingGzip: false,
      enableAcceptEncodingBrotli: false,
    });

    if (local != null && staging != null) {
      props.distribution.addBehavior("/_local/*", imageOrigin, {
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: imageCachePolicy,
        compress: false,
        functionAssociations: [
          { function: this.edgeFunction, eventType: FunctionEventType.VIEWER_REQUEST },
        ],
      });
      new CfnOutput(this, "LocalImages", {
        description: "Settings of the image optimizer local client",
        value: Stack.of(this).toJsonString({
          scope: local.scope,
          region: Stack.of(this).region,
          iotEndpoint: staging.endpoint,
          bucket: staging.bucket.bucketName,
          baseUrl: `https://${props.distribution.distributionDomainName}/_local`,
        }),
      });
      Annotations.of(this).addWarningV2(
        "@beesolve/image-optimizer:local-images",
        "localImages adds a dev variant of the image optimizer Lambda that serves files from a developer machine. It is for development stacks only, remove it from production.",
      );
    }

    for (const prefix of settings.prefixes) {
      const restriction = {
        trustedKeyGroups:
          prefix.trustedKeyGroups == null ? undefined : [...prefix.trustedKeyGroups],
        responseHeadersPolicy: prefix.responseHeadersPolicy,
      };
      for (const pattern of imagePathPatterns(prefix.pathPrefix)) {
        props.distribution.addBehavior(pattern, imageOrigin, {
          viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
          cachePolicy: imageCachePolicy,
          compress: false,
          functionAssociations: [
            { function: this.edgeFunction, eventType: FunctionEventType.VIEWER_REQUEST },
          ],
          ...restriction,
        });
      }
      props.distribution.addBehavior(`/${prefix.pathPrefix}/*`, bucketOrigin, {
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        ...restriction,
      });
    }
  }

  /**
   * Gives a role or user what the local client needs: connect and subscribe to the IoT topics,
   * write acks, replies, blobs and the instance marker to the staging bucket, read the stack
   * outputs. Throws without `localImages`.
   */
  grantClient(grantee: IGrantable): void {
    if (this.stagingBucket == null || this.localScope == null) {
      throw new Error("ImageOptimizer: grantClient needs localImages");
    }
    const bucket = this.stagingBucket;
    const stack = Stack.of(this);
    const arn = (resource: string) => iotArn({ scope: this, resource });
    const statements = [
      new PolicyStatement({
        actions: ["iot:Connect"],
        resources: [arn("client/image-local-*")],
      }),
      new PolicyStatement({
        actions: ["iot:Subscribe"],
        resources: [arn(`topicfilter/${this.localScope}/*/req`)],
      }),
      new PolicyStatement({
        actions: ["iot:Receive"],
        resources: [arn(`topic/${this.localScope}/*/req`)],
      }),
      new PolicyStatement({
        actions: ["s3:PutObject"],
        resources: ["blobs/*", "res/*", "ack/*", "instance/*"].map((pattern) =>
          bucket.arnForObjects(pattern),
        ),
      }),
      new PolicyStatement({
        actions: ["s3:GetObject", "s3:DeleteObject"],
        resources: [bucket.arnForObjects("instance/*")],
      }),
      new PolicyStatement({
        actions: ["s3:GetObject"],
        resources: [bucket.arnForObjects("blobs/*")],
      }),
      new PolicyStatement({ actions: ["s3:ListBucket"], resources: [bucket.bucketArn] }),
      new PolicyStatement({
        actions: ["cloudformation:DescribeStacks"],
        resources: [
          stack.formatArn({
            service: "cloudformation",
            resource: "stack",
            resourceName: `${stack.stackName}/*`,
          }),
        ],
      }),
    ];
    for (const statement of statements) grantee.grantPrincipal.addToPrincipalPolicy(statement);
  }

  private createLocalStaging(): { bucket: Bucket; endpoint: string } {
    const bucket = new Bucket(this, "LocalStaging", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [
        {
          expiration: Duration.days(1),
          abortIncompleteMultipartUploadAfter: Duration.days(1),
        },
      ],
    });
    const endpointCall = {
      service: "Iot",
      action: "describeEndpoint",
      physicalResourceId: PhysicalResourceId.of("beesolve-image-optimizer-local-endpoint"),
      parameters: { endpointType: "iot:Data-ATS" },
    };
    const endpoint = new AwsCustomResource(this, "LocalEndpoint", {
      onCreate: endpointCall,
      onUpdate: endpointCall,
      installLatestAwsSdk: false,
      policy: AwsCustomResourcePolicy.fromSdkCalls({
        resources: AwsCustomResourcePolicy.ANY_RESOURCE,
      }),
      logGroup: new LogGroup(this, "LocalEndpointLogs", {
        retention: RetentionDays.ONE_DAY,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    });
    return { bucket, endpoint: endpoint.getResponseField("endpointAddress") };
  }
}

export interface ImageOptimizerDistributionProps {
  readonly scope: Construct;
  readonly id: string;
  /** Bucket used as the origin of the default behavior, which never reaches it. */
  readonly bucket: IBucket;
  /** Further distribution settings, for example `domainNames`, `certificate` or `priceClass`. */
  readonly distributionProps?: Omit<DistributionProps, "defaultBehavior">;
}

/**
 * Creates a distribution for `ImageOptimizer` whose default behavior answers 404 from a
 * CloudFront Function, so only the paths `ImageOptimizer` adds are served.
 */
export function createImageOptimizerDistribution(
  props: ImageOptimizerDistributionProps,
): Distribution {
  return new Distribution(props.scope, props.id, {
    comment: "Image optimizer",
    ...props.distributionProps,
    defaultBehavior: {
      origin: S3BucketOrigin.withOriginAccessControl(props.bucket),
      viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
      cachePolicy: CachePolicy.CACHING_DISABLED,
      functionAssociations: [
        {
          function: new CloudFrontFunction(props.scope, `${props.id}NotFoundFunction`, {
            comment: "Answers 404 outside the image optimizer assets prefix",
            runtime: FunctionRuntime.JS_2_0,
            code: FunctionCode.fromInline(notFoundFunctionCode),
          }),
          eventType: FunctionEventType.VIEWER_REQUEST,
        },
      ],
    },
  });
}

interface IotArnProps {
  scope: Construct;
  /** For example `topic/image-local/*`. */
  resource: string;
}

function iotArn(props: IotArnProps): string {
  return Stack.of(props.scope).formatArn({
    service: "iot",
    resource: props.resource,
    arnFormat: ArnFormat.NO_RESOURCE_NAME,
  });
}

function pendingScanEnvironment(
  prefixes: ReadonlyArray<ImageOptimizerPrefix>,
): Record<string, string> {
  const pending = Object.fromEntries(
    prefixes.flatMap((prefix) =>
      prefix.pendingScanKeyPrefix == null ? [] : [[prefix.pathPrefix, prefix.pendingScanKeyPrefix]],
    ),
  );
  if (Object.keys(pending).length === 0) return {};
  return { [environmentNames.pendingScanPrefixes]: JSON.stringify(pending) };
}

interface Settings {
  prefixes: ReadonlyArray<ImageOptimizerPrefix>;
  cacheTtl: Duration;
  failureCacheTtl: Duration;
  sizeBuckets: ReadonlyArray<number>;
  intermediateRetentionDays: number;
  maxSourceBytes: number;
  maxPixels: number;
  maxOutputPixels: number;
  minSourceToBucketRatio: number;
  maxAnimationFrames: number;
  maxAnimationPixels: number;
  memorySize: number;
  timeout: Duration;
  reservedConcurrentExecutions?: number;
  localImages?: { scope: string; requestTimeout: Duration };
}

function resolveSettings(props: ImageOptimizerProps): Settings {
  const settings: Settings = {
    prefixes: resolvePrefixes(props),
    cacheTtl: props.cacheTtl ?? Duration.days(365),
    failureCacheTtl: props.failureCacheTtl ?? Duration.minutes(5),
    sizeBuckets: props.sizeBuckets ?? defaultSizeBuckets,
    intermediateRetentionDays: props.intermediateRetentionDays ?? 180,
    maxSourceBytes: props.maxSourceBytes ?? 50 * 1024 * 1024,
    maxPixels: props.maxPixels ?? 50_000_000,
    maxOutputPixels: props.maxOutputPixels ?? 25_000_000,
    minSourceToBucketRatio: props.minSourceToBucketRatio ?? defaultMinSourceToBucketRatio,
    maxAnimationFrames: props.maxAnimationFrames ?? 300,
    maxAnimationPixels: props.maxAnimationPixels ?? 300_000_000,
    memorySize: props.memorySize ?? 2048,
    timeout: props.timeout ?? Duration.seconds(30),
    reservedConcurrentExecutions: props.reservedConcurrentExecutions,
    ...(props.localImages == null
      ? {}
      : {
          localImages: {
            scope: props.localImages.scope ?? "image-local",
            requestTimeout: props.localImages.requestTimeout ?? Duration.seconds(10),
          },
        }),
  };

  assertPrefixes(settings.prefixes);
  if (settings.cacheTtl.toSeconds() < 1) {
    throw new Error("ImageOptimizer: cacheTtl must be at least one second");
  }
  assertFailureCacheTtl({
    failureCacheTtl: settings.failureCacheTtl,
    cacheTtl: settings.cacheTtl,
  });
  if (settings.timeout.toSeconds() < 1) {
    throw new Error("ImageOptimizer: timeout must be at least one second");
  }
  assertPositiveInteger({
    name: "intermediateRetentionDays",
    value: settings.intermediateRetentionDays,
  });
  assertPositiveInteger({ name: "maxSourceBytes", value: settings.maxSourceBytes });
  assertPositiveInteger({ name: "maxPixels", value: settings.maxPixels });
  assertPositiveInteger({ name: "maxOutputPixels", value: settings.maxOutputPixels });
  assertPositiveInteger({ name: "memorySize", value: settings.memorySize });
  assertPositiveInteger({ name: "maxAnimationFrames", value: settings.maxAnimationFrames });
  assertPositiveInteger({ name: "maxAnimationPixels", value: settings.maxAnimationPixels });
  if (settings.reservedConcurrentExecutions != null) {
    assertPositiveInteger({
      name: "reservedConcurrentExecutions",
      value: settings.reservedConcurrentExecutions,
    });
  }
  if (!(settings.minSourceToBucketRatio >= 1)) {
    throw new Error("ImageOptimizer: minSourceToBucketRatio must be at least 1");
  }
  assertSizeBuckets(settings.sizeBuckets);
  if (settings.localImages != null)
    assertLocalImages({ ...settings.localImages, timeout: settings.timeout });
  return settings;
}

interface AssertLocalImagesProps {
  scope: string;
  requestTimeout: Duration;
  timeout: Duration;
}

function assertLocalImages(props: AssertLocalImagesProps): void {
  if (!scopePattern.test(props.scope)) {
    throw new Error("ImageOptimizer: localImages.scope must match [a-z0-9-]{1,32}");
  }
  const seconds = props.requestTimeout.toSeconds({ integral: false });
  if (!Number.isInteger(seconds) || seconds < 1) {
    throw new Error(
      "ImageOptimizer: localImages.requestTimeout must be a whole number of seconds, at least 1",
    );
  }
  if (seconds >= props.timeout.toSeconds()) {
    throw new Error("ImageOptimizer: localImages.requestTimeout must be below timeout");
  }
}

function resolvePrefixes(props: ImageOptimizerProps): ReadonlyArray<ImageOptimizerPrefix> {
  if (props.prefixes != null && props.assetsPathPrefix != null) {
    throw new Error("ImageOptimizer: pass either prefixes or assetsPathPrefix, not both");
  }
  const prefixes = props.prefixes ?? [{ pathPrefix: props.assetsPathPrefix ?? "assets" }];
  return prefixes.map((prefix) => ({
    ...prefix,
    pathPrefix: prefix.pathPrefix.replace(/^\/+/, "").replace(/\/+$/, ""),
    ...(prefix.pendingScanKeyPrefix == null
      ? {}
      : {
          pendingScanKeyPrefix: prefix.pendingScanKeyPrefix.replace(/^\/+/, "").replace(/\/+$/, ""),
        }),
  }));
}

function assertPrefixes(prefixes: ReadonlyArray<ImageOptimizerPrefix>): void {
  if (prefixes.length === 0) {
    throw new Error("ImageOptimizer: prefixes must not be empty");
  }
  for (const prefix of prefixes) {
    if (prefix.pathPrefix === "") {
      throw new Error("ImageOptimizer: pathPrefix must not be empty");
    }
    if (prefix.pathPrefix.includes("*") || prefix.pathPrefix.includes("?")) {
      throw new Error("ImageOptimizer: pathPrefix must not contain wildcards");
    }
    if (prefix.pathPrefix.includes(",")) {
      throw new Error("ImageOptimizer: pathPrefix must not contain commas");
    }
    if (prefix.pendingScanKeyPrefix === "") {
      throw new Error(
        `ImageOptimizer: pendingScanKeyPrefix of prefix "${prefix.pathPrefix}" must not be empty`,
      );
    }
    const served = prefixes.find(
      (other) =>
        prefix.pendingScanKeyPrefix != null &&
        isSameOrNested(prefix.pendingScanKeyPrefix, other.pathPrefix),
    );
    if (served != null) {
      throw new Error(
        `ImageOptimizer: pendingScanKeyPrefix "${prefix.pendingScanKeyPrefix}" overlaps the served prefix "${served.pathPrefix}"`,
      );
    }
    if (prefix.trustedKeyGroups?.length === 0) {
      throw new Error(
        `ImageOptimizer: trustedKeyGroups of prefix "${prefix.pathPrefix}" must not be empty`,
      );
    }
  }
  prefixes.forEach((prefix, index) => {
    for (const other of prefixes.slice(index + 1)) {
      if (isSameOrNested(prefix.pathPrefix, other.pathPrefix)) {
        throw new Error(
          `ImageOptimizer: prefixes "${prefix.pathPrefix}" and "${other.pathPrefix}" are equal or overlap`,
        );
      }
    }
  });
}

function isSameOrNested(first: string, second: string): boolean {
  return first === second || first.startsWith(`${second}/`) || second.startsWith(`${first}/`);
}

interface PositiveIntegerProps {
  name: string;
  value: number;
}

function assertPositiveInteger(props: PositiveIntegerProps): void {
  if (!Number.isInteger(props.value) || props.value < 1) {
    throw new Error(`ImageOptimizer: ${props.name} must be a positive integer`);
  }
}

interface FailureCacheTtlProps {
  failureCacheTtl: Duration;
  cacheTtl: Duration;
}

function assertFailureCacheTtl(props: FailureCacheTtlProps): void {
  const seconds = props.failureCacheTtl.toSeconds({ integral: false });
  if (!Number.isInteger(seconds) || seconds < 0) {
    throw new Error(
      "ImageOptimizer: failureCacheTtl must be a non-negative whole number of seconds",
    );
  }
  if (seconds > props.cacheTtl.toSeconds()) {
    throw new Error("ImageOptimizer: failureCacheTtl must not exceed cacheTtl");
  }
}

function assertSizeBuckets(sizeBuckets: ReadonlyArray<number>): void {
  if (sizeBuckets.length === 0) {
    throw new Error("ImageOptimizer: sizeBuckets must not be empty");
  }
  sizeBuckets.forEach((bucket, index) => {
    assertPositiveInteger({ name: "sizeBuckets entries", value: bucket });
    const previous = sizeBuckets[index - 1];
    if (previous != null && bucket <= previous) {
      throw new Error("ImageOptimizer: sizeBuckets must be ascending and unique");
    }
  });
}

function imagePathPatterns(assetsPathPrefix: string): Array<string> {
  return imageExtensions
    .flatMap((extension) => [extension, extension.toUpperCase()])
    .map((extension) => `/${assetsPathPrefix}/*.${extension}`);
}
