import { describe, expect, it, spyOn } from "bun:test";

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";

process.env["BEESOLVE_AUTH_SESSIONS_TABLE_NAME"] = "sessions";
process.env["BEESOLVE_AUTH_SESSIONS_USER_ID_INDEX_NAME"] = "userIdGsi";
process.env["BEESOLVE_AUTH_SESSION_MAX_AGE"] = "2592000";
process.env["BEESOLVE_AUTH_SESSION_REFRESH_DRIFT"] = "15000";
process.env["BEESOLVE_AUTH_SESSION_REFRESH_INTERVAL"] = "3600000";

const { SessionAuthorizer } = await import("../sessionAuthorizer.ts");

describe("SessionAuthorizer.authorize", () => {
  it("stores the CloudFront viewer data on the rotated session", async () => {
    const now = Date.now();
    const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "eu-central-1" }));
    const writes: Array<TransactWriteCommand> = [];
    spyOn(dynamo, "send").mockImplementation(async (command: unknown) => {
      if (command instanceof GetCommand) {
        return {
          Item: {
            id: "session-id-123",
            sessionId: "logical-session-id",
            userId: "user-123",
            startedAt: new Date(now - 86_400_000).toISOString(),
            createdAt: new Date(now - 2 * 3_600_000).toISOString(),
            expiresAt: Math.round(now / 1000) + 2_592_000,
          },
        };
      }
      if (command instanceof TransactWriteCommand) writes.push(command);

      return {};
    });
    const authorizer = new SessionAuthorizer({ dynamo });

    const result = await authorizer.authorize(
      new Headers({
        cookie: "__Host-SID=session-id-123",
        "cloudfront-is-desktop-viewer": "true",
        "cloudfront-viewer-city": "Vienna",
      }),
    );

    expect(result.type).toBe("valid");
    const put = writes[0]?.input.TransactItems?.find((entry) => entry.Put != null)?.Put;
    expect(put?.Item?.["data"]).toMatchObject({ desktopViewer: true, city: "Vienna" });
  });
});
