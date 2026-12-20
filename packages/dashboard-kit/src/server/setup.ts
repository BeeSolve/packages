import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import * as v from "valibot";

export const setupSchema = v.object({
  pk: v.literal("system#config"),
  sk: v.literal("setup"),
  completedAt: v.string(),
  adminEmail: v.pipe(v.string(), v.email()),
});
export type SetupConfig = v.InferOutput<typeof setupSchema>;

export class Setup {
  constructor(
    private readonly props: {
      readonly dynamo: Pick<DynamoDBDocumentClient, "send">;
      readonly tableName: string;
    },
  ) {}

  readonly get = async (): Promise<SetupConfig | null> => {
    const item = await this.getItem();
    return item == null ? null : v.parse(setupSchema, item);
  };

  readonly isComplete = async (): Promise<boolean> => (await this.getItem()) != null;

  /**
   * Writes the "setup in progress" marker with a conditional put and returns the secret token
   * for the claiming browser, or `null` when a marker already exists. Only the SHA-256 of the
   * token is stored.
   */
  readonly claim = async (): Promise<string | null> => {
    const token = randomBytes(32).toString("base64url");

    try {
      await this.props.dynamo.send(
        new PutCommand({
          TableName: this.props.tableName,
          Item: {
            pk: "system#config",
            sk: "setup-pending",
            tokenHash: hashToken(token),
            startedAt: new Date().toISOString(),
          },
          ConditionExpression: "attribute_not_exists(pk) AND attribute_not_exists(sk)",
        }),
      );
    } catch (error) {
      if (error instanceof Error && error.name === "ConditionalCheckFailedException") return null;
      throw error;
    }

    return token;
  };

  readonly isClaimedBy = async ({ token }: { readonly token: string }): Promise<boolean> => {
    if (!tokenPattern.test(token)) return false;

    const { Item: item } = await this.props.dynamo.send(
      new GetCommand({
        TableName: this.props.tableName,
        Key: { pk: "system#config", sk: "setup-pending" },
      }),
    );
    if (item == null || typeof item.tokenHash !== "string") return false;

    const expected = Buffer.from(item.tokenHash);
    const actual = Buffer.from(hashToken(token));
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  };

  readonly markComplete = async ({
    adminEmail,
  }: {
    readonly adminEmail: string;
  }): Promise<void> => {
    await this.props.dynamo.send(
      new PutCommand({
        TableName: this.props.tableName,
        Item: {
          pk: "system#config",
          sk: "setup",
          completedAt: new Date().toISOString(),
          adminEmail,
        },
        ConditionExpression: "attribute_not_exists(pk) AND attribute_not_exists(sk)",
      }),
    );
  };

  private readonly getItem = async (): Promise<Record<string, unknown> | undefined> => {
    const { Item: item } = await this.props.dynamo.send(
      new GetCommand({
        TableName: this.props.tableName,
        Key: { pk: "system#config", sk: "setup" },
      }),
    );
    return item;
  };
}

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}
