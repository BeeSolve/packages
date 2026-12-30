import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

import { CustomResource } from "aws-cdk-lib";
import type { IDistribution } from "aws-cdk-lib/aws-cloudfront";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import type { IBucket } from "aws-cdk-lib/aws-s3";
import { Asset } from "aws-cdk-lib/aws-s3-assets";
import { BucketDeployment, Source } from "aws-cdk-lib/aws-s3-deployment";
import { Construct, type IDependable } from "constructs";

import { bucketDeploymentHandler, grantInvalidation } from "./bucketDeploymentHandler";

export interface StagedBucketDeploymentSource {
  /** Local directory whose files are uploaded. */
  readonly directory: string;
  /** @default "" (bucket root) */
  readonly destinationKeyPrefix?: string;
}

export interface StagedBucketDeploymentProps {
  /**
   * The deployment owns every object under the `destinationKeyPrefix` of its sources (the
   * whole bucket for the default prefix) and deletes objects there that it did not upload.
   */
  readonly destinationBucket: IBucket;
  readonly sources: Array<StagedBucketDeploymentSource>;
  /** Invalidated when the deployment is finalized. */
  readonly distribution?: IDistribution;
  /**
   * Paths of `distribution` to invalidate, for example only the paths served from the bucket when
   * other behaviors of the distribution serve content-addressed files that never go stale.
   *
   * @default ["/*"]
   */
  readonly invalidationPaths?: Array<string>;
  /** @default 1024 */
  readonly memoryLimit?: number;
}

/**
 * Uploads files in two phases so a new version never references a file that is not uploaded
 * yet, and so the previous version keeps working until the next deploy.
 *
 * 1. `upload` adds and overwrites files and never deletes. Make resources that serve the new
 *    version (for example a server-rendering Lambda) depend on it.
 * 2. `finalize` runs after the dependencies passed to `finalizeAfter`. It checks that every file
 *    of the manifest is in the bucket (size, and the MD5 when the ETag is one), deletes files that
 *    are neither in this nor in the previous deployment's manifest, then invalidates the
 *    distribution.
 */
export class StagedBucketDeployment extends Construct {
  readonly upload: Construct;
  readonly finalize: CustomResource;

  constructor(scope: Construct, id: string, props: StagedBucketDeploymentProps) {
    super(scope, id);

    const invalidationPaths = props.invalidationPaths ?? ["/*"];
    if (invalidationPaths.length === 0) {
      throw new Error("invalidationPaths must list at least one path.");
    }

    this.upload = new Construct(this, "Upload");
    const uploads = groupByPrefix(props.sources).map(
      ({ prefix, directories }, index) =>
        new BucketDeployment(this.upload, `Deployment${index}`, {
          destinationBucket: props.destinationBucket,
          destinationKeyPrefix: prefix === "" ? undefined : prefix,
          sources: directories.map((directory) => Source.asset(directory)),
          prune: false,
          memoryLimit: props.memoryLimit ?? 1024,
        }),
    );

    const manifest = new Asset(this, "Manifest", { path: writeManifest(props.sources) });
    const handler = bucketDeploymentHandler(this);
    manifest.grantRead(handler);
    props.destinationBucket.grantRead(handler);
    props.destinationBucket.grantDelete(handler);
    handler.addToRolePolicy(
      new PolicyStatement({
        actions: ["s3:GetEncryptionConfiguration"],
        resources: [props.destinationBucket.bucketArn],
      }),
    );
    const invalidationPolicy =
      props.distribution == null
        ? undefined
        : grantInvalidation({ scope: this, handler, distribution: props.distribution });

    this.finalize = new CustomResource(this, "Finalize", {
      serviceToken: handler.functionArn,
      resourceType: "Custom::BeesolveStagedBucketDeployment",
      properties: {
        Action: "finalizeStaged",
        BucketName: props.destinationBucket.bucketName,
        Prefixes: [...new Set(props.sources.map((source) => source.destinationKeyPrefix ?? ""))],
        ManifestBucket: manifest.s3BucketName,
        ManifestKey: manifest.s3ObjectKey,
        DistributionId: props.distribution?.distributionId,
        InvalidationPaths: props.distribution == null ? undefined : invalidationPaths,
      },
    });
    for (const upload of uploads) this.finalize.node.addDependency(upload);
    if (invalidationPolicy != null) this.finalize.node.addDependency(invalidationPolicy);
  }

  /** Finalizes (deletes old files and invalidates) only after these resources are updated. */
  finalizeAfter(...dependencies: Array<IDependable>): void {
    this.finalize.node.addDependency(...dependencies);
  }
}

function groupByPrefix(
  sources: Array<StagedBucketDeploymentSource>,
): Array<{ readonly prefix: string; readonly directories: Array<string> }> {
  const groups: Record<string, Array<string>> = {};
  for (const source of sources) {
    const prefix = source.destinationKeyPrefix ?? "";
    groups[prefix] = [...(groups[prefix] ?? []), source.directory];
  }

  return Object.entries(groups).map(([prefix, directories]) => ({ prefix, directories }));
}

function writeManifest(sources: Array<StagedBucketDeploymentSource>): string {
  const files: Record<string, { readonly size: number; readonly md5: string }> = {};
  for (const source of sources) {
    for (const path of listFiles(source.directory)) {
      const key = `${source.destinationKeyPrefix ?? ""}${relative(source.directory, path).split(sep).join("/")}`;
      const content = readFileSync(path);
      files[key] = { size: content.length, md5: createHash("md5").update(content).digest("hex") };
    }
  }

  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  const json = JSON.stringify({ files: sorted });
  const directory = join(
    tmpdir(),
    `beesolve-staged-manifest-${createHash("sha256").update(json).digest("hex").slice(0, 16)}`,
  );
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "manifest.json");
  writeFileSync(path, json);

  return path;
}

function listFiles(directory: string): Array<string> {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}
