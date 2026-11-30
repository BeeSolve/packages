import { describe, expect, it, mock } from "bun:test";

import { verify } from "../src/authorize.ts";
import { Sessions } from "../src/session.ts";

function makeSessionItem(
  overrides: { expiresAtSeconds?: number; impersonatedId?: string; userId?: string } = {},
) {
  const now = Date.now();

  return {
    id: "session-id-123",
    sessionId: "logical-session-id",
    userId: overrides.userId ?? "target-user",
    impersonatedId: overrides.impersonatedId,
    startedAt: new Date(now - 86_400_000).toISOString(),
    createdAt: new Date(now).toISOString(),
    expiresAt: overrides.expiresAtSeconds ?? Math.round((now + 2_592_000_000) / 1000),
  };
}

function createSessions(item: ReturnType<typeof makeSessionItem> | undefined) {
  const dynamo = { send: mock(() => Promise.resolve({ Item: item })) };
  const sessions = new Sessions({
    dynamo,
    tableName: "sessions",
    userIdIndexName: "userIdGsi",
    refreshDrift: 15_000,
    refreshInterval: 3_600_000,
  });

  return { dynamo, sessions };
}

describe("verify", () => {
  it("returns valid for a live session", async () => {
    const { sessions } = createSessions(makeSessionItem());

    const result = await verify({ sessions, cookieHeader: "__Host-SID=session-id-123" });

    expect(result.type).toBe("valid");
    if (result.type !== "valid") throw new Error("expected valid result");
    expect(result.validSession.userId).toBe("target-user");
    expect(result.validSession.impersonating).toBe(false);
  });

  it("returns expired when the session is past its expiry", async () => {
    const { sessions } = createSessions(
      makeSessionItem({ expiresAtSeconds: Math.round((Date.now() - 60_000) / 1000) }),
    );

    const result = await verify({ sessions, cookieHeader: "__Host-SID=session-id-123" });

    expect(result.type).toBe("expired");
  });

  it("returns invalid when the cookie header is missing", async () => {
    const { dynamo, sessions } = createSessions(makeSessionItem());

    const result = await verify({ sessions, cookieHeader: undefined });

    expect(result.type).toBe("invalid");
    expect(dynamo.send).not.toHaveBeenCalled();
  });

  it("returns invalid when the session does not exist", async () => {
    const { sessions } = createSessions(undefined);

    const result = await verify({ sessions, cookieHeader: "__Host-SID=missing-sid" });

    expect(result.type).toBe("invalid");
  });

  it("maps an impersonated session to the impersonated user", async () => {
    const { sessions } = createSessions(
      makeSessionItem({ userId: "the-impersonator", impersonatedId: "target-user" }),
    );

    const result = await verify({ sessions, cookieHeader: "__Host-SID=session-id-123" });

    expect(result.type).toBe("valid");
    if (result.type !== "valid") throw new Error("expected valid result");
    if (!result.validSession.impersonating) throw new Error("expected impersonating session");
    expect(result.validSession.userId).toBe("target-user");
    expect(result.validSession.impersonatedBy).toBe("the-impersonator");
  });

  it("sends only read commands", async () => {
    const { dynamo, sessions } = createSessions(makeSessionItem());

    await verify({ sessions, cookieHeader: "__Host-SID=session-id-123" });

    const commandNames = (dynamo.send.mock.calls as Array<Array<object>>).map(
      ([command]) => command?.constructor.name,
    );
    expect(commandNames.length).toBeGreaterThan(0);
    for (const name of commandNames) expect(name).toBe("GetCommand");
  });
});
