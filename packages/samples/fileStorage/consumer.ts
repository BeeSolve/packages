import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { parseUploadedEvent } from "@beesolve/file-storage";

import { createFileStore } from "./api/store.ts";

const store = createFileStore({
  dynamo: DynamoDBDocumentClient.from(new DynamoDBClient(), {
    marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
  }),
  tableName: requiredEnv("TABLE_NAME"),
  byUserIndexName: requiredEnv("BY_USER_INDEX_NAME"),
});

export async function handler(event: unknown): Promise<void> {
  const uploaded = parseUploadedEvent({ event });
  if (uploaded == null) return;
  await store.markUploaded({ identifier: uploaded.identifier, access: uploaded.access });
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value == null) throw new Error(`${name} must be set`);
  return value;
}
