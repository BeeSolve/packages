import { describe, expect, test } from "bun:test";

import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Source } from "aws-cdk-lib/aws-s3-deployment";

import { StaticWebsite } from "../src/staticWebsite";

const baseProps = {
  domain: undefined,
  source: Source.data("index.html", "<html></html>"),
  contentSecurityPolicy: {},
  mode: { type: "singlePageApplication" } as const,
} satisfies ConstructorParameters<typeof StaticWebsite>[2];

describe("StaticWebsite synthesis", () => {
  function makeWebsite(overrides: Partial<ConstructorParameters<typeof StaticWebsite>[2]> = {}) {
    const app = new App();
    const stack = new Stack(app, "TestStack");
    new StaticWebsite(stack, "Website", {
      ...baseProps,
      ...overrides,
    });
    return Template.fromStack(stack);
  }

  test("creates a CloudFront distribution", () => {
    makeWebsite().resourceCountIs("AWS::CloudFront::Distribution", 1);
  });

  test("creates an S3 bucket", () => {
    const template = makeWebsite();
    expect(Object.keys(template.findResources("AWS::S3::Bucket")).length).toBeGreaterThanOrEqual(1);
  });

  test("enforces HTTPS via viewer protocol policy", () => {
    makeWebsite().hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        DefaultCacheBehavior: {
          ViewerProtocolPolicy: "redirect-to-https",
        },
      },
    });
  });

  test("SPA mode serves /index.html with 200 for missing paths and needs no function", () => {
    const template = makeWebsite();
    template.resourceCountIs("AWS::CloudFront::Function", 0);
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CustomErrorResponses: [
          { ErrorCode: 404, ResponseCode: 200, ResponsePagePath: "/index.html" },
        ],
      },
    });
  });

  test("uses an origin access control and no website endpoint", () => {
    const template = makeWebsite();
    template.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
    const json = JSON.stringify(template.toJSON());
    expect(json).not.toContain("Referer");
    expect(json).not.toContain("WebsiteConfiguration");
    expect(json).not.toContain("CorsConfiguration");
  });

  test("bucket is fully private with SSL enforced", () => {
    makeWebsite().hasResourceProperties("AWS::S3::Bucket", {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });

  test("bucket policy has no public statement and scopes access to the distribution", () => {
    const template = makeWebsite();
    const policies = Object.values(template.findResources("AWS::S3::BucketPolicy"));
    const statements = policies.flatMap((policy) => policy.Properties.PolicyDocument.Statement);
    for (const statement of statements.filter((item) => item.Effect === "Allow")) {
      expect(statement.Principal).not.toEqual({ AWS: "*" });
      expect(statement.Principal).not.toBe("*");
    }
    const listBucket = statements.filter(
      (statement) =>
        [statement.Action].flat().includes("s3:ListBucket") &&
        statement.Principal?.Service === "cloudfront.amazonaws.com",
    );
    expect(listBucket).toHaveLength(1);
    expect(JSON.stringify(listBucket[0].Condition.StringEquals["AWS:SourceArn"])).toContain(
      "distribution/",
    );
    const getObject = statements.filter(
      (statement) =>
        [statement.Action].flat().includes("s3:GetObject") &&
        statement.Principal?.Service === "cloudfront.amazonaws.com",
    );
    expect(getObject).toHaveLength(1);
  });

  test("permissions-policy is set by the response headers policy without a viewer-response function", () => {
    const template = makeWebsite();
    template.hasResourceProperties("AWS::CloudFront::ResponseHeadersPolicy", {
      ResponseHeadersPolicyConfig: {
        CustomHeadersConfig: {
          Items: [
            {
              Header: "permissions-policy",
              Override: false,
              Value: Match.stringLikeRegexp("^accelerometer=\\(\\), camera=\\(\\)"),
            },
          ],
        },
      },
    });
    expect(JSON.stringify(template.toJSON())).not.toContain("viewer-response");
  });

  test("uses a single viewer-request function", () => {
    const template = makeWebsite({ mode: { type: "multiPageApplication" } });
    template.resourceCountIs("AWS::CloudFront::Function", 1);
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        DefaultCacheBehavior: {
          FunctionAssociations: [{ EventType: "viewer-request" }],
        },
      },
    });
  });
});

describe("StaticWebsite viewer-request function", () => {
  type Handler = (event: {
    request: { uri: string; headers: Record<string, { value: string }> };
  }) => Promise<{ uri?: string; statusCode?: number; headers?: Record<string, { value: string }> }>;

  function handlerFor(overrides: Partial<ConstructorParameters<typeof StaticWebsite>[2]>): Handler {
    const stack = new Stack(new App(), "TestStack");
    new StaticWebsite(stack, "Website", { ...baseProps, ...overrides });
    const functions = Object.values(
      Template.fromStack(stack).findResources("AWS::CloudFront::Function"),
    );
    const code: string = functions[0]?.Properties.FunctionCode;
    // oxlint-disable-next-line typescript/no-implied-eval
    const factory: () => Handler = new Function(`${code}\nreturn handler;`) as () => Handler;
    return factory();
  }

  async function rewrite(handler: Handler, uri: string, headers = {}) {
    return handler({ request: { uri, headers } });
  }

  const multiPage = { mode: { type: "multiPageApplication" } } as const;

  test("MPA mode rewrites directories and extensionless paths to index.html", async () => {
    const handler = handlerFor(multiPage);
    expect((await rewrite(handler, "/")).uri).toBe("/index.html");
    expect((await rewrite(handler, "/about/")).uri).toBe("/about/index.html");
    expect((await rewrite(handler, "/about")).uri).toBe("/about/index.html");
    expect((await rewrite(handler, "/assets/app.js")).uri).toBe("/assets/app.js");
    expect((await rewrite(handler, "/a/b.c/")).uri).toBe("/a/b.c/index.html");
    expect((await rewrite(handler, "/a/b.c")).uri).toBe("/a/b.c");
  });

  test("redirects to www before anything else", async () => {
    const handler = handlerFor({
      ...multiPage,
      domain: {
        name: "example.com",
        certificate: "arn:aws:acm:us-east-1:1:certificate/x",
        redirect: "enforceWww",
        createDnsRecords: false,
      },
    });
    const redirected = await rewrite(handler, "/about", { host: { value: "example.com" } });
    expect(redirected.statusCode).toBe(301);
    expect(redirected.headers?.location?.value).toBe("https://www.example.com/about");
    const passed = await rewrite(handler, "/about", { host: { value: "www.example.com" } });
    expect(passed.uri).toBe("/about/index.html");
  });

  test("redirects to non-www", async () => {
    const handler = handlerFor({
      ...multiPage,
      domain: {
        name: "example.com",
        certificate: "arn:aws:acm:us-east-1:1:certificate/x",
        redirect: "enforceNonWww",
        createDnsRecords: false,
      },
    });
    const redirected = await rewrite(handler, "/x", { host: { value: "www.example.com" } });
    expect(redirected.headers?.location?.value).toBe("https://example.com/x");
  });

  test("basic auth protects matching prefixes and composes with the rewrite", async () => {
    const handler = handlerFor({
      ...multiPage,
      basicHttpAuthentication: { username: "u", password: "p", prefixes: ["/admin"] },
    });
    expect((await rewrite(handler, "/admin/")).statusCode).toBe(401);
    expect((await rewrite(handler, "/about")).uri).toBe("/about/index.html");
    const token = `Basic ${Buffer.from("u:p").toString("base64")}`;
    const allowed = await rewrite(handler, "/admin/", { authorization: { value: token } });
    expect(allowed.uri).toBe("/admin/index.html");
  });

  test("redirect, basic auth and rewrite share one function", () => {
    const stack = new Stack(new App(), "TestStack");
    new StaticWebsite(stack, "Website", {
      ...baseProps,
      domain: {
        name: "example.com",
        certificate: "arn:aws:acm:us-east-1:1:certificate/x",
        redirect: "enforceWww",
        createDnsRecords: false,
      },
      basicHttpAuthentication: { username: "u", password: "p" },
    });
    Template.fromStack(stack).resourceCountIs("AWS::CloudFront::Function", 1);
  });
});

type SiteMode = ConstructorParameters<typeof StaticWebsite>[2]["mode"];

describe("StaticWebsite MPA error pages", () => {
  function makeMpaWebsite(mpa: Extract<SiteMode, { type: "multiPageApplication" }>) {
    const app = new App();
    const stack = new Stack(app, "TestStack");
    new StaticWebsite(stack, "Website", {
      ...baseProps,
      mode: mpa,
    });
    return Template.fromStack(stack);
  }

  test("returns a real 404 with the default /404.html page", () => {
    makeMpaWebsite({ type: "multiPageApplication" }).hasResourceProperties(
      "AWS::CloudFront::Distribution",
      {
        DistributionConfig: {
          CustomErrorResponses: [
            {
              ErrorCode: 404,
              ResponseCode: 404,
              ResponsePagePath: "/404.html",
            },
          ],
        },
      },
    );
  });

  test("honours a custom notFoundPath", () => {
    makeMpaWebsite({
      type: "multiPageApplication",
      notFoundPath: "/not-found.html",
    }).hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CustomErrorResponses: [
          {
            ErrorCode: 404,
            ResponseCode: 404,
            ResponsePagePath: "/not-found.html",
          },
        ],
      },
    });
  });

  test("passes S3's native 404 through when customErrorPage is false", () => {
    const template = makeMpaWebsite({
      type: "multiPageApplication",
      customErrorPage: false,
    });
    const distributions = template.findResources("AWS::CloudFront::Distribution");
    for (const distribution of Object.values(distributions)) {
      expect(distribution.Properties.DistributionConfig.CustomErrorResponses).toBeUndefined();
    }
  });
});

describe("StaticWebsite releases", () => {
  function synth(html: string) {
    const app = new App();
    const stack = new Stack(app, "TestStack");
    new StaticWebsite(stack, "Website", { ...baseProps, source: Source.data("index.html", html) });
    const resources: Record<
      string,
      { Type: string; Properties: Record<string, unknown>; DependsOn?: Array<string> }
    > = Template.fromStack(stack).toJSON().Resources;
    const byType = (type: string) => {
      const entry = Object.entries(resources).find(([, resource]) => resource.Type === type);
      if (entry == null) throw new Error(`${type} not found`);
      return entry;
    };

    return {
      distribution: byType("AWS::CloudFront::Distribution"),
      upload: byType("Custom::CDKBucketDeployment"),
      finalize: byType("Custom::BeesolveStaticWebsiteFinalize"),
    };
  }

  const originPathOf = (distribution: { readonly Properties: Record<string, unknown> }) =>
    String(readPath(distribution.Properties, ["DistributionConfig", "Origins", "0", "OriginPath"]));
  const originPath = (html: string) => originPathOf(synth(html).distribution[1]);

  test("uploads the release under its own prefix without pruning or invalidating", () => {
    const { distribution, upload } = synth("<html>a</html>");
    const path = originPathOf(distribution[1]);

    expect(path).toMatch(/^\/releases\/[0-9a-f]{16}$/);
    expect(upload[1].Properties["DestinationBucketKeyPrefix"]).toBe(`${path.slice(1)}/`);
    expect(upload[1].Properties["Prune"]).toBe(false);
    expect(upload[1].Properties["DistributionId"]).toBeUndefined();
  });

  test("switches the origin only after the upload and finalizes after the switch", () => {
    const { distribution, upload, finalize } = synth("<html>a</html>");

    expect(distribution[1].DependsOn).toContain(upload[0]);
    expect(finalize[1].DependsOn).toContain(distribution[0]);
    expect(finalize[1].Properties["Action"]).toBe("finalizeRelease");
  });

  test("uses a new release id only when the content changes", () => {
    expect(originPath("<html>a</html>")).toBe(originPath("<html>a</html>"));
    expect(originPath("<html>a</html>")).not.toBe(originPath("<html>b</html>"));
  });
});

function readPath(value: unknown, path: Array<string>): unknown {
  return path.reduce<unknown>(
    (current, key) =>
      current != null && typeof current === "object" ? Reflect.get(current, key) : undefined,
    value,
  );
}
