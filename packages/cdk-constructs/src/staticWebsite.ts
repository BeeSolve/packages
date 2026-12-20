import { createHash } from "node:crypto";

import { assertUnreachable } from "@beesolve/helpers";
import { CfnOutput, CustomResource, Duration, Lazy, RemovalPolicy, Size, Stack } from "aws-cdk-lib";
import { Certificate } from "aws-cdk-lib/aws-certificatemanager";
import {
  AllowedMethods,
  CachePolicy,
  Distribution,
  type DistributionProps,
  type ErrorResponse,
  Function,
  type FunctionAssociation,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  HeadersFrameOption,
  HeadersReferrerPolicy,
  PriceClass,
  ResponseHeadersPolicy,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { ARecord, HostedZone, RecordTarget } from "aws-cdk-lib/aws-route53";
import { CloudFrontTarget } from "aws-cdk-lib/aws-route53-targets";
import { BlockPublicAccess, Bucket, BucketEncryption } from "aws-cdk-lib/aws-s3";
import { BucketDeployment, type ISource, type SourceConfig } from "aws-cdk-lib/aws-s3-deployment";
import { Construct } from "constructs";

import { bucketDeploymentHandler, grantInvalidation } from "./bucketDeploymentHandler";

interface StaticWebsiteProps {
  readonly domain:
    | {
        /**
         * Provide bare domain name.
         */
        readonly name: string;
        /**
         * Either provide certificate ARN as string or instance of Certificate.
         */
        readonly certificate: Certificate | string;
        readonly redirect: "enforceWww" | "enforceNonWww";
        /**
         * By default DNS records for domain are created in Route 53.
         * If you want to disable default behaviour, provide `false` for this value.
         */
        readonly createDnsRecords?: false;
      }
    | undefined;
  readonly source: ISource;
  readonly contentSecurityPolicy: CspProps;
  readonly securityHeaders?: {
    readonly frameOptions?: HeadersFrameOption;
    readonly referrerPolicy?: HeadersReferrerPolicy;
  };
  readonly mode:
    | { readonly type: "singlePageApplication" }
    | {
        readonly type: "multiPageApplication";
        /**
         * Path to the custom error page served for 404s, returned with a real
         * 404 status so downstream analytics can filter missing-page traffic.
         *
         * @default "/404.html"
         */
        readonly notFoundPath?: string;
        /**
         * Set to `false` to pass S3's native 404 response through unchanged
         * instead of serving a custom error page.
         *
         * @default true
         */
        readonly customErrorPage?: false;
      };
  /**
   * @default 10_240
   */
  readonly deploymentLambdaMemoryLimit?: number;
  /**
   * @default Size.mebibytes(512)
   */
  readonly deploymentLambdaEphemeralStorageSize?: Size;
  /**
   * You can use this alongside with CloudFrontAccessLoggingSettings construct
   */
  readonly logging?: Pick<
    DistributionProps,
    "logBucket" | "logFilePrefix" | "enableLogging" | "logIncludesCookies"
  >;
  /**
   * If you provide `basicHttpAuthentication` config the CloudFront function
   * is deployed which will check your username/password against each request
   */
  readonly basicHttpAuthentication?: {
    readonly username: string;
    readonly password: string;
    /**
     * @default ['/']
     */
    readonly prefixes?: Array<string>;
  };
}

const releasesPrefix = "releases/";

/**
 * Every deploy with changed content uploads a new release under `releases/<releaseId>/` and then
 * switches the distribution's origin path to it, so each edge serves one complete release at a
 * time. After the switch the distribution is invalidated and releases older than the previous one
 * are deleted.
 */
export class StaticWebsite extends Construct {
  readonly distribution: Distribution;

  constructor(scope: Construct, id: string, props: StaticWebsiteProps) {
    super(scope, id);

    const bucket = new Bucket(this, "Bucket", {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      autoDeleteObjects: true,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const viewerRequestCode = toViewerRequestCode();
    const functionAssociations: Array<FunctionAssociation> =
      viewerRequestCode == null
        ? []
        : [
            {
              eventType: FunctionEventType.VIEWER_REQUEST,
              function: new Function(this, "ViewerRequest", {
                runtime: FunctionRuntime.JS_2_0,
                code: FunctionCode.fromInline(viewerRequestCode),
              }),
            },
          ];

    const boundSources: Array<SourceConfig> = [];
    const stack = Stack.of(this);
    const releaseId = Lazy.string({
      produce: () =>
        createHash("sha256")
          .update(
            JSON.stringify(
              stack.resolve(
                boundSources.map((source) => ({
                  zipObjectKey: source.zipObjectKey,
                  markers: source.markers,
                  markersConfig: source.markersConfig,
                })),
              ),
            ),
          )
          .digest("hex")
          .slice(0, 16),
    });

    const deployment = new BucketDeployment(this, "Deployment", {
      destinationBucket: bucket,
      destinationKeyPrefix: `${releasesPrefix}${releaseId}/`,
      prune: false,
      sources: [
        {
          bind: (scope, context) => {
            const config = props.source.bind(scope, context);
            boundSources.push(config);
            return config;
          },
        },
      ],
      memoryLimit: props.deploymentLambdaMemoryLimit ?? 10_240,
      ephemeralStorageSize: props.deploymentLambdaEphemeralStorageSize ?? Size.mebibytes(512),
    });

    const distribution = new Distribution(this, "Distribution", {
      comment: `${props.domain ? props.domain.name : this.node.path} website`,
      defaultRootObject: "index.html",
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket, {
          originPath: `/${releasesPrefix}${releaseId}`,
        }),
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
        compress: true,
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: new ResponseHeadersPolicy(this, "ResponseSecurityHeaders", {
          customHeadersBehavior: {
            customHeaders: [
              {
                header: "permissions-policy",
                value: permissionsPolicy,
                override: false,
              },
            ],
          },
          securityHeadersBehavior: {
            contentSecurityPolicy: {
              contentSecurityPolicy: csp(props.contentSecurityPolicy),
              override: false,
            },
            contentTypeOptions: {
              override: false,
            },
            frameOptions: {
              frameOption: props.securityHeaders?.frameOptions ?? HeadersFrameOption.SAMEORIGIN,
              override: false,
            },
            referrerPolicy: {
              referrerPolicy:
                props.securityHeaders?.referrerPolicy ?? HeadersReferrerPolicy.NO_REFERRER,
              override: false,
            },
            strictTransportSecurity: {
              accessControlMaxAge: Duration.seconds(63072000),
              preload: true,
              includeSubdomains: true,
              override: false,
            },
            xssProtection: {
              protection: true,
              modeBlock: true,
              override: false,
            },
          },
        }),
        functionAssociations,
      },
      errorResponses: toErrorResponses(),
      priceClass: PriceClass.PRICE_CLASS_100,
      certificate: toCertificate(this),
      domainNames: toDomainNames(),
      ...props.logging,
    });
    this.distribution = distribution;
    distribution.node.addDependency(deployment);

    bucket.addToResourcePolicy(
      new PolicyStatement({
        principals: [new ServicePrincipal("cloudfront.amazonaws.com")],
        actions: ["s3:ListBucket"],
        resources: [bucket.bucketArn],
        conditions: {
          StringEquals: {
            "AWS:SourceArn": `arn:${Stack.of(this).partition}:cloudfront::${Stack.of(this).account}:distribution/${distribution.distributionId}`,
          },
        },
      }),
    );

    const handler = bucketDeploymentHandler(this);
    bucket.grantRead(handler);
    bucket.grantDelete(handler);
    const invalidationPolicy = grantInvalidation({ scope: this, handler, distribution });
    const finalize = new CustomResource(this, "Finalize", {
      serviceToken: handler.functionArn,
      resourceType: "Custom::BeesolveStaticWebsiteFinalize",
      properties: {
        Action: "finalizeRelease",
        BucketName: bucket.bucketName,
        ReleasesPrefix: releasesPrefix,
        ReleaseId: releaseId,
        DistributionId: distribution.distributionId,
      },
    });
    finalize.node.addDependency(distribution, invalidationPolicy);

    new CfnOutput(this, "DistributionUrl", {
      value: `https://${distribution.distributionDomainName}`,
    });

    if (props.domain != null && props.domain.createDnsRecords !== false) {
      const hostedZone = HostedZone.fromLookup(this, "HostedZone", {
        domainName: props.domain.name,
      });

      new ARecord(this, "NonWwwARecord", {
        target: RecordTarget.fromAlias(new CloudFrontTarget(distribution)),
        zone: hostedZone,
        recordName: props.domain.name,
      });

      new ARecord(this, "WwwARecord", {
        target: RecordTarget.fromAlias(new CloudFrontTarget(distribution)),
        zone: hostedZone,
        recordName: `www.${props.domain.name}`,
      });
    }

    function toErrorResponses(): Array<ErrorResponse> {
      if (props.mode.type === "singlePageApplication") {
        return [
          {
            httpStatus: 404,
            // CloudFront will automatically return 304 if the content was not modified.
            responseHttpStatus: 200,
            responsePagePath: "/index.html",
            ttl: Duration.days(365),
          },
        ];
      }

      if (props.mode.type === "multiPageApplication") {
        if (props.mode.customErrorPage === false) return [];

        return [
          {
            httpStatus: 404,
            responseHttpStatus: 404,
            responsePagePath: props.mode.notFoundPath ?? "/404.html",
            ttl: Duration.minutes(5),
          },
        ];
      }

      assertUnreachable(props.mode);
    }

    function toViewerRequestCode(): string | undefined {
      const fragments = [toRedirectCode(), toBasicAuthCode(), toRewriteCode()].filter(
        (code) => code != null,
      );
      if (fragments.length === 0) return undefined;
      return `async function handler(event) {
  var request = event.request;
${fragments.join("\n")}
  return request;
}`;
    }

    function toRedirectCode(): string | undefined {
      if (props.domain == null) return undefined;
      if (props.domain.redirect === "enforceNonWww") {
        return `  if (request.headers.host.value.startsWith('www.')) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: {
        location: { value: 'https://' + request.headers.host.value.replace('www.', '') + request.uri },
        'cache-control': { value: 'max-age=3600' }
      }
    };
  }`;
      }

      if (props.domain.redirect === "enforceWww") {
        return `  if (!request.headers.host.value.startsWith('www.')) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: {
        location: { value: 'https://www.' + request.headers.host.value + request.uri },
        'cache-control': { value: 'max-age=3600' }
      }
    };
  }`;
      }

      assertUnreachable(props.domain.redirect);
    }

    function toBasicAuthCode(): string | undefined {
      if (props.basicHttpAuthentication == null) return undefined;
      // Compute the expected auth value at synth time so no user-controlled
      // strings are interpolated into the generated JavaScript source.
      // Base64 output is alphanumeric + '+', '/', '=' - safe in a JS string literal.
      const expectedAuth = `Basic ${Buffer.from(
        `${props.basicHttpAuthentication.username}:${props.basicHttpAuthentication.password}`,
      ).toString("base64")}`;
      const prefixesJson = JSON.stringify(props.basicHttpAuthentication.prefixes ?? ["/"]);

      return `  var prefixes = ${prefixesJson};
  var isProtected = prefixes.some(function(prefix) { return request.uri.startsWith(prefix); });
  if (isProtected && !(request.headers.authorization && request.headers.authorization.value === "${expectedAuth}")) {
    return {
      statusCode: 401,
      statusDescription: 'Unauthorized',
      headers: {
        'www-authenticate': { value: 'Basic realm="Restricted"' },
        'cache-control': { value: 'no-cache' }
      }
    };
  }`;
    }

    function toRewriteCode(): string | undefined {
      if (props.mode.type === "singlePageApplication") return undefined;
      return `  var uri = request.uri;
  var lastSegment = uri.substring(uri.lastIndexOf('/') + 1);
  if (uri.endsWith('/')) {
    request.uri = uri + 'index.html';
  } else if (lastSegment.indexOf('.') === -1) {
    request.uri = uri + '/index.html';
  }`;
    }

    function toDomainNames() {
      if (props.domain == null) return undefined;

      return [props.domain.name, `www.${props.domain.name}`];
    }

    function toCertificate(scope: Construct) {
      if (props.domain == null) return undefined;
      if (typeof props.domain.certificate === "string") {
        return Certificate.fromCertificateArn(scope, "Certificate", props.domain.certificate);
      }

      return props.domain.certificate;
    }
  }
}

/**
 * Recommended CSP header props.
 *
 * Use empty array to disable any of these directives.
 *
 * Test your CSP rules at https://csp-evaluator.withgoogle.com
 */
interface CspProps {
  readonly childSrc?: Array<string>;
  readonly connectSrc?: Array<string>;
  readonly defaultSrc?: Array<string>;
  readonly fontSrc?: Array<string>;
  readonly frameSrc?: Array<string>;
  readonly imgSrc?: Array<string>;
  readonly manifestSrc?: Array<string>;
  readonly mediaSrc?: Array<string>;
  readonly objectSrc?: Array<string>;
  readonly prefetchSrc?: Array<string>;
  readonly scriptSrc?: Array<string>;
  readonly scriptSrcElem?: Array<string>;
  readonly scriptSrcAttr?: Array<string>;
  readonly styleSrc?: Array<string>;
  readonly styleSrcElem?: Array<string>;
  readonly styleSrcAttr?: Array<string>;
  readonly workerSrc?: Array<string>;
  readonly baseUri?: Array<string>;
  readonly sandbox?: Array<string>;
  readonly formAction?: Array<string>;
  readonly frameAncestors?: Array<string>;
  readonly navigateTo?: Array<string>;
  readonly reportTo?: Array<string>;
  readonly requireTrustedTypesFor?: Array<string>;
  readonly trustedTypes?: Array<string>;
  readonly upgradeInsecureRequests?: boolean;
}

const permissionsPolicy =
  "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()";

function csp(props: CspProps): string {
  const defaultSrc = props.defaultSrc ?? [`'self'`];
  const scriptSrc = props.scriptSrc ?? [`'self'`];
  const imgSrc = props.imgSrc ?? [`'self'`, "data:"];
  const styleSrc = props.styleSrc ?? [`'self'`, `'unsafe-inline'`, "fonts.googleapis.com"];
  const fontSrc = props.fontSrc ?? [`'self'`, "fonts.gstatic.com"];

  // By default, disallow any API calls.
  const connectSrc = props.connectSrc ?? [`'none'`];

  // By default, make sure every innerHTML call is trusted & sanitized.
  const requireTrustedTypesFor = props.requireTrustedTypesFor ?? [`'script'`];

  // By default, do not allow the page to be framed.
  const frameAncestors = props.frameAncestors ?? [`'none'`];

  // By default, disable browser's build-in <Form> submit.
  const formAction = props.formAction ?? [`'none'`];

  // By default, make sure base tag can point only to the same origin.
  const baseUri = props.baseUri ?? [`'self'`];

  // By default, disable legacy HTML elements like <object>, <embed> and <applet>.
  const objectSrc = props.objectSrc ?? [`'none'`];

  // By default, disable non-HTTPs requests.
  const upgradeInsecureRequests = props.upgradeInsecureRequests ?? true;

  const has = (value: Array<string> | undefined): value is Array<string> => {
    return value != null && value.length > 0;
  };

  return [
    has(props.childSrc) && `child-src ${props.childSrc.join(" ")}`,
    has(connectSrc) && `connect-src ${connectSrc.join(" ")}`,
    has(defaultSrc) && `default-src ${defaultSrc.join(" ")}`,
    has(fontSrc) && `font-src ${fontSrc.join(" ")}`,
    has(props.frameSrc) && `frame-src ${props.frameSrc.join(" ")}`,
    has(imgSrc) && `img-src ${imgSrc.join(" ")}`,
    has(props.manifestSrc) && `manifest-src ${props.manifestSrc.join(" ")}`,
    has(props.mediaSrc) && `media-src ${props.mediaSrc.join(" ")}`,
    has(objectSrc) && `object-src ${objectSrc.join(" ")}`,
    has(props.prefetchSrc) && `prefetch-src ${props.prefetchSrc.join(" ")}`,
    has(scriptSrc) && `script-src ${scriptSrc.join(" ")}`,
    has(props.scriptSrcElem) && `script-src-elem ${props.scriptSrcElem.join(" ")}`,
    has(props.scriptSrcAttr) && `script-src-attr ${props.scriptSrcAttr.join(" ")}`,
    has(styleSrc) && `style-src ${styleSrc.join(" ")}`,
    has(props.styleSrcElem) && `style-src-elem ${props.styleSrcElem.join(" ")}`,
    has(props.styleSrcAttr) && `style-src-attr ${props.styleSrcAttr.join(" ")}`,
    has(props.workerSrc) && `worker-src ${props.workerSrc.join(" ")}`,
    has(baseUri) && `base-uri ${baseUri.join(" ")}`,
    has(props.sandbox) && `sandbox ${props.sandbox.join(" ")}`,
    has(formAction) && `form-action ${formAction.join(" ")}`,
    has(frameAncestors) && `frame-ancestors ${frameAncestors.join(" ")}`,
    has(props.navigateTo) && `navigate-to ${props.navigateTo.join(" ")}`,
    has(props.reportTo) && `report-to ${props.reportTo.join(" ")}`,
    has(requireTrustedTypesFor) && `require-trusted-types-for ${requireTrustedTypesFor.join(" ")}`,
    has(props.trustedTypes) && `trusted-types ${props.trustedTypes.join(" ")}`,
    upgradeInsecureRequests && "upgrade-insecure-requests",
  ]
    .filter(Boolean)
    .join(";");
}
