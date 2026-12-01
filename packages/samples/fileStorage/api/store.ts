import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { queryAll } from "@beesolve/dynamo-helpers";
import { accessLevels } from "@beesolve/file-storage";
import * as v from "valibot";

export const fileStatuses = ["pending", "uploaded"] as const;

const fileRecordSchema = v.object({
  pk: v.string(),
  userId: v.string(),
  access: v.picklist(accessLevels),
  filename: v.string(),
  contentType: v.string(),
  size: v.number(),
  status: v.picklist(fileStatuses),
  createdAt: v.string(),
  multipart: v.optional(
    v.object({ uploadId: v.string(), partSizeBytes: v.number(), partCount: v.number() }),
  ),
});

export type FileRecord = v.InferOutput<typeof fileRecordSchema>;

export interface FileStore {
  create(record: FileRecord): Promise<void>;
  getOwned(props: { identifier: string; userId: string }): Promise<FileRecord | undefined>;
  listOwned(userId: string): Promise<Array<FileRecord>>;
  markUploaded(props: { identifier: string; access: string }): Promise<void>;
}

export function createFileStore(props: {
  dynamo: DynamoDBDocumentClient;
  tableName: string;
  byUserIndexName: string;
}): FileStore {
  const { dynamo, tableName, byUserIndexName } = props;

  return {
    async create(record) {
      await dynamo.send(
        new PutCommand({
          TableName: tableName,
          Item: record,
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
    },

    async getOwned({ identifier, userId }) {
      const { Item } = await dynamo.send(
        new GetCommand({ TableName: tableName, Key: { pk: identifier } }),
      );
      if (Item == null) return undefined;
      const record = v.parse(fileRecordSchema, Item);
      return record.userId === userId ? record : undefined;
    },

    async listOwned(userId) {
      const items = await queryAll({
        dynamo,
        input: {
          TableName: tableName,
          IndexName: byUserIndexName,
          KeyConditionExpression: "userId = :userId",
          ExpressionAttributeValues: { ":userId": userId },
          ScanIndexForward: false,
        },
      });
      return items.map((item) => v.parse(fileRecordSchema, item));
    },

    async markUploaded({ identifier, access }) {
      try {
        await dynamo.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { pk: identifier },
            UpdateExpression: "SET #status = :uploaded",
            ConditionExpression:
              "attribute_exists(pk) AND #status = :pending AND #access = :access",
            ExpressionAttributeNames: { "#status": "status", "#access": "access" },
            ExpressionAttributeValues: {
              ":uploaded": "uploaded",
              ":pending": "pending",
              ":access": access,
            },
          }),
        );
      } catch (error) {
        if (error instanceof ConditionalCheckFailedException) return;
        throw error;
      }
    },
  };
}
