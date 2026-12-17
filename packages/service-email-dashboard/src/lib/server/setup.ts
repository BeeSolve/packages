import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import * as v from "valibot";

import type { SetupConfig } from "./schema";
import { setupSchema } from "./schema";

export class Setup {
  constructor(
    private readonly props: {
      readonly dynamo: Pick<DynamoDBDocumentClient, "send">;
      readonly tableName: string;
    },
  ) {}

  readonly get = async (): Promise<SetupConfig | null> => {
    const { Item: item } = await this.props.dynamo.send(
      new GetCommand({
        TableName: this.props.tableName,
        Key: { pk: "system#config", sk: "setup" },
      }),
    );

    return item == null ? null : v.parse(setupSchema, item);
  };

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
}

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}
