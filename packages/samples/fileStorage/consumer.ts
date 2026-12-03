import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { createFileStorage, parseUploadedEvent } from "@beesolve/file-storage";

import { createFileStore } from "./api/store.ts";

const store = createFileStore({
  dynamo: DynamoDBDocumentClient.from(new DynamoDBClient(), {
    marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
  }),
  tableName: requiredEnv("TABLE_NAME"),
  byUserIndexName: requiredEnv("BY_USER_INDEX_NAME"),
});
const storage = createFileStorage({
  s3: new S3Client(),
  bucketName: requiredEnv("BUCKET_NAME"),
  baseUrl: requiredEnv("BASE_URL"),
});

export async function handler(event: unknown): Promise<void> {
  const uploaded = parseUploadedEvent({ event });
  if (uploaded == null) return;
  await store.markUploaded({ identifier: uploaded.identifier, access: uploaded.access });
  const dimensions = await storage.readImageDimensions({
    identifier: uploaded.identifier,
    access: uploaded.access,
  });
  if (dimensions == null) return;
  await store.setDimensions({ identifier: uploaded.identifier, ...dimensions });
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value == null) throw new Error(`${name} must be set`);
  return value;
}
