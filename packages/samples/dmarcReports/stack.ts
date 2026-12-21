import { AuthGateway } from "@beesolve/auth-service/cdk";
import { DmarcConsumer } from "@beesolve/dmarc-consumer/cdk";
import { DmarcDashboard } from "@beesolve/dmarc-dashboard/cdk";
import { DmarcReports } from "@beesolve/dmarc-reports/cdk";
import { Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import { ResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
import type { Construct } from "constructs";

export class DmarcReportsStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    const recipient = process.env.SAMPLES_DMARC_RECIPIENT;
    const emailAddress = process.env.SAMPLES_EMAIL_ADDRESS;
    const frontendUri = process.env.SAMPLES_DMARC_DASHBOARD_FRONTEND_URI;

    if (recipient == null) {
      throw new Error("SAMPLES_DMARC_RECIPIENT must be set (see mise.toml)");
    }

    if (emailAddress == null) {
      throw new Error("SAMPLES_EMAIL_ADDRESS must be set (see mise.toml)");
    }

    if (frontendUri == null) {
      throw new Error("SAMPLES_DMARC_DASHBOARD_FRONTEND_URI must be set (see mise.toml)");
    }

    new DmarcReports(this, "DmarcReports", { recipient });

    const consumer = new DmarcConsumer(this, "DmarcConsumer", {
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const auth = new AuthGateway(this, "Auth", {
      stage: "dev",
      appId: "samples-dmarc-reports",
      frontendUri,
      allowSignUp: false,
      authorizerCache: "disabled",
    });

    new DmarcDashboard(this, "Dashboard", {
      auth,
      consumer,
      realtime: { scope: "samples-dmarc-dev" },
      responseHeadersPolicy: new ResponseHeadersPolicy(this, "DashboardHeaders", {
        securityHeadersBehavior: {
          strictTransportSecurity: {
            accessControlMaxAge: Duration.days(365),
            includeSubdomains: true,
            override: false,
          },
          contentTypeOptions: { override: false },
        },
      }),
      emailSender: {
        name: "DMARC Dashboard",
        emailAddress: `no-reply@${emailAddress.split("@")[1]}`,
      },
    });
  }
}
