import { GetObjectCommand } from "@aws-sdk/client-s3";
import type { S3Client } from "@aws-sdk/client-s3";
import * as v from "valibot";

import { objectKey } from "./identifier";
import type { Prefixes } from "./identifier";
import { inspectImageHeader } from "./imageDimensions";
import type { ImageDimensions } from "./imageDimensions";
import { accessLevels } from "./types";

export type ReadImageDimensionsProps = v.InferInput<typeof readImageDimensionsSchema>;

export async function readImageDimensions(
  props: ReadImageDimensionsProps & { s3: S3Client; bucketName: string; prefixes: Prefixes },
): Promise<ImageDimensions | undefined> {
  const input = v.parse(readImageDimensionsSchema, props);
  const key = objectKey({
    identifier: input.identifier,
    access: input.access,
    prefixes: props.prefixes,
  });
  for (const rangeBytes of rangeSizes) {
    const bytes = await readRange({ ...props, key, rangeBytes });
    const result = inspectImageHeader(bytes);
    if (result.kind === "dimensions") return result.dimensions;
    if (result.kind === "unsupported") return undefined;
    if (bytes.length < rangeBytes) return undefined;
  }
  return undefined;
}

const rangeSizes = [64 * 1024, 256 * 1024, 1024 * 1024];

const readImageDimensionsSchema = v.object({
  /** Identifier returned by `createUpload` or `createMultipartUpload`. */
  identifier: v.string(),
  access: v.picklist(accessLevels),
});

async function readRange(props: {
  s3: S3Client;
  bucketName: string;
  key: string;
  rangeBytes: number;
}): Promise<Uint8Array> {
  try {
    const response = await props.s3.send(
      new GetObjectCommand({
        Bucket: props.bucketName,
        Key: props.key,
        Range: `bytes=0-${props.rangeBytes - 1}`,
      }),
    );
    if (response.Body == null) return new Uint8Array();
    return await response.Body.transformToByteArray();
  } catch (error) {
    if (errorName(error) === "NoSuchKey") {
      throw new Error(`File not found: ${props.key}`, { cause: error });
    }
    if (errorName(error) === "InvalidRange") return new Uint8Array();
    throw error;
  }
}

function errorName(error: unknown): string | undefined {
  if (error instanceof Error) return error.name;
  return undefined;
}
