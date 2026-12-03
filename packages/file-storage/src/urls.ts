import type { S3Client } from "@aws-sdk/client-s3";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl as getCloudFrontSignedUrl } from "@aws-sdk/cloudfront-signer";
import { getSignedUrl as getS3SignedUrl } from "@aws-sdk/s3-request-presigner";
import { generateUrl } from "@beesolve/image-optimizer";
import type { Mutation, SourceSize } from "@beesolve/image-optimizer";
import * as v from "valibot";

import { maxExpiresInSeconds } from "./expiry";
import { contentDisposition } from "./filename";
import { objectKey, parseIdentifier } from "./identifier";
import type { Prefixes } from "./identifier";
import { accessLevels } from "./types";
import type { Access } from "./types";

const imageExtensions = ["jpg", "jpeg", "png", "webp"];
const defaultPrivateExpiresInSeconds = 3600;
const defaultDownloadExpiresInSeconds = 60;

export interface UrlSettings {
  baseUrl: string;
  prefixes: Prefixes;
}

export interface PublicUrlProps {
  identifier: string;
  mutations?: ReadonlyArray<Mutation> | undefined;
  /**
   * Pixel size of the original after EXIF orientation, for example from `readImageDimensions`.
   * Needed by `rect` chains that resize before they cut.
   */
  source?: SourceSize | undefined;
}

export type SignPrivateUrlProps = v.InferInput<typeof signPrivateSchema>;

export type SignDownloadUrlProps = v.InferInput<typeof signDownloadSchema>;

/** Unsigned CloudFront URL of a public file. Mutations are allowed for jpg, jpeg, png and webp only. */
export function buildPublicUrl(props: PublicUrlProps & UrlSettings): string {
  return buildUrl({ ...props, access: "public" });
}

/** CloudFront signed URL of a private file, exact policy by default, wildcard with `allowAnyMutation`. */
export function buildSignedPrivateUrl(
  props: SignPrivateUrlProps &
    UrlSettings & { cloudFront: { keyPairId: string; privateKey: string } | undefined },
): string {
  const input = v.parse(signPrivateSchema, props);
  if (props.cloudFront == null) {
    throw new Error(
      '"cloudFront" settings (keyPairId and privateKey) are required for private URLs',
    );
  }
  const url = buildUrl({ ...props, access: "private" });
  const dateLessThan = new Date(
    Date.now() + (input.expiresInSeconds ?? defaultPrivateExpiresInSeconds) * 1000,
  );
  if (input.allowAnyMutation !== true) {
    return getCloudFrontSignedUrl({
      url,
      keyPairId: props.cloudFront.keyPairId,
      privateKey: props.cloudFront.privateKey,
      dateLessThan,
    });
  }
  const base = props.baseUrl.replace(/\/+$/, "");
  const resource = `${base}/${props.prefixes.private}/${parseIdentifier(props.identifier)}*`;
  return getCloudFrontSignedUrl({
    url,
    keyPairId: props.cloudFront.keyPairId,
    privateKey: props.cloudFront.privateKey,
    policy: JSON.stringify({
      Statement: [
        {
          Resource: resource,
          Condition: {
            DateLessThan: { "AWS:EpochTime": Math.floor(dateLessThan.getTime() / 1000) },
          },
        },
      ],
    }),
  });
}

/** S3 presigned GET with `Content-Disposition: attachment`, bypasses CloudFront. */
export async function buildDownloadUrl(
  props: SignDownloadUrlProps & {
    s3: S3Client;
    bucketName: string;
    prefixes: Prefixes;
  },
): Promise<string> {
  const input = v.parse(signDownloadSchema, props);
  return getS3SignedUrl(
    props.s3,
    new GetObjectCommand({
      Bucket: props.bucketName,
      Key: objectKey({
        identifier: props.identifier,
        access: input.access,
        prefixes: props.prefixes,
      }),
      ResponseContentDisposition: contentDisposition({ filename: props.filename, inline: false }),
    }),
    { expiresIn: input.expiresInSeconds ?? defaultDownloadExpiresInSeconds },
  );
}

const expiresInSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(1),
  v.maxValue(maxExpiresInSeconds),
);
const mutationsSchema = v.custom<ReadonlyArray<Mutation>>((value) => Array.isArray(value));
const sourceSchema = v.object({
  width: v.pipe(v.number(), v.integer(), v.minValue(1)),
  height: v.pipe(v.number(), v.integer(), v.minValue(1)),
});
const signPrivateSchema = v.object({
  identifier: v.string(),
  /** Optimizer mutations, images only. They are part of the signed URL. */
  mutations: v.optional(mutationsSchema),
  /** Pixel size of the original after EXIF orientation, needed by `rect` chains that resize before they cut. */
  source: v.optional(sourceSchema),
  /** 1 to 604800. @default 3600 */
  expiresInSeconds: v.optional(expiresInSchema),
  /** Signs `{baseUrl}/{privatePrefix}/{identifier}*` so the holder can request any mutation. @default false */
  allowAnyMutation: v.optional(v.boolean()),
});
const signDownloadSchema = v.object({
  identifier: v.string(),
  access: v.picklist(accessLevels),
  /** Name the browser saves the file under. */
  filename: v.string(),
  /** 1 to 604800. @default 60 */
  expiresInSeconds: v.optional(expiresInSchema),
});

function buildUrl(props: PublicUrlProps & UrlSettings & { access: Access }): string {
  const identifier = parseIdentifier(props.identifier);
  const mutations = props.mutations ?? [];
  if (mutations.length > 0 && !isImage(identifier)) {
    throw new Error(
      `Mutations are only supported for ${imageExtensions.join(", ")} files, got "${identifier}"`,
    );
  }
  return generateUrl({
    baseUrl: props.baseUrl,
    assetsPathPrefix: props.prefixes[props.access],
    path: identifier,
    mutations,
    ...(props.source == null ? {} : { source: props.source }),
  });
}

function isImage(identifier: string): boolean {
  return imageExtensions.includes(identifier.slice(identifier.lastIndexOf(".") + 1));
}
