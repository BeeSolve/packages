import { isTopicSafeId } from "@beesolve/realtime-core";
import { Duration, Names, RemovalPolicy, Stack } from "aws-cdk-lib";
import type { Distribution } from "aws-cdk-lib/aws-cloudfront";
import {
  AllowedMethods,
  CachePolicy,
  Function as CloudFrontFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  OriginProtocolPolicy,
  OriginRequestCookieBehavior,
  OriginRequestHeaderBehavior,
  OriginRequestPolicy,
  OriginRequestQueryStringBehavior,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { CfnAuthorizer } from "aws-cdk-lib/aws-iot";
import type { IFunction } from "aws-cdk-lib/aws-lambda";
import { Function as LambdaFunction } from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";

export { RealtimeLogging } from "./src/logging";
export type {
  RealtimeLogEventLevel,
  RealtimeLogEventOverride,
  RealtimeLoggingProps,
  RealtimeLogLevel,
} from "./src/logging";

const minSeconds = 300;
const maxSeconds = 86400;

export interface RealtimeAuthorizerFunction {
  /**
   * Lambda whose handler was built with `createRealtimeAuthorizerHandler`. It must be a
   * `Function` so the construct can set its environment.
   */
  readonly handler: IFunction;
  /** Cookie names the origin request policy forwards to IoT. */
  readonly cookies: ReadonlyArray<string>;
}

export interface RealtimeProps {
  /** Per app and stage topic prefix. Must match `[A-Za-z0-9_-]{1,128}`. */
  readonly scope: string;
  readonly authorizer: RealtimeAuthorizerFunction;
  /** CloudFront path pattern of the WebSocket behavior. Defaults to `"/mqtt"`. */
  readonly path?: string;
  /** How often IoT re-runs the authorizer. Clamped to 5m..24h, defaults to 1h. */
  readonly refreshAfter?: Duration;
  /** Maximum connection lifetime. Clamped to 5m..24h, defaults to 24h. */
  readonly maxConnectionDuration?: Duration;
}

/**
 * IoT Core WebSocket endpoint with a custom authorizer, reachable from a CloudFront
 * distribution so the browser sends its HttpOnly session cookie on the handshake.
 */
export class Realtime extends Construct {
  /** IoT data endpoint host name (token). */
  readonly endpoint: string;
  readonly authorizerName: string;
  readonly scope: string;

  private readonly path: string;
  private readonly cookies: ReadonlyArray<string>;
  private distributionAdded = false;

  constructor(scope: Construct, id: string, props: RealtimeProps) {
    super(scope, id);
    if (!isTopicSafeId(props.scope)) {
      throw new Error(`Invalid realtime scope "${props.scope}", expected [A-Za-z0-9_-]{1,128}`);
    }
    if (!(props.authorizer.handler instanceof LambdaFunction)) {
      throw new Error("Realtime authorizer handler must be an aws-lambda Function");
    }

    this.scope = props.scope;
    this.path = props.path ?? "/mqtt";
    this.cookies = [...new Set(props.authorizer.cookies)];

    const endpointCall = {
      service: "Iot",
      action: "describeEndpoint",
      physicalResourceId: PhysicalResourceId.of("beesolve-realtime-endpoint"),
      parameters: { endpointType: "iot:Data-ATS" },
    };
    const endpoint = new AwsCustomResource(this, "Endpoint", {
      onCreate: endpointCall,
      onUpdate: endpointCall,
      installLatestAwsSdk: false,
      policy: AwsCustomResourcePolicy.fromSdkCalls({
        resources: AwsCustomResourcePolicy.ANY_RESOURCE,
      }),
      logGroup: new LogGroup(this, "EndpointLogs", {
        retention: RetentionDays.ONE_DAY,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    });
    this.endpoint = endpoint.getResponseField("endpointAddress");

    const handler = props.authorizer.handler;
    handler.addEnvironment("BEESOLVE_REALTIME_SCOPE", props.scope);
    handler.addEnvironment(
      "BEESOLVE_REALTIME_REFRESH_SECONDS",
      String(clampSeconds(props.refreshAfter ?? Duration.hours(1))),
    );
    handler.addEnvironment(
      "BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS",
      String(clampSeconds(props.maxConnectionDuration ?? Duration.hours(24))),
    );

    this.authorizerName = Names.uniqueResourceName(this, { maxLength: 128 });
    const cfnAuthorizer = new CfnAuthorizer(this, "Authorizer", {
      authorizerName: this.authorizerName,
      authorizerFunctionArn: handler.functionArn,
      signingDisabled: true,
      enableCachingForHttp: false,
      status: "ACTIVE",
    });
    handler.addPermission("AllowIot", {
      principal: new ServicePrincipal("iot.amazonaws.com"),
      sourceArn: cfnAuthorizer.attrArn,
    });
  }

  /** Adds the WebSocket behavior to the distribution. Can be called once. */
  addToDistribution(distribution: Distribution): void {
    if (this.distributionAdded) {
      throw new Error("Realtime.addToDistribution can only be called once");
    }
    this.distributionAdded = true;

    const setAuthorizerName = new CloudFrontFunction(this, "SetAuthorizerName", {
      runtime: FunctionRuntime.JS_2_0,
      code: FunctionCode.fromInline(`function handler(event) {
  var request = event.request;
  request.querystring = { "x-amz-customauthorizer-name": { value: ${JSON.stringify(this.authorizerName)} } };
  return request;
}`),
    });
    const originRequestPolicy = new OriginRequestPolicy(this, "OriginRequestPolicy", {
      cookieBehavior: OriginRequestCookieBehavior.allowList(...this.cookies),
      headerBehavior: OriginRequestHeaderBehavior.allowList(
        "Sec-WebSocket-Key",
        "Sec-WebSocket-Version",
        "Sec-WebSocket-Protocol",
        "Sec-WebSocket-Extensions",
      ),
      queryStringBehavior: OriginRequestQueryStringBehavior.allowList(
        "x-amz-customauthorizer-name",
      ),
    });
    distribution.addBehavior(
      this.path,
      new HttpOrigin(this.endpoint, {
        protocolPolicy: OriginProtocolPolicy.HTTPS_ONLY,
        readTimeout: Duration.seconds(60),
        keepaliveTimeout: Duration.seconds(60),
      }),
      {
        allowedMethods: AllowedMethods.ALLOW_ALL,
        viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
        cachePolicy: CachePolicy.CACHING_DISABLED,
        originRequestPolicy,
        functionAssociations: [
          { function: setAuthorizerName, eventType: FunctionEventType.VIEWER_REQUEST },
        ],
      },
    );
  }

  /** Allows the function to publish under the scope and sets the publisher env variables. */
  grantPublish(fn: LambdaFunction): void {
    const { account, region } = Stack.of(this);
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ["iot:Publish"],
        resources: [`arn:aws:iot:${region}:${account}:topic/${this.scope}/*`],
      }),
    );
    fn.addEnvironment("BEESOLVE_REALTIME_ENDPOINT", this.endpoint);
    fn.addEnvironment("BEESOLVE_REALTIME_SCOPE", this.scope);
  }
}

function clampSeconds(duration: Duration): number {
  return Math.min(maxSeconds, Math.max(minSeconds, duration.toSeconds()));
}
