import type { AuthGateway } from "@beesolve/auth-service/cdk";
import { Nodejs26Function } from "@beesolve/cdk-constructs";
import type { Emails } from "@beesolve/email-service/cdk";
import { Duration, Fn, RemovalPolicy } from "aws-cdk-lib";
import { ResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
import type { CfnDistribution, Distribution } from "aws-cdk-lib/aws-cloudfront";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { AttributeType, Billing, ProjectionType, TableV2 } from "aws-cdk-lib/aws-dynamodb";
import { Rule } from "aws-cdk-lib/aws-events";
import { LambdaFunction } from "aws-cdk-lib/aws-events-targets";
import type { Function } from "aws-cdk-lib/aws-lambda";
import { Secret } from "aws-cdk-lib/aws-secretsmanager";
import type { Construct } from "constructs";
import { strictCsp } from "kit-on-lambda/csp";

const usersReverseIndexName = "reverse";

/**
 * CloudFront response headers policy carrying the header-only directives of the strict CSP
 * (`frame-ancestors` and others that browsers ignore in the `<meta>` tag). CloudFront allows 20
 * custom response headers policies per account, so consumers with many stacks should create one
 * policy and pass it to every dashboard.
 */
export function dashboardResponseHeadersPolicy(props: {
  readonly scope: Construct;
  readonly id: string;
}): ResponseHeadersPolicy {
  return new ResponseHeadersPolicy(props.scope, props.id, {
    securityHeadersBehavior: strictCsp().headers.securityHeadersBehavior,
  });
}

export interface UsersTable {
  readonly table: TableV2;
  readonly reverseIndexName: string;
}

/**
 * Users table (pk/sk, on-demand, RETAIN) with the `reverse` GSI used by the kit's `Users` class.
 */
export function createUsersTable(props: {
  readonly scope: Construct;
  /** @default "UsersTable" */
  readonly id?: string;
}): UsersTable {
  const table = new TableV2(props.scope, props.id ?? "UsersTable", {
    partitionKey: { name: "pk", type: AttributeType.STRING },
    sortKey: { name: "sk", type: AttributeType.STRING },
    billing: Billing.onDemand(),
    removalPolicy: RemovalPolicy.RETAIN,
  });

  table.addGlobalSecondaryIndex({
    indexName: usersReverseIndexName,
    partitionKey: { name: "sk", type: AttributeType.STRING },
    sortKey: { name: "pk", type: AttributeType.STRING },
    projectionType: ProjectionType.ALL,
  });

  return { table, reverseIndexName: usersReverseIndexName };
}

/**
 * Grants read/write and sets `<envPrefix>_USERS_TABLE` and `<envPrefix>_USERS_REVERSE_INDEX` on
 * the handler.
 */
export function grantUsersTable(props: {
  readonly handler: Function;
  readonly users: UsersTable;
  readonly envPrefix: string;
}): void {
  props.users.table.grantReadWriteData(props.handler);
  props.handler.addEnvironment(`${props.envPrefix}_USERS_TABLE`, props.users.table.tableName);
  props.handler.addEnvironment(
    `${props.envPrefix}_USERS_REVERSE_INDEX`,
    props.users.reverseIndexName,
  );
}

/**
 * The `toDefaultOrigin` body shared by the dashboards: routes `/{proxy+}` through the auth
 * gateway, grants SDK access and returns the origin of the auth API. Callers add their own grants
 * inside their own `toDefaultOrigin`.
 *
 * A generated origin token is set as `ORIGIN_TOKEN` on the handler and sent by CloudFront as the
 * `x-origin-token` header, so the handler answers `403` to calls that reach the `execute-api`
 * URL directly.
 *
 * `ORIGIN` is set to the gateway's `frontendUri`. `@beesolve/lambda-fetch-api` builds the request
 * URL from it, so SvelteKit's same-origin check sees the public origin instead of the
 * `execute-api` host.
 */
export function authorizedDashboardOrigin(props: {
  readonly auth: AuthGateway;
  readonly handler: Function;
}): HttpOrigin {
  // An AuthGateway from @beesolve/auth-service before 2.4.0 has no `frontendUri`, and CDK would
  // drop the undefined `ORIGIN` silently, so every form and remote call fails with 403.
  if (props.auth.frontendUri == null) {
    throw new Error(
      "auth.frontendUri is missing - the dashboard needs @beesolve/auth-service >= 2.4.0",
    );
  }

  props.auth.addAuthorizedEndpoint({ lambda: props.handler, path: "/{proxy+}" });
  props.auth.grantSdkAccess(props.handler);
  props.handler.addEnvironment("ORIGIN", props.auth.frontendUri);

  if (props.auth.api.url == null) throw new Error("Unexpected error - missing api url");

  const originToken = new Secret(props.handler, "OriginToken", {
    description: "Origin token verifying CloudFront is the caller",
    removalPolicy: RemovalPolicy.DESTROY,
    generateSecretString: {
      passwordLength: 128,
      excludePunctuation: true,
    },
  }).secretValue.unsafeUnwrap();
  props.handler.addEnvironment("ORIGIN_TOKEN", originToken);

  return new HttpOrigin(Fn.parseDomainName(props.auth.api.url), {
    customHeaders: { "x-origin-token": originToken },
  });
}

/**
 * Adds the ensure-cookie CloudFront function to the default behavior and the `/auth/*` behavior.
 */
export function addDashboardAuthBehaviors(props: {
  readonly auth: AuthGateway;
  readonly distribution: Distribution;
}): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const cfnDist = props.distribution.node.defaultChild as CfnDistribution;
  cfnDist.addPropertyOverride("DistributionConfig.DefaultCacheBehavior.FunctionAssociations", [
    {
      EventType: "viewer-request",
      FunctionARN: props.auth.ensureCookieFunction.functionArn,
    },
  ]);

  const authBehavior = props.auth.createAuthBehavior(props.distribution);
  props.distribution.addBehavior("/auth/*", authBehavior.origin, authBehavior);
}

/**
 * Grants `emails`, creates the `AuthConsumer` Lambda from `entry` and the `AuthEventsRule` for
 * `EmailCodeAuth` and `UnsuccessfulAuth` events.
 */
export function addAuthEventConsumer(props: {
  readonly scope: Construct;
  readonly auth: AuthGateway;
  readonly emails: Emails;
  /** Directory with the bundled `authConsumer.js`. */
  readonly entry: `${string}/`;
  readonly description: string;
}): void {
  const authConsumer = new Nodejs26Function(props.scope, "AuthConsumer", {
    description: props.description,
    entry: props.entry,
    handler: "authConsumer.handler",
    memorySize: 256,
    timeout: Duration.seconds(10),
  });

  props.emails.grantAccess(authConsumer);

  new Rule(props.scope, "AuthEventsRule", {
    eventBus: props.auth.eventBus,
    eventPattern: {
      source: [props.auth.eventSource],
      detailType: ["EmailCodeAuth", "UnsuccessfulAuth"],
    },
    targets: [new LambdaFunction(authConsumer)],
  });
}
