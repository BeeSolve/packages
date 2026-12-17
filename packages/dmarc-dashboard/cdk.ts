import { fileURLToPath } from "node:url";

import type { AuthGateway } from "@beesolve/auth-service/cdk";
import { Nodejs26Function } from "@beesolve/cdk-constructs";
import type { DmarcConsumer } from "@beesolve/dmarc-consumer/cdk";
import { Emails } from "@beesolve/email-service/cdk";
import { Realtime } from "@beesolve/realtime-server/cdk";
import { Duration, Fn } from "aws-cdk-lib";
import type {
  CfnDistribution,
  Distribution,
  IResponseHeadersPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { Rule } from "aws-cdk-lib/aws-events";
import { LambdaFunction } from "aws-cdk-lib/aws-events-targets";
import { InvokeMode } from "aws-cdk-lib/aws-lambda";
import { Construct } from "constructs";
import { SvelteKit } from "kit-on-lambda/cdk";

export interface DmarcDashboardProps {
  readonly auth: AuthGateway;
  readonly consumer: DmarcConsumer;
  readonly emailSender: {
    readonly name: string;
    readonly emailAddress: string;
  };
  /**
   * Enables live updates: the dashboard refreshes a domain page as soon as an IP backfill or DNS
   * refresh finishes. Adds an AWS IoT Core endpoint behind the CloudFront distribution. Without
   * it the page shows the job status as of the last load.
   * @default undefined - no live updates
   */
  readonly realtime?: {
    /** Topic prefix, unique per app and stage. `[A-Za-z0-9_-]{1,128}`. */
    readonly scope: string;
  };
  /**
   * Response headers policy attached to the default behavior and every static asset behavior.
   *
   * @default No response headers policy.
   */
  readonly responseHeadersPolicy?: IResponseHeadersPolicy;
}

export class DmarcDashboard extends Construct {
  readonly distribution: Distribution;

  constructor(scope: Construct, id: string, props: DmarcDashboardProps) {
    super(scope, id);

    const dir = fileURLToPath(new URL(".", import.meta.url));
    const buildDirectory = `${dir}build`;

    const site = new SvelteKit(this, "Site", {
      runtime: "node",
      invokeMode: InvokeMode.BUFFERED,
      buildDirectory,
      responseHeadersPolicy: props.responseHeadersPolicy,
      toDefaultOrigin: ({ handler }) => {
        props.auth.addAuthorizedEndpoint({ lambda: handler, path: "/{proxy+}" });
        props.auth.grantSdkAccess(handler);
        props.consumer.grantReadWrite(handler);
        props.consumer.grantTasks(handler);

        if (props.auth.api.url == null) throw new Error("Unexpected error - missing api url");
        return new HttpOrigin(Fn.parseDomainName(props.auth.api.url));
      },
    });

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const cfnDist = site.distribution.node.defaultChild as CfnDistribution;
    cfnDist.addPropertyOverride("DistributionConfig.DefaultCacheBehavior.FunctionAssociations", [
      {
        EventType: "viewer-request",
        FunctionARN: props.auth.ensureCookieFunction.functionArn,
      },
    ]);

    const authBehaviour = props.auth.createAuthBehavior(site.distribution);
    site.distribution.addBehavior("/auth/*", authBehaviour.origin, authBehaviour);

    if (props.realtime != null) {
      const realtime = new Realtime(this, "Realtime", {
        scope: props.realtime.scope,
        authorizer: props.auth.createRealtimeAuthorizer(this, "RealtimeAuthorizer"),
      });
      realtime.addToDistribution(site.distribution);
      props.consumer.grantRealtime(realtime);
      site.handler.addEnvironment("REALTIME_SCOPE", props.realtime.scope);
    }

    const emails = new Emails(this, "Emails", {
      defaultSender: props.emailSender,
    });

    emails.grantAccess(site.handler);

    const authConsumer = new Nodejs26Function(this, "AuthConsumer", {
      description: "DMARC dashboard auth events consumer — sends OTP emails",
      entry: `${dir}authConsumer/`,
      handler: "authConsumer.handler",
      memorySize: 256,
      timeout: Duration.seconds(10),
    });

    emails.grantAccess(authConsumer);

    new Rule(this, "AuthEventsRule", {
      eventBus: props.auth.eventBus,
      eventPattern: {
        source: [props.auth.eventSource],
        detailType: ["EmailCodeAuth", "UnsuccessfulAuth"],
      },
      targets: [new LambdaFunction(authConsumer)],
    });

    this.distribution = site.distribution;
  }
}
