import { HeadObjectCommand } from "@aws-sdk/client-s3";
import type { S3Client } from "@aws-sdk/client-s3";
import * as v from "valibot";

import { objectKey, quarantineKey, rejectedKey } from "./identifier";
import type { Prefixes } from "./identifier";
import { isNotFound } from "./s3Errors";
import { accessLevels } from "./types";

export const fileStatuses = ["clean", "pending", "rejected", "unknown"] as const;

export type FileStatus = (typeof fileStatuses)[number];

export type FileStatusProps = v.InferInput<typeof fileStatusSchema>;

export async function readFileStatus(
  props: FileStatusProps & { s3: S3Client; bucketName: string; prefixes: Prefixes },
): Promise<FileStatus> {
  const input = v.parse(fileStatusSchema, props);
  const locations: ReadonlyArray<{ status: FileStatus; key: string }> = [
    { status: "clean", key: objectKey({ ...input, prefixes: props.prefixes }) },
    { status: "pending", key: quarantineKey(input) },
    { status: "rejected", key: rejectedKey(input) },
  ];
  for (const location of locations) {
    if (await exists({ ...props, key: location.key })) return location.status;
  }
  return "unknown";
}

const fileStatusSchema = v.object({
  /** Identifier returned by `createUpload` or `createMultipartUpload`. */
  identifier: v.string(),
  access: v.picklist(accessLevels),
});

async function exists(props: { s3: S3Client; bucketName: string; key: string }): Promise<boolean> {
  try {
    await props.s3.send(new HeadObjectCommand({ Bucket: props.bucketName, Key: props.key }));
    return true;
  } catch (error) {
    if (isNotFound(error)) return false;
    throw error;
  }
}
