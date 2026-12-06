import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { parseScanResultEvent } from "@beesolve/file-storage";

import { createFileStore } from "./api/store.ts";

const store = createFileStore({
  dynamo: DynamoDBDocumentClient.from(new DynamoDBClient(), {
    marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
  }),
  tableName: requiredEnv("TABLE_NAME"),
  byUserIndexName: requiredEnv("BY_USER_INDEX_NAME"),
});

export async function handler(event: unknown): Promise<void> {
  const scan = parseScanResultEvent({ event });
  if (scan == null) return;
  console.log(
    JSON.stringify({
      message: "Upload rejected",
      identifier: scan.identifier,
      threats: scan.threats,
    }),
  );
  await store.markRejected({ identifier: scan.identifier, access: scan.access });
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value == null) throw new Error(`${name} must be set`);
  return value;
}
