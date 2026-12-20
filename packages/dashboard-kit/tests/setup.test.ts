import { describe, expect, it, mock } from "bun:test";

import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

import { Setup } from "../src/server/setup.ts";

function makeDynamo() {
  const send = mock(() => Promise.resolve<Record<string, unknown>>({}));
  const dynamo: Pick<DynamoDBDocumentClient, "send"> = { send };
  return { dynamo, send };
}

function getCommandInput(send: ReturnType<typeof mock>, index = 0): Record<string, unknown> {
  const command = send.mock.calls[index]?.[0];
  if (command == null || typeof command !== "object" || !("input" in command)) {
    throw new Error(`No command input at call index ${String(index)}`);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test helper
  return command.input as Record<string, unknown>;
}

describe("Setup.claim and Setup.isClaimedBy", () => {
  it("writes the pending marker with a hashed token and a composite-key guard", async () => {
    const { dynamo, send } = makeDynamo();
    const setup = new Setup({ dynamo, tableName: "test-table" });

    const token = await setup.claim();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const input = getCommandInput(send);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test helper
    const item = input.Item as Record<string, unknown>;
    expect(item.pk).toBe("system#config");
    expect(item.sk).toBe("setup-pending");
    expect(item.tokenHash).not.toBe(token);
    expect(input.ConditionExpression).toBe("attribute_not_exists(pk) AND attribute_not_exists(sk)");
  });

  it("returns null when a marker already exists", async () => {
    const { dynamo, send } = makeDynamo();
    send.mockRejectedValueOnce(
      Object.assign(new Error("exists"), { name: "ConditionalCheckFailedException" }),
    );
    const setup = new Setup({ dynamo, tableName: "test-table" });

    expect(await setup.claim()).toBeNull();
  });

  it("accepts only the token that created the marker", async () => {
    const { dynamo, send } = makeDynamo();
    const setup = new Setup({ dynamo, tableName: "test-table" });
    const token = await setup.claim();
    if (token == null) throw new Error("claim failed");
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test helper
    const stored = getCommandInput(send).Item as Record<string, unknown>;
    send.mockResolvedValue({ Item: stored });

    expect(await setup.isClaimedBy({ token })).toBe(true);
    expect(await setup.isClaimedBy({ token: "A".repeat(43) })).toBe(false);
    expect(await setup.isClaimedBy({ token: "short" })).toBe(false);
  });

  it("rejects every token when there is no marker", async () => {
    const { dynamo } = makeDynamo();
    const setup = new Setup({ dynamo, tableName: "test-table" });

    expect(await setup.isClaimedBy({ token: "A".repeat(43) })).toBe(false);
  });
});

describe("Setup.get and Setup.isComplete", () => {
  const storedItem = {
    pk: "system#config",
    sk: "setup",
    completedAt: "2024-01-01T00:00:00.000Z",
    adminEmail: "admin@example.com",
  } as const;

  it("returns null before setup is complete", async () => {
    const { dynamo, send } = makeDynamo();
    send.mockResolvedValue({ Item: undefined });
    const setup = new Setup({ dynamo, tableName: "test-table" });

    expect(await setup.get()).toBeNull();
    expect(await setup.isComplete()).toBe(false);

    const input = getCommandInput(send);
    expect(input.TableName).toBe("test-table");
    expect(input.Key).toEqual({ pk: "system#config", sk: "setup" });
  });

  it("returns the parsed config once setup is complete", async () => {
    const { dynamo, send } = makeDynamo();
    send.mockResolvedValue({ Item: storedItem });
    const setup = new Setup({ dynamo, tableName: "test-table" });

    expect(await setup.get()).toEqual(storedItem);
    expect(await setup.isComplete()).toBe(true);
  });

  it("returns the config after markComplete wrote it", async () => {
    const { dynamo, send } = makeDynamo();
    const setup = new Setup({ dynamo, tableName: "test-table" });

    await setup.markComplete({ adminEmail: "admin@example.com" });
    send.mockResolvedValue({ Item: getCommandInput(send).Item });

    const config = await setup.get();
    expect(config?.adminEmail).toBe("admin@example.com");
  });
});

describe("Setup.markComplete", () => {
  it("writes the setup item once with a composite-key guard", async () => {
    const { dynamo, send } = makeDynamo();
    const setup = new Setup({ dynamo, tableName: "test-table" });

    await setup.markComplete({ adminEmail: "admin@example.com" });

    expect(send).toHaveBeenCalledTimes(1);
    const input = getCommandInput(send);
    expect(input.TableName).toBe("test-table");

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test helper
    const item = input.Item as Record<string, unknown>;
    expect(item.pk).toBe("system#config");
    expect(item.sk).toBe("setup");
    expect(item.adminEmail).toBe("admin@example.com");
    expect(item.completedAt).toBeString();

    expect(input.ConditionExpression).toBe("attribute_not_exists(pk) AND attribute_not_exists(sk)");
  });
});
