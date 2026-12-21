import { describe, expect, it, mock } from "bun:test";

import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";

import { BadRequestError } from "../src/errors.ts";
import { type Session, Sessions } from "../src/session.ts";

function createMockDynamo() {
  return { send: mock(() => Promise.resolve({})) };
}

function makeSession(
  overrides: { createdAt?: string; expiresAt?: string; impersonatedId?: string } = {},
): Session {
  const now = new Date();
  const expiresAt = new Date(now);
  expiresAt.setUTCSeconds(expiresAt.getUTCSeconds() + 2_592_000);

  return {
    id: "session-id-123",
    sessionId: "logical-session-id",
    userId: "user-123",
    impersonatedId: overrides.impersonatedId,
    startedAt: new Date(now.getTime() - 86_400_000).toISOString(),
    createdAt: overrides.createdAt ?? now.toISOString(),
    expiresAt: overrides.expiresAt ?? expiresAt.toISOString(),
  };
}

function commandName(command: unknown): string {
  return command != null && typeof command === "object" ? command.constructor.name : "";
}

function commandInput(
  send: { mock: { calls: Array<Array<unknown>> } },
  name: string,
): Record<string, unknown> {
  const call = send.mock.calls.find((call) => commandName(call[0]) === name)?.[0];
  if (call == null) throw new Error(`expected a ${name}`);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return (call as { input: Record<string, unknown> }).input;
}

describe("Sessions.refresh", () => {
  describe("drift guard", () => {
    it("skips rotation when session age is less than refreshDrift", async () => {
      const dynamo = createMockDynamo();
      const sessions = new Sessions({
        dynamo,
        tableName: "sessions",
        userIdIndexName: "userIdGsi",
        refreshDrift: 15_000,
        refreshInterval: 3_600_000,
      });

      const session = makeSession({ createdAt: new Date().toISOString() });

      const result = await sessions.refresh({ session, data: {} });

      expect(result.newSession).toBe(session);
      expect(dynamo.send).not.toHaveBeenCalled();
    });

    it("skips rotation even when refreshInterval is 0 if age < drift", async () => {
      const dynamo = createMockDynamo();
      const sessions = new Sessions({
        dynamo,
        tableName: "sessions",
        userIdIndexName: "userIdGsi",
        refreshDrift: 15_000,
        refreshInterval: 0,
      });

      const session = makeSession({ createdAt: new Date().toISOString() });

      const result = await sessions.refresh({ session, data: {} });

      expect(result.newSession).toBe(session);
      expect(dynamo.send).not.toHaveBeenCalled();
    });
  });

  describe("refresh interval guard", () => {
    it("skips rotation when session age is between drift and refreshInterval", async () => {
      const dynamo = createMockDynamo();
      const sessions = new Sessions({
        dynamo,
        tableName: "sessions",
        userIdIndexName: "userIdGsi",
        refreshDrift: 15_000,
        refreshInterval: 3_600_000, // 1 hour
      });

      // Session created 5 minutes ago — past drift (15s) but within interval (1h)
      const createdAt = new Date(Date.now() - 5 * 60_000).toISOString();
      const session = makeSession({ createdAt });

      const result = await sessions.refresh({ session, data: {} });

      expect(result.newSession).toBe(session);
      expect(dynamo.send).not.toHaveBeenCalled();
    });

    it("returns recalculated maxAge when skipping rotation", async () => {
      const dynamo = createMockDynamo();
      const sessions = new Sessions({
        dynamo,
        tableName: "sessions",
        userIdIndexName: "userIdGsi",
        defaultMaxAge: 2_592_000,
        refreshDrift: 15_000,
        refreshInterval: 3_600_000,
      });

      const now = Date.now();
      const createdAt = new Date(now - 60_000).toISOString(); // 1 minute ago
      const expiresAt = new Date(now + 1_000_000_000).toISOString(); // far future
      const session = makeSession({ createdAt, expiresAt });

      const result = await sessions.refresh({ session, data: {} });

      // maxAge should be capped at defaultMaxAge since expiresAt is far in the future
      expect(result.maxAge).toBeLessThanOrEqual(2_592_000);
      expect(result.maxAge).toBeGreaterThan(0);
    });
  });

  describe("rotation", () => {
    it("rotates when session age exceeds refreshInterval", async () => {
      const dynamo = createMockDynamo();
      const sessions = new Sessions({
        dynamo,
        tableName: "sessions",
        userIdIndexName: "userIdGsi",
        refreshDrift: 15_000,
        refreshInterval: 3_600_000, // 1 hour
      });

      // Session created 2 hours ago
      const createdAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
      const session = makeSession({ createdAt });

      const result = await sessions.refresh({ session, data: {} });

      expect(result.newSession.id).not.toBe(session.id);
      expect(result.newSession.sessionId).toBe(session.sessionId);
      expect(result.newSession.userId).toBe(session.userId);
      expect(dynamo.send).toHaveBeenCalledTimes(1);
    });

    it("rotates when session age equals refreshInterval", async () => {
      const dynamo = createMockDynamo();
      const sessions = new Sessions({
        dynamo,
        tableName: "sessions",
        userIdIndexName: "userIdGsi",
        refreshDrift: 15_000,
        refreshInterval: 60_000, // 1 minute
      });

      // Session created exactly 1 minute ago
      const createdAt = new Date(Date.now() - 60_000).toISOString();
      const session = makeSession({ createdAt });

      const result = await sessions.refresh({ session, data: {} });

      expect(result.newSession.id).not.toBe(session.id);
      expect(dynamo.send).toHaveBeenCalledTimes(1);
    });

    it("uses default refreshInterval of 1 hour when not specified", async () => {
      const dynamo = createMockDynamo();
      const sessions = new Sessions({
        dynamo,
        tableName: "sessions",
        userIdIndexName: "userIdGsi",
      });

      // Session created 30 minutes ago — within default 1h interval
      const createdAt = new Date(Date.now() - 30 * 60_000).toISOString();
      const session = makeSession({ createdAt });

      const result = await sessions.refresh({ session, data: {} });

      expect(result.newSession).toBe(session);
      expect(dynamo.send).not.toHaveBeenCalled();
    });

    it("rotates with default refreshInterval when session is older than 1 hour", async () => {
      const dynamo = createMockDynamo();
      const sessions = new Sessions({
        dynamo,
        tableName: "sessions",
        userIdIndexName: "userIdGsi",
      });

      // Session created 2 hours ago — past default 1h interval
      const createdAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
      const session = makeSession({ createdAt });

      const result = await sessions.refresh({ session, data: {} });

      expect(result.newSession.id).not.toBe(session.id);
      expect(dynamo.send).toHaveBeenCalledTimes(1);
    });

    it("preserves impersonatedId across a rotation", async () => {
      const dynamo = createMockDynamo();
      const sessions = new Sessions({
        dynamo,
        tableName: "sessions",
        userIdIndexName: "userIdGsi",
        refreshDrift: 15_000,
        refreshInterval: 3_600_000,
      });

      // Session created 2 hours ago — past the interval, so it rotates
      const createdAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
      const session = makeSession({ createdAt, impersonatedId: "target-user" });

      const result = await sessions.refresh({ session, data: {} });

      expect(result.newSession.id).not.toBe(session.id);
      expect(result.newSession.impersonatedId).toBe("target-user");

      const put = commandInput(dynamo.send, "TransactWriteCommand");
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      const transactItems = put.TransactItems as Array<{ Put?: { Item: Record<string, unknown> } }>;
      const putItem = transactItems.find((entry) => entry.Put != null)?.Put?.Item;
      expect(putItem?.impersonatedId).toBe("target-user");
    });
  });
});

function rotatedItem(send: { mock: { calls: Array<Array<unknown>> } }) {
  const input = commandInput(send, "TransactWriteCommand");
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const transactItems = input.TransactItems as Array<{ Put?: { Item: Record<string, unknown> } }>;

  return transactItems.find((entry) => entry.Put != null)?.Put?.Item;
}

describe("Sessions.refresh data", () => {
  const twoHoursAgo = () => new Date(Date.now() - 2 * 3_600_000).toISOString();

  it("keeps the previous device data when the request carries none", async () => {
    const dynamo = createMockDynamo();
    const sessions = new Sessions({ dynamo, tableName: "sessions", userIdIndexName: "userIdGsi" });
    const session = {
      ...makeSession({ createdAt: twoHoursAgo() }),
      data: { desktopViewer: true, city: "Vienna" },
    };

    const result = await sessions.refresh({ session, data: {} });

    expect(result.newSession.data).toEqual({ desktopViewer: true, city: "Vienna" });
    expect(rotatedItem(dynamo.send)?.data).toEqual({ desktopViewer: true, city: "Vienna" });
  });

  it("keeps the previous device data when every request value is undefined", async () => {
    const dynamo = createMockDynamo();
    const sessions = new Sessions({ dynamo, tableName: "sessions", userIdIndexName: "userIdGsi" });
    const session = {
      ...makeSession({ createdAt: twoHoursAgo() }),
      data: { desktopViewer: true },
    };

    await sessions.refresh({ session, data: Sessions.dataFromCloudFrontHeaders({}) });

    expect(rotatedItem(dynamo.send)?.data).toEqual({ desktopViewer: true });
  });

  it("uses the request device data when present", async () => {
    const dynamo = createMockDynamo();
    const sessions = new Sessions({ dynamo, tableName: "sessions", userIdIndexName: "userIdGsi" });
    const session = {
      ...makeSession({ createdAt: twoHoursAgo() }),
      data: { desktopViewer: true, city: "Vienna" },
    };

    await sessions.refresh({ session, data: { mobileViewer: true, city: "Prague" } });

    expect(rotatedItem(dynamo.send)?.data).toEqual({ mobileViewer: true, city: "Prague" });
  });

  it("stores empty data when neither the session nor the request has any", async () => {
    const dynamo = createMockDynamo();
    const sessions = new Sessions({ dynamo, tableName: "sessions", userIdIndexName: "userIdGsi" });

    await sessions.refresh({ session: makeSession({ createdAt: twoHoursAgo() }), data: {} });

    expect(rotatedItem(dynamo.send)?.data).toEqual({});
  });
});

describe("Sessions.getOne", () => {
  it("projects the device data", async () => {
    const dynamo = {
      send: mock(() =>
        Promise.resolve({
          Item: { ...makeSession(), expiresAt: 4_102_444_800, data: { iosViewer: true } },
        }),
      ),
    };
    const sessions = new Sessions({ dynamo, tableName: "sessions", userIdIndexName: "userIdGsi" });

    const session = await sessions.getOne("session-id-123");

    const input = commandInput(dynamo.send, "GetCommand");
    expect(String(input["ProjectionExpression"]).split(",")).toContain("#data");
    expect(input["ExpressionAttributeNames"]).toEqual({ "#data": "data" });
    expect(session.data).toEqual({ iosViewer: true });
  });
});

describe("Sessions.listMany", () => {
  function storedSession(props: {
    readonly id: string;
    readonly sessionId: string;
    readonly createdAt: string;
    readonly expiresInSeconds: number;
  }) {
    return {
      id: props.id,
      sessionId: props.sessionId,
      userId: "user-123",
      startedAt: "2026-01-01T00:00:00.000Z",
      createdAt: props.createdAt,
      updatedAt: props.createdAt,
      expiresAt: Math.round(Date.now() / 1000) + props.expiresInSeconds,
      data: {},
    };
  }

  function listingDynamo(items: Array<ReturnType<typeof storedSession>>) {
    return {
      send: mock((command: unknown) => {
        if (commandName(command) === "QueryCommand") {
          return Promise.resolve({ Items: items.map(({ id, userId }) => ({ id, userId })) });
        }

        return Promise.resolve({ Responses: { sessions: items } });
      }),
    };
  }

  it("drops records whose expiry is in the past", async () => {
    const dynamo = listingDynamo([
      storedSession({
        id: "active",
        sessionId: "a",
        createdAt: "2026-01-02T00:00:00.000Z",
        expiresInSeconds: 3_600,
      }),
      storedSession({
        id: "expired",
        sessionId: "b",
        createdAt: "2026-01-02T00:00:00.000Z",
        expiresInSeconds: -60,
      }),
    ]);
    const sessions = new Sessions({ dynamo, tableName: "sessions", userIdIndexName: "userIdGsi" });

    const result = await sessions.listMany("user-123");

    expect(result.map(({ id }) => id)).toEqual(["active"]);
  });

  it("lists only the newest record of a rotated session", async () => {
    const dynamo = listingDynamo([
      storedSession({
        id: "draining",
        sessionId: "same",
        createdAt: "2026-01-02T00:00:00.000Z",
        expiresInSeconds: 30,
      }),
      storedSession({
        id: "rotated",
        sessionId: "same",
        createdAt: "2026-01-03T00:00:00.000Z",
        expiresInSeconds: 2_592_000,
      }),
      storedSession({
        id: "other",
        sessionId: "different",
        createdAt: "2026-01-01T00:00:00.000Z",
        expiresInSeconds: 2_592_000,
      }),
    ]);
    const sessions = new Sessions({ dynamo, tableName: "sessions", userIdIndexName: "userIdGsi" });

    const result = await sessions.listMany("user-123");

    expect(result.map(({ id }) => id).toSorted()).toEqual(["other", "rotated"]);
  });
});

describe("Sessions.impersonate", () => {
  it("issues an UpdateCommand that sets impersonatedId on the session", async () => {
    const dynamo = createMockDynamo();
    const sessions = new Sessions({
      dynamo,
      tableName: "sessions",
      userIdIndexName: "userIdGsi",
    });

    await sessions.impersonate({ id: "session-id-123", impersonatedId: "target-user" });

    const input = commandInput(dynamo.send, "UpdateCommand");
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    expect((input.Key as { id: string }).id).toBe("session-id-123");
    expect(input.UpdateExpression).toContain("SET");
    expect(input.UpdateExpression).toContain("#impersonatedId");
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    expect((input.ExpressionAttributeValues as Record<string, unknown>)[":impersonatedId"]).toBe(
      "target-user",
    );
    expect(input.ConditionExpression).toBe(
      "attribute_exists(id) AND attribute_not_exists(#impersonatedId)",
    );
  });

  it("throws BadRequestError when the condition check fails (gone or already impersonating)", async () => {
    const dynamo = {
      send: mock(() =>
        Promise.reject(
          new ConditionalCheckFailedException({ message: "condition failed", $metadata: {} }),
        ),
      ),
    };
    const sessions = new Sessions({
      dynamo,
      tableName: "sessions",
      userIdIndexName: "userIdGsi",
    });

    expect(
      sessions.impersonate({ id: "missing-sid", impersonatedId: "target-user" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("Sessions.stopImpersonating", () => {
  it("issues an UpdateCommand that removes impersonatedId", async () => {
    const dynamo = createMockDynamo();
    const sessions = new Sessions({
      dynamo,
      tableName: "sessions",
      userIdIndexName: "userIdGsi",
    });

    await sessions.stopImpersonating("session-id-123");

    const input = commandInput(dynamo.send, "UpdateCommand");
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    expect((input.Key as { id: string }).id).toBe("session-id-123");
    expect(input.UpdateExpression).toContain("REMOVE");
    expect(input.UpdateExpression).toContain("#impersonatedId");
    expect(input.ConditionExpression).toBe(
      "attribute_exists(id) AND attribute_exists(#impersonatedId)",
    );
  });

  it("throws BadRequestError when the condition check fails (gone or not impersonating)", async () => {
    const dynamo = {
      send: mock(() =>
        Promise.reject(
          new ConditionalCheckFailedException({ message: "condition failed", $metadata: {} }),
        ),
      ),
    };
    const sessions = new Sessions({
      dynamo,
      tableName: "sessions",
      userIdIndexName: "userIdGsi",
    });

    expect(sessions.stopImpersonating("missing-sid")).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("Sessions hashIds", () => {
  const hashOf = (id: string) => new Bun.CryptoHasher("sha256").update(id).digest("base64url");

  it("stores the hash, returns the raw id and keeps the cookie id raw", async () => {
    const dynamo = createMockDynamo();
    const sessions = new Sessions({
      dynamo,
      tableName: "sessions",
      userIdIndexName: "userIdGsi",
      hashIds: true,
    });

    const created = await sessions.createOne({ userId: "user-123", data: {} });

    const item = commandInput(dynamo.send, "PutCommand")["Item"];
    expect(item).toMatchObject({ id: hashOf(created.id) });
    expect(item).not.toMatchObject({ id: created.id });
  });

  it("looks sessions up by the hash and returns the raw id", async () => {
    const dynamo = {
      send: mock(() =>
        Promise.resolve({
          Item: { ...makeSession(), id: hashOf("raw-sid"), expiresAt: 4_102_444_800 },
        }),
      ),
    };
    const sessions = new Sessions({
      dynamo,
      tableName: "sessions",
      userIdIndexName: "userIdGsi",
      hashIds: true,
    });

    const session = await sessions.getOne("raw-sid");

    expect(commandInput(dynamo.send, "GetCommand")["Key"]).toEqual({ id: hashOf("raw-sid") });
    expect(session.id).toBe("raw-sid");
  });

  it("uses the raw id as key when disabled", async () => {
    const dynamo = createMockDynamo();
    const sessions = new Sessions({ dynamo, tableName: "sessions", userIdIndexName: "userIdGsi" });

    await sessions.delete("raw-sid");

    expect(commandInput(dynamo.send, "DeleteCommand")["Key"]).toEqual({ id: "raw-sid" });
  });
});
