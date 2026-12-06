import type { S3Client } from "@aws-sdk/client-s3";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import * as v from "valibot";

import {
  assertContentTypeAllowed,
  defaultInlineContentTypes,
  matchesContentType,
  normalizeContentType,
} from "./contentTypes";
import { defaultUploadExpiry, maxExpiresInSeconds } from "./expiry";
import { contentDisposition } from "./filename";
import { createIdentifier, defaultPrefixes, uploadKey } from "./identifier";
import type { Prefixes } from "./identifier";
import type { ImageDimensions } from "./imageDimensions";
import { createMultipartApi } from "./multipart";
import type { MultipartApi } from "./multipart";
import { readImageDimensions } from "./readImageDimensions";
import type { ReadImageDimensionsProps } from "./readImageDimensions";
import { readFileStatus } from "./status";
import type { FileStatus, FileStatusProps } from "./status";
import { accessLevels } from "./types";
import type { UploadRequest } from "./types";
import { buildDownloadUrl, buildPublicUrl, buildSignedPrivateUrl } from "./urls";
import type { PublicUrlProps, SignDownloadUrlProps, SignPrivateUrlProps } from "./urls";

/** Server-side SDK over injected clients. Reads no environment variables. */
export function createFileStorage(props: FileStorageProps): FileStorage {
  const prefixes = props.prefixes ?? defaultPrefixes;
  const inlineContentTypes = props.inlineContentTypes ?? defaultInlineContentTypes;
  const malwareScan = props.malwareScan === true;

  return {
    ...createMultipartApi({
      s3: props.s3,
      bucketName: props.bucketName,
      prefixes,
      inlineContentTypes,
      allowedContentTypes: props.allowedContentTypes,
      malwareScan,
    }),
    async createUpload(uploadProps) {
      const input = v.parse(createUploadSchema, uploadProps);
      const contentType = normalizeContentType(input.contentType);
      assertContentTypeAllowed({
        contentType,
        allowedContentTypes: props.allowedContentTypes,
      });
      const access = input.access ?? "public";
      const identifier = createIdentifier({ contentType, filename: input.filename });
      const disposition = contentDisposition({
        filename: input.filename,
        inline: matchesContentType({ contentType, patterns: inlineContentTypes }),
      });
      const url = await getSignedUrl(
        props.s3,
        new PutObjectCommand({
          Bucket: props.bucketName,
          Key: uploadKey({ identifier, access, prefixes, malwareScan }),
          ContentType: contentType,
          ContentDisposition: disposition,
          ContentLength: input.size,
        }),
        {
          expiresIn: input.expiresInSeconds ?? defaultUploadExpiry({ size: input.size }),
          signableHeaders: new Set(["content-type"]),
        },
      );
      return {
        identifier,
        uploadRequest: {
          url,
          httpMethod: "PUT",
          headers: { "Content-Type": contentType, "Content-Disposition": disposition },
        },
      };
    },
    readImageDimensions(readProps) {
      return readImageDimensions({
        ...readProps,
        s3: props.s3,
        bucketName: props.bucketName,
        prefixes,
      });
    },
    status(statusProps) {
      return readFileStatus({
        ...statusProps,
        s3: props.s3,
        bucketName: props.bucketName,
        prefixes,
      });
    },
    publicUrl(urlProps) {
      return buildPublicUrl({ ...urlProps, baseUrl: props.baseUrl, prefixes });
    },
    signPrivateUrl(urlProps) {
      return buildSignedPrivateUrl({
        ...urlProps,
        baseUrl: props.baseUrl,
        prefixes,
        cloudFront: props.cloudFront,
      });
    },
    signDownloadUrl(urlProps) {
      return buildDownloadUrl({
        ...urlProps,
        s3: props.s3,
        bucketName: props.bucketName,
        prefixes,
      });
    },
  };
}

export interface FileStorageProps {
  s3: S3Client;
  bucketName: string;
  /** Origin of the distribution, for example `https://xyz.cloudfront.net`. */
  baseUrl: string;
  /** Prefix the optimizer is routed under for each access level. @default { public: "public", private: "private" } */
  prefixes?: Prefixes;
  /** Needed for private URLs only. */
  cloudFront?: { keyPairId: string; privateKey: string };
  /** Content types served `inline`, everything else is stored with `attachment`. Entries are exact or `type/*`. */
  inlineContentTypes?: ReadonlyArray<string>;
  /** Restrict uploads to these types (exact or `type/*`). @default undefined, any type */
  allowedContentTypes?: ReadonlyArray<string>;
  /**
   * Must match the `malwareScan` prop of the `FileStorage` construct. Uploads are signed for
   * `quarantine/{access}/{identifier}` and the construct moves clean files to `{access}/{identifier}`.
   * @default false
   */
  malwareScan?: boolean;
}

export type CreateUploadProps = v.InferInput<typeof createUploadSchema>;

export interface CreateUploadResult {
  identifier: string;
  uploadRequest: UploadRequest;
}

export interface FileStorage extends MultipartApi {
  /** Presigned single PUT. The uploader must send exactly `uploadRequest.headers`. */
  createUpload(props: CreateUploadProps): Promise<CreateUploadResult>;
  /**
   * Pixel size of an uploaded JPEG, PNG, WebP or GIF, read from the first bytes with ranged
   * `GetObject` requests (64 KiB, then 256 KiB, then 1 MiB). JPEG sizes are after EXIF orientation,
   * which is what the optimizer expects as `source`. Returns `undefined` for other files and
   * unreadable headers, throws when the object does not exist. Writes nothing to S3.
   */
  readImageDimensions(props: ReadImageDimensionsProps): Promise<ImageDimensions | undefined>;
  /**
   * Where a file is: `clean` (in its final prefix, also every file of a bucket without the scanner),
   * `pending` (waiting in `quarantine/`), `rejected` (kept in `rejected/`) or `unknown`. At most
   * three `HeadObject` requests, no table. The caller needs `s3:GetObject` and `s3:ListBucket`,
   * without list S3 answers 403 for a missing key and the call throws.
   */
  status(props: FileStatusProps): Promise<FileStatus>;
  /** Unsigned CloudFront URL, with optimizer mutations for images (jpg, jpeg, png, webp). */
  publicUrl(props: PublicUrlProps): string;
  /**
   * CloudFront signed URL for a private file, mutations allowed for images. By default the policy
   * covers exactly the returned URL, `allowAnyMutation: true` signs `.../{privatePrefix}/{identifier}*`.
   */
  signPrivateUrl(props: SignPrivateUrlProps): string;
  /** S3 presigned GET with `Content-Disposition: attachment`, bypasses CloudFront, any file type. */
  signDownloadUrl(props: SignDownloadUrlProps): Promise<string>;
}

const createUploadSchema = v.object({
  filename: v.string(),
  contentType: v.string(),
  /** @default "public" */
  access: v.optional(v.picklist(accessLevels)),
  /**
   * Lifetime of the URL in seconds, 1 to 604800. The upload must FINISH before the URL expires, and
   * the URL is also invalid once the signing credentials expire (temporary credentials).
   * @default derived from `size` (1 MiB/s assumed, minimum 60, maximum 604800), 3600 when `size` is not set
   */
  expiresInSeconds: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(maxExpiresInSeconds)),
  ),
  /** When set, `Content-Length` is signed and the upload must have exactly this size. */
  size: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
});
