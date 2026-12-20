import { resolve } from "node:path";

import { AuthGateway } from "@beesolve/auth-service/cdk";
import { Nodejs26Function, StaticWebsite } from "@beesolve/cdk-constructs";
import { ClientErrorsDashboard, ClientErrorsReporter } from "@beesolve/client-errors/cdk";
import type { App, StackProps } from "aws-cdk-lib";
import { Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import { Rule } from "aws-cdk-lib/aws-events";
import { LambdaFunction } from "aws-cdk-lib/aws-events-targets";
import { Source } from "aws-cdk-lib/aws-s3-deployment";

/**
 * Demonstrates `@beesolve/client-errors`: a host site with its own AuthGateway reports browser
 * errors to the silent endpoint on its distribution. `ClientErrorsDashboardStack` lists them.
 *
 * Key concepts:
 * - `ClientErrorsReporter` adds the `/report-error` behavior to the host distribution and
 *   verifies the host's session cookie
 * - `ClientErrorsDashboard` has its own distribution, users and first-run `/setup`
 * - The host sign-in code is not e-mailed: the `Consumer` Lambda logs it to CloudWatch
 * - First deploy: set both frontend URIs to placeholders, deploy, then set the real CloudFront
 *   URLs and deploy again
 */
export class ClientErrorsStack extends Stack {
  readonly reporter: ClientErrorsReporter;

  constructor(scope: App, id: string, props: StackProps) {
    super(scope, id, props);

    const frontendUri = process.env.SAMPLES_CLIENT_ERRORS_FRONTEND_URI;

    if (frontendUri == null) {
      throw new Error("SAMPLES_CLIENT_ERRORS_FRONTEND_URI must be set (see mise.toml)");
    }

    const auth = new AuthGateway(this, "Auth", {
      stage: "dev",
      appId: "samples-client-errors",
      frontendUri,
      allowSignUp: true,
      authorizerCache: "disabled",
    });

    const site = new StaticWebsite(this, "Site", {
      source: Source.asset(resolve(__dirname, "./site/dist")),
      mode: { type: "singlePageApplication" },
      domain: undefined,
      contentSecurityPolicy: {
        connectSrc: ["'self'"],
        requireTrustedTypesFor: [],
      },
      deploymentLambdaMemoryLimit: 3008,
    });

    const authBehaviour = auth.createAuthBehavior(site.distribution);
    site.distribution.addBehavior("/auth/*", authBehaviour.origin, authBehaviour);

    const consumer = new Nodejs26Function(this, "Consumer", {
      entry: `${__dirname}/consumer.ts`,
      handler: "consumer.handler",
      memorySize: 256,
      timeout: Duration.seconds(10),
    });

    new Rule(this, "AuthEventsRule", {
      eventBus: auth.eventBus,
      eventPattern: {
        source: [auth.eventSource],
        detailType: ["EmailCodeAuth", "UnsuccessfulAuth"],
      },
      targets: [new LambdaFunction(consumer)],
    });

    this.reporter = new ClientErrorsReporter(this, "ClientErrors", {
      auth,
      distribution: site.distribution,
      removalPolicy: RemovalPolicy.DESTROY,
    });
  }
}

export interface ClientErrorsDashboardStackProps extends StackProps {
  readonly reporter: ClientErrorsReporter;
}

/**
 * The dashboard in its own stack. Each `AuthGateway` creates a Lambda@Edge `EdgeBodyHash`
 * function, and two gateways in one stack collide on that construct id.
 */
export class ClientErrorsDashboardStack extends Stack {
  constructor(scope: App, id: string, props: ClientErrorsDashboardStackProps) {
    super(scope, id, props);

    const emailAddress = process.env.SAMPLES_EMAIL_ADDRESS;
    const frontendUri = process.env.SAMPLES_CLIENT_ERRORS_DASHBOARD_FRONTEND_URI;

    if (emailAddress == null || frontendUri == null) {
      throw new Error(
        "SAMPLES_EMAIL_ADDRESS and SAMPLES_CLIENT_ERRORS_DASHBOARD_FRONTEND_URI must be set (see mise.toml)",
      );
    }

    const auth = new AuthGateway(this, "Auth", {
      stage: "dev",
      appId: "samples-client-errors-dashboard",
      frontendUri,
      allowSignUp: false,
      authorizerCache: "disabled",
    });

    new ClientErrorsDashboard(this, "ClientErrorsDashboard", {
      auth,
      reporter: props.reporter,
      emailSender: {
        name: "Client Errors Dashboard",
        emailAddress: `no-reply@${emailAddress.split("@")[1]}`,
      },
    });
  }
}
