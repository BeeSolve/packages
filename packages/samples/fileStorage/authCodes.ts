import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { isEmailCodeAuth } from "@beesolve/auth-service/events";

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient(), {
  marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
});
const tableName = requiredEnv("DEV_CODES_TABLE_NAME");

export async function handler(event: unknown): Promise<void> {
  if (!isEmailCodeAuth(event)) return;
  const { emailAddress, code, expiresAt } = event.detail;
  console.log(`[EmailCodeAuth] Code ${code} for ${emailAddress}`);
  await dynamo.send(
    new PutCommand({
      TableName: tableName,
      Item: {
        pk: emailAddress,
        code,
        expiresAt,
        ttl: Math.floor(Date.parse(expiresAt) / 1000) + 3600,
      },
    }),
  );
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value == null) throw new Error(`${name} must be set`);
  return value;
}
