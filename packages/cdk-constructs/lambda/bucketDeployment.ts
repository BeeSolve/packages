import {
  CloudFrontClient,
  CreateInvalidationCommand,
  waitUntilInvalidationCompleted,
} from "@aws-sdk/client-cloudfront";
import {
  DeleteObjectsCommand,
  GetBucketEncryptionCommand,
  GetObjectCommand,
  paginateListObjectsV2,
  S3Client,
} from "@aws-sdk/client-s3";
import { assertUnreachable } from "@beesolve/helpers";
import * as v from "valibot";

import {
  type ListedObject,
  type Manifest,
  manifestProblems,
  releaseKeysToDelete,
  stagedKeysToDelete,
} from "./bucketDeploymentPlan";

const s3 = new S3Client({});
const cloudFront = new CloudFrontClient({});

const deleteBatchSize = 1000;
const invalidationMaxWaitSeconds = 600;

const finalizeReleaseSchema = v.object({
  Action: v.literal("finalizeRelease"),
  BucketName: v.string(),
  ReleasesPrefix: v.string(),
  ReleaseId: v.string(),
  DistributionId: v.string(),
});

const finalizeStagedSchema = v.object({
  Action: v.literal("finalizeStaged"),
  BucketName: v.string(),
  Prefixes: v.array(v.string()),
  ManifestBucket: v.string(),
  ManifestKey: v.string(),
  DistributionId: v.optional(v.string()),
  InvalidationPaths: v.optional(v.array(v.string()), ["/*"]),
});

const propertiesSchema = v.variant("Action", [finalizeReleaseSchema, finalizeStagedSchema]);

const eventSchema = v.object({
  RequestType: v.picklist(["Create", "Update", "Delete"]),
  ResponseURL: v.string(),
  StackId: v.string(),
  RequestId: v.string(),
  LogicalResourceId: v.string(),
  PhysicalResourceId: v.optional(v.string()),
  ResourceProperties: v.looseObject({}),
  OldResourceProperties: v.optional(v.looseObject({})),
});

const manifestSchema = v.object({
  files: v.record(v.string(), v.object({ size: v.number(), md5: v.string() })),
});

type Event = v.InferOutput<typeof eventSchema>;

export async function handler(rawEvent: unknown): Promise<void> {
  const event = v.parse(eventSchema, rawEvent);
  const physicalResourceId = event.PhysicalResourceId ?? event.LogicalResourceId;

  try {
    await handle(event);
    await respond({ event, physicalResourceId, status: "SUCCESS" });
  } catch (error) {
    console.error(error);
    const reason = error instanceof Error ? error.message : "Unknown error";
    await respond({ event, physicalResourceId, status: "FAILED", reason });
  }
}

async function handle(event: Event): Promise<void> {
  const properties = v.parse(propertiesSchema, event.ResourceProperties);
  if (event.RequestType === "Delete") return;

  if (properties.Action === "finalizeRelease") {
    await invalidate({ distributionId: properties.DistributionId, paths: ["/*"] });
    if (event.RequestType === "Update") {
      const previous = v.parse(finalizeReleaseSchema, event.OldResourceProperties);
      const objects = await listKeys({ bucketName: properties.BucketName, prefix: "" });
      await deleteKeys({
        bucketName: properties.BucketName,
        keys: releaseKeysToDelete({
          keys: objects.map(({ key }) => key),
          releasesPrefix: properties.ReleasesPrefix,
          keepReleaseIds: [properties.ReleaseId, previous.ReleaseId],
        }),
      });
    }

    return;
  }

  if (properties.Action === "finalizeStaged") {
    const manifest = await readManifest({
      bucketName: properties.ManifestBucket,
      key: properties.ManifestKey,
    });
    const objects = await listManagedKeys({
      bucketName: properties.BucketName,
      prefixes: properties.Prefixes,
    });
    await verifyUpload({ bucketName: properties.BucketName, manifest, objects });

    if (event.RequestType === "Update") {
      const previous = await readPreviousManifest(event.OldResourceProperties);
      if (previous == null) {
        console.warn("Previous manifest is not readable, no files are deleted.");
      } else {
        await deleteKeys({
          bucketName: properties.BucketName,
          keys: stagedKeysToDelete({ objects, current: manifest, previous }),
        });
      }
    }

    if (properties.DistributionId != null) {
      await invalidate({
        distributionId: properties.DistributionId,
        paths: properties.InvalidationPaths,
      });
    }

    return;
  }

  assertUnreachable(properties);
}

async function listKeys(props: {
  readonly bucketName: string;
  readonly prefix: string;
}): Promise<Array<ListedObject>> {
  const objects: Array<ListedObject> = [];
  for await (const page of paginateListObjectsV2(
    { client: s3 },
    { Bucket: props.bucketName, Prefix: props.prefix },
  )) {
    for (const object of page.Contents ?? []) {
      if (object.Key == null) continue;
      objects.push({
        key: object.Key,
        size: object.Size ?? 0,
        etag: (object.ETag ?? "").replaceAll('"', ""),
      });
    }
  }

  return objects;
}

async function listManagedKeys(props: {
  readonly bucketName: string;
  readonly prefixes: Array<string>;
}): Promise<Array<ListedObject>> {
  const prefixes = props.prefixes.includes("") ? [""] : [...new Set(props.prefixes)];
  const byKey: Record<string, ListedObject> = {};
  for (const prefix of prefixes) {
    for (const object of await listKeys({ bucketName: props.bucketName, prefix })) {
      byKey[object.key] = object;
    }
  }

  return Object.values(byKey);
}

async function verifyUpload(props: {
  readonly bucketName: string;
  readonly manifest: Manifest;
  readonly objects: Array<ListedObject>;
}): Promise<void> {
  const problems = manifestProblems({
    manifest: props.manifest,
    objects: props.objects,
    etagIsMd5: await isEtagMd5(props.bucketName),
  });
  if (problems.length > 0) {
    throw new Error(
      `Uploaded files do not match the manifest, nothing was deleted: ${problems.slice(0, 20).join("; ")}`,
    );
  }
}

async function isEtagMd5(bucketName: string): Promise<boolean> {
  const { ServerSideEncryptionConfiguration } = await s3.send(
    new GetBucketEncryptionCommand({ Bucket: bucketName }),
  );
  const algorithms = (ServerSideEncryptionConfiguration?.Rules ?? []).map(
    (rule) => rule.ApplyServerSideEncryptionByDefault?.SSEAlgorithm,
  );

  return algorithms.every((algorithm) => algorithm == null || algorithm === "AES256");
}

async function deleteKeys(props: {
  readonly bucketName: string;
  readonly keys: Array<string>;
}): Promise<void> {
  for (let start = 0; start < props.keys.length; start += deleteBatchSize) {
    const batch = props.keys.slice(start, start + deleteBatchSize);
    const { Errors } = await s3.send(
      new DeleteObjectsCommand({
        Bucket: props.bucketName,
        Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
      }),
    );
    if (Errors != null && Errors.length > 0) {
      throw new Error(
        `Could not delete ${Errors.length} objects: ${Errors.map((entry) => `${entry.Key} (${entry.Code})`).join(", ")}`,
      );
    }
  }
  console.info(`Deleted ${props.keys.length} objects from ${props.bucketName}.`);
}

async function readManifest(props: {
  readonly bucketName: string;
  readonly key: string;
}): Promise<Manifest> {
  const { Body } = await s3.send(
    new GetObjectCommand({ Bucket: props.bucketName, Key: props.key }),
  );
  if (Body == null) throw new Error(`Manifest ${props.key} is empty.`);

  return v.parse(manifestSchema, JSON.parse(await Body.transformToString()));
}

async function readPreviousManifest(oldProperties: unknown): Promise<Manifest | null> {
  const parsed = v.safeParse(finalizeStagedSchema, oldProperties);
  if (!parsed.success) return null;

  return readManifest({
    bucketName: parsed.output.ManifestBucket,
    key: parsed.output.ManifestKey,
  }).catch((error: unknown) => {
    console.warn(error);
    return null;
  });
}

async function invalidate(props: {
  readonly distributionId: string;
  readonly paths: Array<string>;
}): Promise<void> {
  const { Invalidation } = await cloudFront.send(
    new CreateInvalidationCommand({
      DistributionId: props.distributionId,
      InvalidationBatch: {
        CallerReference: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        Paths: { Quantity: props.paths.length, Items: props.paths },
      },
    }),
  );
  if (Invalidation?.Id == null) throw new Error("CloudFront returned no invalidation id.");

  await waitUntilInvalidationCompleted(
    { client: cloudFront, maxWaitTime: invalidationMaxWaitSeconds },
    { DistributionId: props.distributionId, Id: Invalidation.Id },
  );
}

async function respond(props: {
  readonly event: Event;
  readonly physicalResourceId: string;
  readonly status: "SUCCESS" | "FAILED";
  readonly reason?: string;
}): Promise<void> {
  const body = JSON.stringify({
    Status: props.status,
    Reason: (props.reason ?? "See CloudWatch logs.").slice(0, 1000),
    PhysicalResourceId: props.physicalResourceId,
    StackId: props.event.StackId,
    RequestId: props.event.RequestId,
    LogicalResourceId: props.event.LogicalResourceId,
  });
  const response = await fetch(props.event.ResponseURL, {
    method: "PUT",
    headers: { "content-type": "", "content-length": String(Buffer.byteLength(body)) },
    body,
  });
  if (!response.ok) {
    throw new Error(`Could not send the CloudFormation response: ${response.status}`);
  }
}
