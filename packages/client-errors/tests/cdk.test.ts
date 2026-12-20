import { describe, expect, test } from "bun:test";

import { AuthGateway } from "@beesolve/auth-service/cdk";
import { App, RemovalPolicy, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Distribution, ResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
import { HttpOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { strictCsp } from "kit-on-lambda/csp";

import { ClientErrorsDashboard, ClientErrorsReporter } from "../dist/cdk.js";

interface Statement {
  readonly Action: string | Array<string>;
  readonly Resource: unknown;
}

type Resources = ReturnType<Template["findResources"]>;

const readActions = [
  "dynamodb:BatchGetItem",
  "dynamodb:GetItem",
  "dynamodb:Query",
  "dynamodb:Scan",
  "dynamodb:ConditionCheckItem",
  "dynamodb:DescribeTable",
  "dynamodb:GetRecords",
  "dynamodb:GetShardIterator",
];
const writeActions = [
  "dynamodb:BatchWriteItem",
  "dynamodb:PutItem",
  "dynamodb:UpdateItem",
  "dynamodb:DeleteItem",
];

function makeStack(
  props: {
    readonly reportPath?: string;
    readonly ttlDays?: number;
    readonly withHeadersPolicy?: boolean;
    readonly isProd?: boolean;
    readonly removalPolicy?: RemovalPolicy;
  } = {},
): { readonly template: Template; readonly dashboardTemplate: Template } {
  const app = new App();
  const env = { account: "123456789012", region: "eu-central-1" };
  const stack = new Stack(app, "HostStack", { env });
  const dashboardStack = new Stack(app, "DashboardStack", { env });

  const hostAuth = new AuthGateway(stack, "HostAuth", {
    stage: "dev",
    frontendUri: "https://host.example.com",
    allowSignUp: false,
    authorizerCache: "disabled",
  });
  const hostDistribution = new Distribution(stack, "HostDistribution", {
    defaultBehavior: { origin: new HttpOrigin("host.example.com") },
  });

  const reporter = new ClientErrorsReporter(stack, "Reporter", {
    auth: hostAuth,
    distribution: hostDistribution,
    reportPath: props.reportPath,
    ttlDays: props.ttlDays,
    isProd: props.isProd,
    removalPolicy: props.removalPolicy,
  });

  const dashboardAuth = new AuthGateway(dashboardStack, "DashboardAuth", {
    stage: "dev",
    frontendUri: "https://placeholder.cloudfront.net",
    allowSignUp: false,
    authorizerCache: "disabled",
  });

  new ClientErrorsDashboard(dashboardStack, "Dashboard", {
    auth: dashboardAuth,
    reporter,
    emailSender: { name: "Client Errors", emailAddress: "no-reply@example.com" },
    responseHeadersPolicy:
      props.withHeadersPolicy === true
        ? new ResponseHeadersPolicy(dashboardStack, "Headers", {})
        : undefined,
  });

  return {
    template: Template.fromStack(stack),
    dashboardTemplate: Template.fromStack(dashboardStack),
  };
}

function resourcesOfType(template: Template, type: string): Resources {
  return template.findResources(type);
}

function findFunction(template: Template, logicalIdPrefix: string): string {
  const id = Object.keys(resourcesOfType(template, "AWS::Lambda::Function")).find((key) =>
    key.startsWith(logicalIdPrefix),
  );
  if (id == null) throw new Error(`No Lambda function with logical id prefix ${logicalIdPrefix}`);
  return id;
}

function functionEnvironment(template: Template, functionId: string): Record<string, unknown> {
  const fn = resourcesOfType(template, "AWS::Lambda::Function")[functionId];
  return fn?.Properties.Environment?.Variables ?? {};
}

function statementsForFunction(template: Template, functionId: string): Array<Statement> {
  const fn = resourcesOfType(template, "AWS::Lambda::Function")[functionId];
  const roleId: string = fn?.Properties.Role["Fn::GetAtt"][0];

  return Object.values(resourcesOfType(template, "AWS::IAM::Policy"))
    .filter((policy) =>
      policy.Properties.Roles.some((role: { Ref: string }) => role.Ref === roleId),
    )
    .flatMap((policy) => policy.Properties.PolicyDocument.Statement);
}

function actionsOnTable(
  template: Template,
  props: { readonly functionId: string; readonly tableId: string },
): Array<string> {
  return statementsForFunction(template, props.functionId)
    .filter((statement) => JSON.stringify(statement.Resource).includes(props.tableId))
    .flatMap((statement) =>
      Array.isArray(statement.Action) ? statement.Action : [statement.Action],
    )
    .filter((action) => action.startsWith("dynamodb:"));
}

function tableId(template: Template, predicate: (table: Resources[string]) => boolean): string {
  const id = Object.entries(resourcesOfType(template, "AWS::DynamoDB::GlobalTable")).find(
    ([, table]) => predicate(table),
  )?.[0];
  if (id == null) throw new Error("Table not found");
  return id;
}

function errorsTableId(template: Template): string {
  return tableId(
    template,
    (table) => table.Properties.TimeToLiveSpecification?.AttributeName === "ttl",
  );
}

function sessionsTableId(template: Template): string {
  return tableId(template, (table) => {
    const indexes: Array<{ IndexName: string }> = table.Properties.GlobalSecondaryIndexes ?? [];
    return indexes.some((index) => index.IndexName !== "reverse");
  });
}

describe("ClientErrorsReporter", () => {
  test("creates the errors table with TTL on the ttl attribute", () => {
    const { template } = makeStack();

    template.hasResourceProperties("AWS::DynamoDB::GlobalTable", {
      TimeToLiveSpecification: { AttributeName: "ttl", Enabled: true },
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
    });
  });

  test("adds exactly one exact-path behavior that allows POST, caches nothing and forwards the cookie", () => {
    const { template } = makeStack();
    const distributions = Object.values(resourcesOfType(template, "AWS::CloudFront::Distribution"));
    const host = distributions.find(
      (distribution) =>
        distribution.Properties.DistributionConfig.CacheBehaviors?.some(
          (behavior: { PathPattern: string }) => behavior.PathPattern === "/report-error",
        ) === true,
    );
    const behaviors: Array<{
      PathPattern: string;
      AllowedMethods: Array<string>;
      ViewerProtocolPolicy: string;
      CachePolicyId: string;
      ResponseHeadersPolicyId?: string;
    }> = host?.Properties.DistributionConfig.CacheBehaviors ?? [];

    expect(behaviors).toHaveLength(1);
    const [behavior] = behaviors;
    expect(behavior?.PathPattern).toBe("/report-error");
    expect(behavior?.AllowedMethods).toEqual([
      "GET",
      "HEAD",
      "OPTIONS",
      "PUT",
      "PATCH",
      "POST",
      "DELETE",
    ]);
    expect(behavior?.ViewerProtocolPolicy).toBe("redirect-to-https");
    expect(behavior?.ResponseHeadersPolicyId).toBeUndefined();

    expect(behavior?.CachePolicyId).toBe("4135ea2d-6df8-44a3-9df3-4b5a84be39ad");

    template.hasResourceProperties("AWS::CloudFront::OriginRequestPolicy", {
      OriginRequestPolicyConfig: {
        Comment: Match.stringLikeRegexp("Client errors report"),
        CookiesConfig: { CookieBehavior: "all" },
        HeadersConfig: {
          HeaderBehavior: "whitelist",
          Headers: ["user-agent", "CloudFront-Viewer-Country"],
        },
        QueryStringsConfig: { QueryStringBehavior: "none" },
      },
    });
  });

  test("gives the report Lambda the origin token, the session env and the TTL", () => {
    const { template } = makeStack();
    const environment = functionEnvironment(
      template,
      findFunction(template, "ReporterReportHandler"),
    );

    expect(environment.ORIGIN_TOKEN).toBeDefined();
    expect(environment.BEESOLVE_AUTH_SESSIONS_TABLE_NAME).toBeDefined();
    expect(environment.BEESOLVE_AUTH_SESSIONS_USER_ID_INDEX_NAME).toBeDefined();
    expect(environment.BEESOLVE_AUTH_SESSION_MAX_AGE).toBeDefined();
    expect(environment.CLIENT_ERRORS_TABLE_NAME).toBeDefined();
    expect(environment.CLIENT_ERRORS_TTL_DAYS).toBe("90");
  });

  test("runs the report Lambda buffered with 256 MB and 5 s", () => {
    const { template } = makeStack();

    template.hasResourceProperties("AWS::Lambda::Function", {
      Handler: "report.handler",
      MemorySize: 256,
      Timeout: 5,
    });
    template.hasResourceProperties("AWS::Lambda::Url", {
      AuthType: "NONE",
      InvokeMode: "BUFFERED",
    });
  });

  test("gives the report Lambda read-only actions on the sessions table", () => {
    const { template } = makeStack();
    const actions = actionsOnTable(template, {
      functionId: findFunction(template, "ReporterReportHandler"),
      tableId: sessionsTableId(template),
    });

    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) expect(readActions).toContain(action);
    for (const action of writeActions) expect(actions).not.toContain(action);
  });

  test("gives the report Lambda write but not read actions on the errors table", () => {
    const { template } = makeStack();
    const actions = actionsOnTable(template, {
      functionId: findFunction(template, "ReporterReportHandler"),
      tableId: errorsTableId(template),
    });

    expect(actions).toContain("dynamodb:PutItem");
    expect(actions).toContain("dynamodb:UpdateItem");
    for (const action of [
      "dynamodb:GetItem",
      "dynamodb:Query",
      "dynamodb:Scan",
      "dynamodb:BatchGetItem",
    ]) {
      expect(actions).not.toContain(action);
    }
  });

  test("retains the errors table and disables PITR by default", () => {
    const { template } = makeStack();
    const table = resourcesOfType(template, "AWS::DynamoDB::GlobalTable")[errorsTableId(template)];

    expect(table?.DeletionPolicy).toBe("Retain");
    expect(table?.Properties.Replicas[0].PointInTimeRecoverySpecification).toEqual({
      PointInTimeRecoveryEnabled: false,
    });
  });

  test("deletes the errors table when removalPolicy is DESTROY", () => {
    const { template } = makeStack({ removalPolicy: RemovalPolicy.DESTROY });
    const table = resourcesOfType(template, "AWS::DynamoDB::GlobalTable")[errorsTableId(template)];

    expect(table?.DeletionPolicy).toBe("Delete");
  });

  test("enables PITR on the errors table when isProd is true", () => {
    const { template } = makeStack({ isProd: true });
    const table = resourcesOfType(template, "AWS::DynamoDB::GlobalTable")[errorsTableId(template)];

    expect(table?.Properties.Replicas[0].PointInTimeRecoverySpecification).toEqual({
      PointInTimeRecoveryEnabled: true,
    });
  });

  test("rejects an invalid reportPath", () => {
    for (const reportPath of ["report-error", "/report-error/", "/", "/report-*", "/report?x"]) {
      expect(() => makeStack({ reportPath })).toThrow(/Invalid reportPath/);
    }
  });

  test("rejects a ttlDays that is not a positive integer", () => {
    for (const ttlDays of [0, -1, 1.5, Number.NaN]) {
      expect(() => makeStack({ ttlDays })).toThrow(/Invalid ttlDays/);
    }
  });

  test("uses a custom reportPath", () => {
    const { template } = makeStack({ reportPath: "/api/client-errors" });

    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CacheBehaviors: Match.arrayWith([Match.objectLike({ PathPattern: "/api/client-errors" })]),
      },
    });
  });
});

describe("ClientErrorsDashboard", () => {
  test("provisions its own distribution next to the host distribution", () => {
    const { template, dashboardTemplate } = makeStack();

    template.resourceCountIs("AWS::CloudFront::Distribution", 1);
    dashboardTemplate.resourceCountIs("AWS::CloudFront::Distribution", 1);
    dashboardTemplate.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CacheBehaviors: Match.arrayWith([Match.objectLike({ PathPattern: "/auth/*" })]),
      },
    });
  });

  test("attaches the response headers policy to the dashboard behaviors", () => {
    const { dashboardTemplate } = makeStack({ withHeadersPolicy: true });
    const [dashboard] = Object.values(
      resourcesOfType(dashboardTemplate, "AWS::CloudFront::Distribution"),
    );

    expect(
      dashboard?.Properties.DistributionConfig.DefaultCacheBehavior.ResponseHeadersPolicyId,
    ).toBeDefined();
  });

  test("creates a strict CSP response headers policy by default and uses it on every dashboard behavior", () => {
    const { dashboardTemplate } = makeStack();

    dashboardTemplate.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
    dashboardTemplate.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          ContentSecurityPolicy: {
            ContentSecurityPolicy:
              strictCsp().headers.securityHeadersBehavior.contentSecurityPolicy
                .contentSecurityPolicy,
            Override: false,
          },
        },
      },
    });
    const [policyId] = Object.keys(
      resourcesOfType(dashboardTemplate, "AWS::CloudFront::ResponseHeadersPolicy"),
    );
    expect(policyId).toMatch(/^DashboardResponseHeadersPolicy/);
    expectPolicyOnBehaviors({ template: dashboardTemplate, policyId: policyId ?? "" });
  });

  test("honors a passed response headers policy instead of creating the default", () => {
    const { dashboardTemplate } = makeStack({ withHeadersPolicy: true });

    dashboardTemplate.resourceCountIs("AWS::CloudFront::ResponseHeadersPolicy", 1);
    const [policyId] = Object.keys(
      resourcesOfType(dashboardTemplate, "AWS::CloudFront::ResponseHeadersPolicy"),
    );
    expect(policyId).toMatch(/^Headers/);
    expectPolicyOnBehaviors({ template: dashboardTemplate, policyId: policyId ?? "" });
  });

  test("gives the dashboard handler read and write actions on the errors table and its env", () => {
    const { template, dashboardTemplate } = makeStack();
    const handlerId = Object.entries(
      resourcesOfType(dashboardTemplate, "AWS::Lambda::Function"),
    ).find(
      ([, fn]) => fn.Properties.Environment?.Variables?.CLIENT_ERRORS_USERS_TABLE != null,
    )?.[0];
    if (handlerId == null) throw new Error("Dashboard handler not found");

    const actions = actionsOnTable(dashboardTemplate, {
      functionId: handlerId,
      tableId: errorsTableId(template),
    });
    for (const action of [
      "dynamodb:GetItem",
      "dynamodb:Query",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
    ]) {
      expect(actions).toContain(action);
    }

    const environment = functionEnvironment(dashboardTemplate, handlerId);
    expect(environment.CLIENT_ERRORS_TABLE_NAME).toBeDefined();
    expect(environment.CLIENT_ERRORS_TTL_DAYS).toBe("90");
    expect(environment.CLIENT_ERRORS_USERS_REVERSE_INDEX).toBe("reverse");
  });

  test("creates the auth events rule", () => {
    const { dashboardTemplate } = makeStack();

    dashboardTemplate.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: Match.objectLike({
        "detail-type": ["EmailCodeAuth", "UnsuccessfulAuth"],
      }),
    });
  });

  test("passes a custom ttlDays to both Lambdas", () => {
    const { template, dashboardTemplate } = makeStack({ ttlDays: 30 });
    const reportEnvironment = functionEnvironment(
      template,
      findFunction(template, "ReporterReportHandler"),
    );
    const dashboardEnvironments = Object.values(
      resourcesOfType(dashboardTemplate, "AWS::Lambda::Function"),
    ).filter((fn) => fn.Properties.Environment?.Variables?.CLIENT_ERRORS_USERS_TABLE != null);

    expect(reportEnvironment.CLIENT_ERRORS_TTL_DAYS).toBe("30");
    expect(dashboardEnvironments).toHaveLength(1);
    expect(dashboardEnvironments[0]?.Properties.Environment.Variables.CLIENT_ERRORS_TTL_DAYS).toBe(
      "30",
    );
  });

  test("keeps the logical ids of the kit-provisioned resources stable", () => {
    const { dashboardTemplate: template } = makeStack();

    const tables = resourcesOfType(template, "AWS::DynamoDB::GlobalTable");
    const usersTable = tables["DashboardUsersTable6BE9CA05"];
    expect(usersTable?.DeletionPolicy).toBe("Retain");
    expect(Object.keys(resourcesOfType(template, "AWS::Lambda::Function"))).toContain(
      "DashboardAuthConsumer934D2353",
    );
    expect(Object.keys(resourcesOfType(template, "AWS::Events::Rule"))).toContain(
      "DashboardAuthEventsRuleDB5F798F",
    );
  });
});

function expectPolicyOnBehaviors(props: { template: Template; policyId: string }): void {
  const [distribution] = Object.values(
    props.template.findResources("AWS::CloudFront::Distribution"),
  );
  const config = distribution?.Properties.DistributionConfig;
  const behaviors = [
    config.DefaultCacheBehavior,
    ...config.CacheBehaviors.filter(
      (behavior: { PathPattern: string }) => behavior.PathPattern !== "/auth/*",
    ),
  ];

  expect(behaviors.length).toBeGreaterThan(1);
  for (const behavior of behaviors) {
    expect(behavior.ResponseHeadersPolicyId).toEqual({ Ref: props.policyId });
  }
}
