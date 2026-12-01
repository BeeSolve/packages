import type { S3Client } from "@aws-sdk/client-s3";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import * as v from "valibot";

import { assertContentTypeAllowed, matchesContentType, normalizeContentType } from "./contentTypes";
import { maxExpiresInSeconds } from "./expiry";
import { contentDisposition } from "./filename";
import { createIdentifier, objectKey } from "./identifier";
import type { Prefixes } from "./identifier";
import { accessLevels } from "./types";
import type { Access, CreateMultipartUploadResult, MultipartPart } from "./types";

export const minPartSizeBytes: number = 5 * 1024 * 1024;
export const maxPartSizeBytes: number = 5 * 1024 * 1024 * 1024;
export const maxPartCount: number = 10000;

const defaultPartSizeBytes = 8 * 1024 * 1024;
const defaultInitialParts = 10;
const defaultPartExpiresInSeconds = 300;

export interface CreateMultipartUploadProps {
  filename: string;
  contentType: string;
  /** @default "public" */
  access?: Access;
  /** Required, the number of parts is derived from it. */
  size: number;
  /**
   * Lifetime of each part URL in seconds, 1 to 604800. A part must FINISH uploading before its URL
   * expires. Later parts get fresh URLs from `signUploadParts`.
   * @default 300
   */
  expiresInSeconds?: number;
  /** How many part URLs are returned immediately, the rest come from `signUploadParts`. @default 10 */
  initialParts?: number;
  /** At least 5 MiB. Raised automatically so the part count stays at or below 10000. @default 8 MiB */
  partSizeBytes?: number;
}

export interface SignUploadPartsProps {
  identifier: string;
  access: Access;
  uploadId: string;
  size: number;
  partSizeBytes: number;
  partNumbers: Array<number>;
  /** Lifetime of each part URL in seconds, 1 to 604800. @default 300 */
  expiresInSeconds?: number;
}

export interface CompleteMultipartUploadProps {
  identifier: string;
  access: Access;
  uploadId: string;
  parts: Array<{ partNumber: number; etag: string }>;
}

export interface AbortMultipartUploadProps {
  identifier: string;
  access: Access;
  uploadId: string;
}

export interface MultipartApi {
  createMultipartUpload(props: CreateMultipartUploadProps): Promise<CreateMultipartUploadResult>;
  completeMultipartUpload(props: CompleteMultipartUploadProps): Promise<void>;
  abortMultipartUpload(props: AbortMultipartUploadProps): Promise<void>;
  signUploadParts(props: SignUploadPartsProps): Promise<Array<MultipartPart>>;
}

export interface MultipartApiProps {
  s3: S3Client;
  bucketName: string;
  prefixes: Prefixes;
  inlineContentTypes: ReadonlyArray<string>;
  allowedContentTypes?: ReadonlyArray<string> | undefined;
}

export function createMultipartApi(props: MultipartApiProps): MultipartApi {
  const { s3, bucketName, prefixes } = props;

  async function signParts(signProps: {
    identifier: string;
    access: Access;
    uploadId: string;
    size: number;
    partSizeBytes: number;
    partNumbers: Array<number>;
    expiresInSeconds: number;
  }): Promise<Array<MultipartPart>> {
    const partCount = countParts(signProps);
    const key = objectKey({
      identifier: signProps.identifier,
      access: signProps.access,
      prefixes,
    });
    return Promise.all(
      signProps.partNumbers.map(async (partNumber) => {
        if (partNumber > partCount) {
          throw new Error(`Part number ${partNumber} exceeds the part count ${partCount}`);
        }
        const url = await getSignedUrl(
          s3,
          new UploadPartCommand({
            Bucket: bucketName,
            Key: key,
            UploadId: signProps.uploadId,
            PartNumber: partNumber,
          }),
          { expiresIn: signProps.expiresInSeconds },
        );
        const start = (partNumber - 1) * signProps.partSizeBytes;
        const end = Math.min(signProps.size, start + signProps.partSizeBytes);
        return { partNumber, url, start, end };
      }),
    );
  }

  return {
    async createMultipartUpload(uploadProps) {
      const input = v.parse(createSchema, uploadProps);
      const contentType = normalizeContentType(input.contentType);
      assertContentTypeAllowed({ contentType, allowedContentTypes: props.allowedContentTypes });
      const access = input.access ?? "public";
      const identifier = createIdentifier({ contentType, filename: input.filename });
      const partSizeBytes = effectivePartSize({
        size: input.size,
        requested: input.partSizeBytes,
      });
      const partCount = Math.ceil(input.size / partSizeBytes);
      const created = await s3.send(
        new CreateMultipartUploadCommand({
          Bucket: bucketName,
          Key: objectKey({ identifier, access, prefixes }),
          ContentType: contentType,
          ContentDisposition: contentDisposition({
            filename: input.filename,
            inline: matchesContentType({ contentType, patterns: props.inlineContentTypes }),
          }),
        }),
      );
      if (created.UploadId == null) throw new Error("S3 did not return an UploadId");
      const initialCount = Math.min(partCount, input.initialParts ?? defaultInitialParts);
      const parts = await signParts({
        identifier,
        access,
        uploadId: created.UploadId,
        size: input.size,
        partSizeBytes,
        partNumbers: Array.from({ length: initialCount }, (_, index) => index + 1),
        expiresInSeconds: input.expiresInSeconds ?? defaultPartExpiresInSeconds,
      });
      return { identifier, uploadId: created.UploadId, partSizeBytes, partCount, parts };
    },

    async signUploadParts(signProps) {
      const input = v.parse(signSchema, signProps);
      return signParts({
        ...input,
        expiresInSeconds: input.expiresInSeconds ?? defaultPartExpiresInSeconds,
      });
    },

    async completeMultipartUpload(completeProps) {
      const input = v.parse(completeSchema, completeProps);
      const partNumbers = input.parts.map((part) => part.partNumber);
      if (new Set(partNumbers).size !== partNumbers.length) {
        throw new Error("Duplicate part numbers");
      }
      const sorted = [...input.parts].sort((first, second) => first.partNumber - second.partNumber);
      await s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: bucketName,
          Key: objectKey({ identifier: input.identifier, access: input.access, prefixes }),
          UploadId: input.uploadId,
          MultipartUpload: {
            Parts: sorted.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })),
          },
        }),
      );
    },

    async abortMultipartUpload(abortProps) {
      const input = v.parse(abortSchema, abortProps);
      await s3.send(
        new AbortMultipartUploadCommand({
          Bucket: bucketName,
          Key: objectKey({ identifier: input.identifier, access: input.access, prefixes }),
          UploadId: input.uploadId,
        }),
      );
    },
  };
}

/** Part size actually used: `max(requested ?? 8 MiB, 5 MiB, ceil(size / 10000))`. */
export function effectivePartSize(props: { size: number; requested?: number | undefined }): number {
  return Math.max(
    props.requested ?? defaultPartSizeBytes,
    minPartSizeBytes,
    Math.ceil(props.size / maxPartCount),
  );
}

function countParts(props: { size: number; partSizeBytes: number }): number {
  const partCount = Math.ceil(props.size / props.partSizeBytes);
  if (partCount > maxPartCount) {
    throw new Error(`Part count ${partCount} exceeds the maximum of ${maxPartCount}`);
  }
  return partCount;
}

const positiveInteger = v.pipe(v.number(), v.integer(), v.minValue(1));
const expiresSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(1),
  v.maxValue(maxExpiresInSeconds),
);
const partSizeSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(minPartSizeBytes),
  v.maxValue(maxPartSizeBytes),
);
const uploadIdSchema = v.pipe(v.string(), v.minLength(1));
const partNumberSchema = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(maxPartCount));

const createSchema = v.object({
  filename: v.string(),
  contentType: v.string(),
  access: v.optional(v.picklist(accessLevels)),
  size: positiveInteger,
  expiresInSeconds: v.optional(expiresSchema),
  initialParts: v.optional(positiveInteger),
  partSizeBytes: v.optional(partSizeSchema),
});

const signSchema = v.object({
  identifier: v.string(),
  access: v.picklist(accessLevels),
  uploadId: uploadIdSchema,
  size: positiveInteger,
  partSizeBytes: partSizeSchema,
  partNumbers: v.pipe(
    v.array(partNumberSchema),
    v.minLength(1),
    v.check((numbers) => new Set(numbers).size === numbers.length, "Duplicate part numbers"),
  ),
  expiresInSeconds: v.optional(expiresSchema),
});

const completeSchema = v.object({
  identifier: v.string(),
  access: v.picklist(accessLevels),
  uploadId: uploadIdSchema,
  parts: v.pipe(
    v.array(v.object({ partNumber: partNumberSchema, etag: v.pipe(v.string(), v.minLength(1)) })),
    v.minLength(1),
  ),
});

const abortSchema = v.object({
  identifier: v.string(),
  access: v.picklist(accessLevels),
  uploadId: uploadIdSchema,
});
