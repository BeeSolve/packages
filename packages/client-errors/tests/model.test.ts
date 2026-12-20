import { describe, expect, it, mock } from "bun:test";

import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";

import { ClientErrorTable, fingerprint, reportRateLimitPerHour } from "../src/model.ts";

interface Input {
  Item?: Record<string, unknown>;
  Key?: Record<string, unknown>;
  KeyConditionExpression?: string;
  ExpressionAttributeValues?: Record<string, string | number>;
  ConditionExpression?: string;
  ExpressionAttributeNames?: Record<string, string>;
  RequestItems?: Record<string, { Keys: Array<Record<string, string>> }>;
}

interface Command {
  constructor: { name: string };
  input: Input;
}

function firstCommand(send: { mock: { calls: Array<Array<unknown>> } }, index = 0): Command {
  const command = send.mock.calls[index]?.[0];
  if (command == null) throw new Error("No command was sent");
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test helper
  return command as Command;
}

const now = new Date("2026-03-10T00:30:00.000Z");

function eventItem(day: string, time: string, message: string) {
  return {
    pk: `DAY#${day}`,
    sk: `${day}T${time}.000Z#id`,
    source: "window",
    message,
    url: "https://example.com",
    userId: "user-1",
    fingerprint: "abc",
    userAgent: "ua",
    ttl: 1,
  };
}

function statusItem(value: string, status: string) {
  return {
    pk: `GROUP#${value}`,
    sk: "state",
    status,
    changedAt: "2026-03-01T00:00:00.000Z",
    changedBy: "admin@example.com",
    ttl: 1,
  };
}

describe("fingerprint", () => {
  const base = {
    source: "window",
    message: "boom 12",
    stack: "Error: boom 12\n    at run (https://x/app.js:10:20)\n    at b (https://x/app.js:1:1)",
  } as const;

  it("is stable across line and column changes", () => {
    const moved = { ...base, stack: base.stack.replace(":10:20", ":99:3") };

    expect(fingerprint(moved)).toBe(fingerprint(base));
  });

  it("collapses digits and hex runs in the message", () => {
    expect(fingerprint({ ...base, message: "boom 987" })).toBe(fingerprint(base));
    expect(fingerprint({ ...base, message: "id deadbeef01 failed" })).toBe(
      fingerprint({ ...base, message: "id cafebabe99 failed" }),
    );
  });

  it("differs by message", () => {
    expect(fingerprint({ ...base, message: "other" })).not.toBe(fingerprint(base));
  });

  it("differs by source and first frame", () => {
    expect(fingerprint({ ...base, source: "manual" })).not.toBe(fingerprint(base));
    expect(fingerprint({ ...base, stack: "at other (https://x/app.js:10:20)" })).not.toBe(
      fingerprint(base),
    );
  });

  it("reads Firefox style frames and is 16 hex characters", () => {
    const result = fingerprint({ ...base, stack: "run@https://x/app.js:10:20" });

    expect(result).toMatch(/^[0-9a-f]{16}$/);
    expect(result).toBe(fingerprint({ ...base, stack: "run@https://x/app.js:11:2" }));
  });
});

describe("ClientErrorTable", () => {
  function makeTable(send: (command: Command) => unknown) {
    const dynamo = { send: mock((command: Command) => Promise.resolve(send(command))) };
    return { dynamo, table: new ClientErrorTable({ dynamo, tableName: "t", ttlDays: 90 }) };
  }

  it("putEvent guards both key attributes", async () => {
    const { dynamo, table } = makeTable(() => ({}));

    await table.putEvent({
      report: { source: "manual", message: "m", url: "u" },
      userId: "user-1",
      userAgent: "ua",
      now,
    });

    const command = firstCommand(dynamo.send);
    expect(command.input.ConditionExpression).toBe(
      "attribute_not_exists(pk) AND attribute_not_exists(sk)",
    );
  });

  it("listDays returns newest first across a day boundary", async () => {
    const { table } = makeTable((command) => {
      const day = command.input.ExpressionAttributeValues?.[":pk"];
      if (day === "DAY#2026-03-10") {
        return {
          Items: [
            eventItem("2026-03-10", "00:20:00", "c"),
            eventItem("2026-03-10", "00:10:00", "b"),
          ],
        };
      }
      if (day === "DAY#2026-03-09") return { Items: [eventItem("2026-03-09", "23:50:00", "a")] };
      return { Items: [] };
    });

    const events = await table.listDays({ days: 2, now });

    expect(events.map((event) => event.message)).toEqual(["c", "b", "a"]);
  });

  it("setStatus writes and overwrites a state item", async () => {
    const { dynamo, table } = makeTable(() => ({}));
    const base = { fingerprint: "f1", changedBy: "admin@example.com", now };

    await table.setStatus({ ...base, status: "inProgress" });
    await table.setStatus({ ...base, status: "resolved" });

    const first = firstCommand(dynamo.send, 0);
    const second = firstCommand(dynamo.send, 1);
    expect(first.constructor.name).toBe("PutCommand");
    expect(first.input.Item).toMatchObject({
      pk: "GROUP#f1",
      sk: "state",
      status: "inProgress",
      changedAt: now.toISOString(),
      changedBy: "admin@example.com",
      ttl: now.getTime() / 1000 + 90 * 86400,
    });
    expect(second.input.Item?.status).toBe("resolved");
    expect(second.input.ConditionExpression).toBeUndefined();
  });

  it("setStatus new deletes the state item", async () => {
    const { dynamo, table } = makeTable(() => ({}));

    await table.setStatus({ fingerprint: "f1", status: "new", changedBy: "a@b.c", now });

    const command = firstCommand(dynamo.send);
    expect(command.constructor.name).toBe("DeleteCommand");
    expect(command.input.Key).toEqual({ pk: "GROUP#f1", sk: "state" });
  });

  it("getStatuses returns only existing items with one batch call", async () => {
    const { dynamo, table } = makeTable(() => ({
      Responses: { t: [statusItem("f2", "ignored")] },
    }));

    const statuses = await table.getStatuses({ fingerprints: ["f1", "f2", "f2"] });

    expect(Object.keys(statuses)).toEqual(["f2"]);
    expect(statuses.f2?.status).toBe("ignored");
    expect(dynamo.send).toHaveBeenCalledTimes(1);
    const command = firstCommand(dynamo.send);
    expect(command.input.RequestItems?.t?.Keys).toHaveLength(2);
  });

  it("getStatuses retries unprocessed keys", async () => {
    let calls = 0;
    const { dynamo, table } = makeTable(() => {
      calls += 1;
      return calls === 1
        ? {
            Responses: { t: [statusItem("f1", "resolved")] },
            UnprocessedKeys: { t: { Keys: [{ pk: "GROUP#f2", sk: "state" }] } },
          }
        : { Responses: { t: [statusItem("f2", "ignored")] } };
    });

    const statuses = await table.getStatuses({ fingerprints: ["f1", "f2"] });

    expect(Object.keys(statuses).sort()).toEqual(["f1", "f2"]);
    expect(dynamo.send).toHaveBeenCalledTimes(2);
  });

  it("consumeRate counts per user and hour with a two hour TTL", async () => {
    const { dynamo, table } = makeTable(() => ({}));

    const allowed = await table.consumeRate({ userId: "user-1", now });
    await table.consumeRate({ userId: "user-1", now: new Date("2026-03-10T01:00:00.000Z") });

    expect(allowed).toBe(true);
    const first = firstCommand(dynamo.send, 0);
    expect(first.constructor.name).toBe("UpdateCommand");
    expect(first.input.Key).toEqual({ pk: "RATE#user-1", sk: "2026-03-10T00" });
    expect(first.input.ConditionExpression).toBe("attribute_not_exists(#count) OR #count < :limit");
    expect(first.input.ExpressionAttributeValues).toEqual({
      ":one": 1,
      ":limit": reportRateLimitPerHour,
      ":ttl": now.getTime() / 1000 + 2 * 60 * 60,
    });
    expect(firstCommand(dynamo.send, 1).input.Key).toEqual({
      pk: "RATE#user-1",
      sk: "2026-03-10T01",
    });
  });

  it("consumeRate returns false when the hourly limit is reached", async () => {
    const { table } = makeTable(() => {
      throw new ConditionalCheckFailedException({ message: "limit", $metadata: {} });
    });

    expect(await table.consumeRate({ userId: "user-1", now })).toBe(false);
  });

  it("consumeRate rethrows other errors", async () => {
    const { table } = makeTable(() => {
      throw new Error("dynamo down");
    });

    const outcome = await table
      .consumeRate({ userId: "user-1", now })
      .catch((error: unknown) => error);
    expect(outcome).toEqual(new Error("dynamo down"));
  });
});
