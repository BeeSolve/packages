import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { createFileStorage, accessLevels } from "@beesolve/file-storage";
import type { FileStorage } from "@beesolve/file-storage";
import type { Mutation } from "@beesolve/image-optimizer";
import { asLambdaAuthorizedHttpV2Handler } from "@beesolve/lambda-fetch-api";
import * as v from "valibot";

import { getUserId } from "./context.ts";
import { createFileStore } from "./store.ts";
import type { FileRecord } from "./store.ts";

const multipartThresholdBytes = 16 * 1024 * 1024;
const defaultUrlLifetimeSeconds = 300;
const optimizableExtensions = ["jpg", "jpeg", "png", "webp"];

const store = createFileStore({
  dynamo: DynamoDBDocumentClient.from(new DynamoDBClient(), {
    marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
  }),
  tableName: requiredEnv("TABLE_NAME"),
  byUserIndexName: requiredEnv("BY_USER_INDEX_NAME"),
});

let storagePromise: Promise<FileStorage> | undefined;

export const handler = asLambdaAuthorizedHttpV2Handler(handle);

const createUploadBody = v.object({
  filename: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  contentType: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
  size: v.pipe(v.number(), v.integer(), v.minValue(1)),
  access: v.picklist(accessLevels),
  partSizeBytes: v.optional(v.number()),
  initialParts: v.optional(v.number()),
});

const partsBody = v.object({
  partNumbers: v.pipe(v.array(v.pipe(v.number(), v.integer())), v.minLength(1), v.maxLength(100)),
});

const completeBody = v.object({
  parts: v.array(v.object({ partNumber: v.pipe(v.number(), v.integer()), etag: v.string() })),
});

const fileQuery = v.object({
  w: v.optional(
    v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1), v.maxValue(4000)),
  ),
  crop: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d{1,5},\d{1,5},\d{1,5},\d{1,5}$/),
      v.transform((value) => value.split(",").map(Number)),
      v.tuple([
        v.pipe(v.number(), v.minValue(0)),
        v.pipe(v.number(), v.minValue(0)),
        v.pipe(v.number(), v.minValue(1)),
        v.pipe(v.number(), v.minValue(1)),
      ]),
    ),
  ),
  expiresInSeconds: v.optional(
    v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1), v.maxValue(3600)),
  ),
});

async function handle(request: Request): Promise<Response> {
  try {
    const userId = await getUserId();
    if (userId == null) return json({ error: "Unauthorized" }, 401);
    return await route({ request, userId });
  } catch (error) {
    if (error instanceof v.ValiError) return json({ error: "Invalid request" }, 400);
    console.error(error);
    return json({ error: "Internal error" }, 500);
  }
}

async function route(props: { request: Request; userId: string }): Promise<Response> {
  const { request, userId } = props;
  const url = new URL(request.url);
  const segments = url.pathname.split("/").filter((segment) => segment !== "");
  const [, resource, identifier, action] = segments;

  if (resource === "uploads" && identifier == null && request.method === "POST") {
    return createUpload({ body: await request.json(), userId });
  }
  if (resource === "uploads" && identifier != null && request.method === "POST") {
    if (action === "parts") return signParts({ identifier, userId, body: await request.json() });
    if (action === "complete") return complete({ identifier, userId, body: await request.json() });
    return json({ error: "Not found" }, 404);
  }
  if (resource === "files" && request.method === "GET") {
    if (identifier == null) return listFiles(userId);
    const record = await store.getOwned({ identifier, userId });
    if (record == null) return json({ error: "Not found" }, 404);
    if (action === "status") return json({ status: record.status });
    if (action === "scan") return scan(record);
    if (action === "download") return download(record);
    if (action == null) {
      return fileUrl({ record, query: v.parse(fileQuery, Object.fromEntries(url.searchParams)) });
    }
  }
  return json({ error: "Not found" }, 404);
}

async function createUpload(props: { body: unknown; userId: string }): Promise<Response> {
  const input = v.parse(createUploadBody, props.body);
  const storage = await getStorage();
  const createdAt = new Date().toISOString();
  const base = {
    userId: props.userId,
    access: input.access,
    filename: input.filename,
    contentType: input.contentType,
    size: input.size,
    status: "pending",
    createdAt,
  } as const;

  if (input.size < multipartThresholdBytes) {
    const created = await storage.createUpload({
      filename: input.filename,
      contentType: input.contentType,
      access: input.access,
      size: input.size,
    });
    await store.create({ ...base, pk: created.identifier });
    return json({
      mode: "single",
      identifier: created.identifier,
      uploadRequest: created.uploadRequest,
    });
  }

  const upload = await storage.createMultipartUpload({
    filename: input.filename,
    contentType: input.contentType,
    access: input.access,
    size: input.size,
    partSizeBytes: input.partSizeBytes,
    initialParts: input.initialParts,
  });
  await store.create({
    ...base,
    pk: upload.identifier,
    multipart: {
      uploadId: upload.uploadId,
      partSizeBytes: upload.partSizeBytes,
      partCount: upload.partCount,
    },
  });
  return json({ mode: "multipart", identifier: upload.identifier, upload });
}

async function signParts(props: {
  identifier: string;
  userId: string;
  body: unknown;
}): Promise<Response> {
  const input = v.parse(partsBody, props.body);
  const record = await store.getOwned({ identifier: props.identifier, userId: props.userId });
  if (record?.multipart == null) return json({ error: "Not found" }, 404);
  const storage = await getStorage();
  const parts = await storage.signUploadParts({
    identifier: props.identifier,
    access: record.access,
    uploadId: record.multipart.uploadId,
    size: record.size,
    partSizeBytes: record.multipart.partSizeBytes,
    partNumbers: input.partNumbers,
  });
  return json({ parts });
}

async function complete(props: {
  identifier: string;
  userId: string;
  body: unknown;
}): Promise<Response> {
  const input = v.parse(completeBody, props.body);
  const record = await store.getOwned({ identifier: props.identifier, userId: props.userId });
  if (record?.multipart == null) return json({ error: "Not found" }, 404);
  const storage = await getStorage();
  await storage.completeMultipartUpload({
    identifier: props.identifier,
    access: record.access,
    uploadId: record.multipart.uploadId,
    parts: input.parts,
  });
  return json({ ok: true });
}

async function listFiles(userId: string): Promise<Response> {
  const records = await store.listOwned(userId);
  return json({
    files: records.map((record) => ({
      identifier: record.pk,
      access: record.access,
      filename: record.filename,
      contentType: record.contentType,
      size: record.size,
      status: record.status,
      createdAt: record.createdAt,
      width: record.width,
      height: record.height,
      optimizable: isOptimizable(record),
    })),
  });
}

async function fileUrl(props: {
  record: FileRecord;
  query: v.InferOutput<typeof fileQuery>;
}): Promise<Response> {
  const { record, query } = props;
  const storage = await getStorage();
  const mutations = isOptimizable(record) ? buildMutations(query) : undefined;
  if (mutations != null && query.crop != null && record.width == null) {
    return json({ error: "Dimensions are not known yet" }, 409);
  }
  const source =
    record.width == null || record.height == null
      ? undefined
      : { width: record.width, height: record.height };
  if (record.access === "public") {
    return json({
      url: storage.publicUrl({ identifier: record.pk, mutations, source }),
      expiresAt: null,
    });
  }
  const expiresInSeconds = query.expiresInSeconds ?? defaultUrlLifetimeSeconds;
  return json({
    url: storage.signPrivateUrl({ identifier: record.pk, mutations, source, expiresInSeconds }),
    expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
  });
}

function buildMutations(query: v.InferOutput<typeof fileQuery>): Array<Mutation> | undefined {
  const mutations: Array<Mutation> = [];
  if (query.w != null) mutations.push({ type: "fitWidth", width: query.w, enlarge: false });
  if (query.crop != null) {
    const [x, y, width, height] = query.crop;
    mutations.push({ type: "rect", x, y, width, height });
  }
  return mutations.length === 0 ? undefined : mutations;
}

async function scan(record: FileRecord): Promise<Response> {
  const storage = await getStorage();
  const scanStatus = await storage.status({ identifier: record.pk, access: record.access });
  return json({ scan: scanStatus });
}

async function download(record: FileRecord): Promise<Response> {
  const storage = await getStorage();
  const url = await storage.signDownloadUrl({
    identifier: record.pk,
    access: record.access,
    filename: record.filename,
  });
  return json({ url });
}

function isOptimizable(record: FileRecord): boolean {
  const extension = record.pk.slice(record.pk.lastIndexOf(".") + 1);
  return optimizableExtensions.includes(extension);
}

function getStorage(): Promise<FileStorage> {
  storagePromise ??= createStorage();
  return storagePromise;
}

async function createStorage(): Promise<FileStorage> {
  const secret = await new SecretsManagerClient().send(
    new GetSecretValueCommand({ SecretId: requiredEnv("PRIVATE_KEY_SECRET_ARN") }),
  );
  if (secret.SecretString == null) throw new Error("The private key secret has no value");
  return createFileStorage({
    s3: new S3Client(),
    bucketName: requiredEnv("BUCKET_NAME"),
    baseUrl: requiredEnv("BASE_URL"),
    malwareScan: process.env.MALWARE_SCAN === "true",
    cloudFront: { keyPairId: requiredEnv("KEY_PAIR_ID"), privateKey: secret.SecretString },
  });
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value == null) throw new Error(`${name} must be set`);
  return value;
}
