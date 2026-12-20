import { fileURLToPath } from "node:url";

import type { AuthGateway } from "@beesolve/auth-service/cdk";
import {
  addAuthEventConsumer,
  addDashboardAuthBehaviors,
  authorizedDashboardOrigin,
  dashboardResponseHeadersPolicy,
} from "@beesolve/dashboard-kit/cdk";
import type { DmarcConsumer } from "@beesolve/dmarc-consumer/cdk";
import { Emails } from "@beesolve/email-service/cdk";
import { Realtime } from "@beesolve/realtime-server/cdk";
import type { Distribution, IResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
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
   * @default A policy with the strict CSP header-only directives (`frame-ancestors`, `base-uri`,
   * `form-action`, `object-src`). CloudFront allows 20 custom policies per account, so pass a shared
   * one when many stacks share an account.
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
      responseHeadersPolicy:
        props.responseHeadersPolicy ??
        dashboardResponseHeadersPolicy({ scope: this, id: "ResponseHeadersPolicy" }),
      toDefaultOrigin: ({ handler }) => {
        const origin = authorizedDashboardOrigin({ auth: props.auth, handler });
        props.consumer.grantReadWrite(handler);
        props.consumer.grantTasks(handler);

        return origin;
      },
    });

    addDashboardAuthBehaviors({ auth: props.auth, distribution: site.distribution });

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

    addAuthEventConsumer({
      scope: this,
      auth: props.auth,
      emails,
      entry: `${dir}authConsumer/`,
      description: "DMARC dashboard auth events consumer — sends OTP emails",
    });

    this.distribution = site.distribution;
  }
}
