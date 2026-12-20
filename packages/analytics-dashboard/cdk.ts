import { fileURLToPath } from "node:url";

import type { AnalyticsProcessor } from "@beesolve/analytics-processor/cdk";
import type { AuthGateway } from "@beesolve/auth-service/cdk";
import {
  addAuthEventConsumer,
  addDashboardAuthBehaviors,
  authorizedDashboardOrigin,
  createUsersTable,
  grantUsersTable,
} from "@beesolve/dashboard-kit/cdk";
import { Emails } from "@beesolve/email-service/cdk";
import type { Distribution, IResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
import { InvokeMode } from "aws-cdk-lib/aws-lambda";
import { Construct } from "constructs";
import { SvelteKit } from "kit-on-lambda/cdk";

export interface AnalyticsDashboardProps {
  readonly auth: AuthGateway;
  readonly processor: AnalyticsProcessor;
  readonly emailSender: {
    readonly name: string;
    readonly emailAddress: string;
  };
  /**
   * Response headers policy attached to the default behavior and every static asset behavior.
   *
   * @default No response headers policy.
   */
  readonly responseHeadersPolicy?: IResponseHeadersPolicy;
}

export class AnalyticsDashboard extends Construct {
  readonly distribution: Distribution;

  constructor(scope: Construct, id: string, props: AnalyticsDashboardProps) {
    super(scope, id);

    const dir = fileURLToPath(new URL(".", import.meta.url));
    const buildDirectory = `${dir}build`;

    const users = createUsersTable({ scope: this });

    const site = new SvelteKit(this, "Site", {
      runtime: "node",
      invokeMode: InvokeMode.BUFFERED,
      buildDirectory,
      responseHeadersPolicy: props.responseHeadersPolicy,
      toDefaultOrigin: ({ handler }) => {
        const origin = authorizedDashboardOrigin({ auth: props.auth, handler });
        props.processor.grantAccess(handler);
        grantUsersTable({ handler, users, envPrefix: "ANALYTICS" });

        return origin;
      },
    });

    addDashboardAuthBehaviors({ auth: props.auth, distribution: site.distribution });

    const emails = new Emails(this, "Emails", {
      defaultSender: props.emailSender,
    });

    emails.grantAccess(site.handler);

    addAuthEventConsumer({
      scope: this,
      auth: props.auth,
      emails,
      entry: `${dir}authConsumer/`,
      description: "Analytics dashboard auth events consumer — sends OTP emails",
    });

    this.distribution = site.distribution;
  }
}
