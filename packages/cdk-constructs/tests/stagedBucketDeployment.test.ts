import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { Distribution } from "aws-cdk-lib/aws-cloudfront";
import { FunctionUrlOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { Bucket } from "aws-cdk-lib/aws-s3";

import { StagedBucketDeployment } from "../src/stagedBucketDeployment";

type Resources = Record<
  string,
  { Type: string; Properties: Record<string, unknown>; DependsOn?: Array<string> }
>;

function md5(content: string): string {
  return createHash("md5").update(content).digest("hex");
}

function makeDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "staged-deployment-"));
  mkdirSync(join(directory, "_app", "immutable"), { recursive: true });
  writeFileSync(join(directory, "_app", "immutable", "app.abc.js"), "console.log(1)");
  writeFileSync(join(directory, "favicon.png"), "png");

  return directory;
}

function synth(props: { readonly invalidationPaths?: Array<string> } = {}) {
  const app = new App();
  const stack = new Stack(app, "Test");
  const bucket = new Bucket(stack, "Assets");
  const server = new Function(stack, "Server", {
    runtime: Runtime.NODEJS_24_X,
    handler: "index.handler",
    code: Code.fromInline("export const handler = () => {}"),
  });
  const distribution = new Distribution(stack, "Distribution", {
    defaultBehavior: { origin: new FunctionUrlOrigin(server.addFunctionUrl()) },
  });
  const deployment = new StagedBucketDeployment(stack, "Staged", {
    destinationBucket: bucket,
    sources: [{ directory: makeDirectory() }],
    distribution,
    invalidationPaths: props.invalidationPaths,
  });
  server.node.addDependency(deployment.upload);
  deployment.finalizeAfter(server, distribution);

  const resources: Resources = Template.fromStack(stack).toJSON().Resources;
  const outDir = app.synth().directory;

  return { resources, outDir };
}

function findOne(resources: Resources, predicate: (id: string, type: string) => boolean) {
  const entry = Object.entries(resources).find(([id, resource]) => predicate(id, resource.Type));
  if (entry == null) throw new Error("resource not found");

  return entry;
}

describe("StagedBucketDeployment", () => {
  test("uploads without pruning and without invalidating", () => {
    const { resources } = synth();
    const [, upload] = findOne(resources, (_, type) => type === "Custom::CDKBucketDeployment");

    expect(upload.Properties["Prune"]).toBe(false);
    expect(upload.Properties["DistributionId"]).toBeUndefined();
  });

  test("updates the server after the upload and finalizes after server and distribution", () => {
    const { resources } = synth();
    const [uploadId] = findOne(resources, (_, type) => type === "Custom::CDKBucketDeployment");
    const [serverId, server] = findOne(
      resources,
      (id, type) => type === "AWS::Lambda::Function" && id.startsWith("Server"),
    );
    const [distributionId] = findOne(
      resources,
      (_, type) => type === "AWS::CloudFront::Distribution",
    );
    const [, finalize] = findOne(
      resources,
      (_, type) => type === "Custom::BeesolveStagedBucketDeployment",
    );

    expect(server.DependsOn).toContain(uploadId);
    expect(finalize.DependsOn).toEqual(
      expect.arrayContaining([uploadId, serverId, distributionId]),
    );
    expect(finalize.Properties["Action"]).toBe("finalizeStaged");
    expect(finalize.Properties["Prefixes"]).toEqual([""]);
  });

  test("invalidates the whole distribution by default and only the given paths on request", () => {
    const finalizeOf = (resources: Resources) =>
      findOne(resources, (_, type) => type === "Custom::BeesolveStagedBucketDeployment")[1];

    expect(finalizeOf(synth().resources).Properties["InvalidationPaths"]).toEqual(["/*"]);
    expect(
      finalizeOf(synth({ invalidationPaths: ["/app.css", "/images/*"] }).resources).Properties[
        "InvalidationPaths"
      ],
    ).toEqual(["/app.css", "/images/*"]);
  });

  test("rejects an empty list of invalidation paths", () => {
    expect(() => synth({ invalidationPaths: [] })).toThrow("at least one path");
  });

  test("writes a manifest with the size and MD5 of every file", () => {
    const { resources, outDir } = synth();
    const [, finalize] = findOne(
      resources,
      (_, type) => type === "Custom::BeesolveStagedBucketDeployment",
    );
    const manifestKey = String(finalize.Properties["ManifestKey"]);
    const manifest = JSON.parse(
      readFileSync(join(outDir, `asset.${manifestKey.replace(/\.json$/, "")}.json`), "utf8"),
    );

    expect(manifest).toEqual({
      files: {
        "_app/immutable/app.abc.js": { size: 14, md5: md5("console.log(1)") },
        "favicon.png": { size: 3, md5: md5("png") },
      },
    });
  });
});
