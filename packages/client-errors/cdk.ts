import { fileURLToPath } from "node:url";

import type { AuthGateway } from "@beesolve/auth-service/cdk";
import { Nodejs26Function } from "@beesolve/cdk-constructs";
import {
  addAuthEventConsumer,
  addDashboardAuthBehaviors,
  authorizedDashboardOrigin,
  createUsersTable,
  dashboardResponseHeadersPolicy,
  grantUsersTable,
} from "@beesolve/dashboard-kit/cdk";
import { Emails } from "@beesolve/email-service/cdk";
import { protectedFunctionUrlOrigin } from "@beesolve/lambda-function-url-protection";
import type { LambdaKeepActive } from "@beesolve/lambda-keep-active";
import type { RemovalPolicy } from "aws-cdk-lib";
import { Duration } from "aws-cdk-lib";
import type { Distribution, IResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
import {
  AllowedMethods,
  CachePolicy,
  OriginRequestCookieBehavior,
  OriginRequestHeaderBehavior,
  OriginRequestPolicy,
  OriginRequestQueryStringBehavior,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { AttributeType, Billing, TableV2 } from "aws-cdk-lib/aws-dynamodb";
import { InvokeMode } from "aws-cdk-lib/aws-lambda";
import { Construct } from "constructs";
import { SvelteKit } from "kit-on-lambda/cdk";

const distDirectory = fileURLToPath(new URL(".", import.meta.url));

export interface ClientErrorsReporterProps {
  /** The host app's AuthGateway. The report endpoint verifies ITS session cookie. */
  readonly auth: AuthGateway;
  /** The host app's distribution. One behavior is added to it. */
  readonly distribution: Distribution;
  /**
   * Exact path of the report endpoint on the host distribution. Must start with `/`, have no
   * trailing slash and no wildcards.
   *
   * @default "/report-error"
   */
  readonly reportPath?: string;
  /**
   * Days a report is kept (DynamoDB TTL). Must be a positive integer.
   *
   * @default 90
   */
  readonly ttlDays?: number;
  /**
   * Enables point-in-time recovery of the errors table.
   *
   * @default false
   */
  readonly isProd?: boolean;
  /** @default RemovalPolicy.RETAIN (the TableV2 default) */
  readonly removalPolicy?: RemovalPolicy;
  readonly warmer?: LambdaKeepActive;
}

/**
 * Errors table, the silent report Lambda and one exact-path behavior on the host distribution.
 */
export class ClientErrorsReporter extends Construct {
  readonly table: TableV2;
  readonly ttlDays: number;

  constructor(scope: Construct, id: string, props: ClientErrorsReporterProps) {
    super(scope, id);

    const reportPath = props.reportPath ?? "/report-error";
    const ttlDays = props.ttlDays ?? 90;
    assertReportPath(reportPath);
    assertTtlDays(ttlDays);

    this.ttlDays = ttlDays;
    this.table = new TableV2(this, "Table", {
      partitionKey: { name: "pk", type: AttributeType.STRING },
      sortKey: { name: "sk", type: AttributeType.STRING },
      billing: Billing.onDemand(),
      timeToLiveAttribute: "ttl",
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: props.isProd === true },
      removalPolicy: props.removalPolicy,
    });

    const handler = new Nodejs26Function(this, "ReportHandler", {
      description: "Client errors report endpoint",
      entry: `${distDirectory}report/`,
      handler: "report.handler",
      memorySize: 256,
      timeout: Duration.seconds(5),
      environment: {
        CLIENT_ERRORS_TABLE_NAME: this.table.tableName,
        CLIENT_ERRORS_TTL_DAYS: String(ttlDays),
      },
    });

    props.auth.grantSessionVerifyAccess(handler);
    this.table.grantWriteData(handler);
    props.warmer?.keepActive(handler);

    props.distribution.addBehavior(
      reportPath,
      protectedFunctionUrlOrigin({ handler, invokeMode: InvokeMode.BUFFERED }),
      {
        allowedMethods: AllowedMethods.ALLOW_ALL,
        cachePolicy: CachePolicy.CACHING_DISABLED,
        originRequestPolicy: new OriginRequestPolicy(this, "OriginRequestPolicy", {
          comment: "Client errors report: session cookie, user agent and viewer country",
          cookieBehavior: OriginRequestCookieBehavior.all(),
          headerBehavior: OriginRequestHeaderBehavior.allowList(
            "user-agent",
            "CloudFront-Viewer-Country",
          ),
          queryStringBehavior: OriginRequestQueryStringBehavior.none(),
        }),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
    );
  }
}

export interface ClientErrorsDashboardProps {
  /** AuthGateway of the dashboard itself, separate from the host app's. */
  readonly auth: AuthGateway;
  readonly reporter: ClientErrorsReporter;
  readonly emailSender: {
    readonly name: string;
    readonly emailAddress: string;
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

/**
 * The dashboard SvelteKit app on its own distribution, with its own users and sign-in e-mails.
 */
export class ClientErrorsDashboard extends Construct {
  readonly distribution: Distribution;

  constructor(scope: Construct, id: string, props: ClientErrorsDashboardProps) {
    super(scope, id);

    const users = createUsersTable({ scope: this });

    const site = new SvelteKit(this, "Site", {
      runtime: "node",
      invokeMode: InvokeMode.BUFFERED,
      buildDirectory: `${distDirectory}build`,
      responseHeadersPolicy:
        props.responseHeadersPolicy ??
        dashboardResponseHeadersPolicy({ scope: this, id: "ResponseHeadersPolicy" }),
      toDefaultOrigin: ({ handler }) => {
        const origin = authorizedDashboardOrigin({ auth: props.auth, handler });
        grantUsersTable({ handler, users, envPrefix: "CLIENT_ERRORS" });

        return origin;
      },
    });

    props.reporter.table.grantReadWriteData(site.handler);
    site.handler.addEnvironment("CLIENT_ERRORS_TABLE_NAME", props.reporter.table.tableName);
    site.handler.addEnvironment("CLIENT_ERRORS_TTL_DAYS", String(props.reporter.ttlDays));

    addDashboardAuthBehaviors({ auth: props.auth, distribution: site.distribution });

    const emails = new Emails(this, "Emails", {
      defaultSender: props.emailSender,
    });

    emails.grantAccess(site.handler);

    addAuthEventConsumer({
      scope: this,
      auth: props.auth,
      emails,
      entry: `${distDirectory}authConsumer/`,
      description: "Client errors dashboard auth events consumer - sends OTP emails",
    });

    this.distribution = site.distribution;
  }
}

function assertReportPath(reportPath: string): void {
  if (!reportPath.startsWith("/")) {
    throw new Error(`Invalid reportPath "${reportPath}": must start with "/"`);
  }
  if (reportPath === "/" || reportPath.endsWith("/")) {
    throw new Error(`Invalid reportPath "${reportPath}": must not end with "/"`);
  }
  if (reportPath.includes("*") || reportPath.includes("?")) {
    throw new Error(`Invalid reportPath "${reportPath}": wildcards are not allowed`);
  }
}

function assertTtlDays(ttlDays: number): void {
  if (!Number.isInteger(ttlDays) || ttlDays < 1) {
    throw new Error(`Invalid ttlDays ${ttlDays}: must be a positive integer`);
  }
}
