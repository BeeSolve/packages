import { afterEach, describe, expect, it, mock } from "bun:test";

import type { IotCustomAuthorizerEvent } from "@beesolve/realtime-server/authorizer";
import type { Context } from "aws-lambda";

const send = mock((_command: unknown) => Promise.resolve({}));

void mock.module("../src/dynamo.ts", () => ({ toDynamoClient: () => ({ send }) }));

Object.assign(process.env, {
  AWS_REGION: "eu-central-1",
  BEESOLVE_AUTH_SESSIONS_TABLE_NAME: "sessions",
  BEESOLVE_AUTH_SESSIONS_USER_ID_INDEX_NAME: "userIdGsi",
  BEESOLVE_AUTH_SESSION_MAX_AGE: "2592000000",
  BEESOLVE_AUTH_SESSION_REFRESH_DRIFT: "15000",
  BEESOLVE_AUTH_SESSION_REFRESH_INTERVAL: "3600000",
  BEESOLVE_REALTIME_SCOPE: "myapp-dev",
  BEESOLVE_REALTIME_REFRESH_SECONDS: "3600",
  BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS: "86400",
});

const { handler } = await import("../realtimeAuthorizer.ts");

const context: Context = {
  callbackWaitsForEmptyEventLoop: false,
  functionName: "authorizer",
  functionVersion: "$LATEST",
  invokedFunctionArn: "arn:aws:lambda:eu-central-1:123456789012:function:authorizer",
  memoryLimitInMB: "256",
  awsRequestId: "request-1",
  logGroupName: "group",
  logStreamName: "stream",
  getRemainingTimeInMillis: () => 5000,
  // oxlint-disable-next-line typescript/no-deprecated
  done: () => undefined,
  // oxlint-disable-next-line typescript/no-deprecated
  fail: () => undefined,
  // oxlint-disable-next-line typescript/no-deprecated
  succeed: () => undefined,
};

afterEach(() => {
  send.mockReset();
});

function sessionItem(expiresInMs: number, userId = "user-1") {
  const now = Date.now();

  return {
    id: "session-id-123",
    sessionId: "logical-session-id",
    userId,
    startedAt: new Date(now - 86_400_000).toISOString(),
    createdAt: new Date(now).toISOString(),
    expiresAt: Math.round((now + expiresInMs) / 1000),
  };
}

function storeReturns(item: ReturnType<typeof sessionItem> | undefined): void {
  send.mockImplementation(() => Promise.resolve({ Item: item }));
}

function eventWithCookie(cookie: string | undefined): IotCustomAuthorizerEvent {
  return {
    protocolData: {
      http: { headers: cookie == null ? {} : { cookie }, queryString: "" },
      mqtt: { clientId: "client-1" },
    },
  };
}

describe("realtime authorizer", () => {
  it("allows a valid session and scopes the policy to the user", async () => {
    storeReturns(sessionItem(2_592_000_000));

    const result = await handler(eventWithCookie("__Host-SID=session-id-123"), context);

    expect(send).toHaveBeenCalledTimes(1);
    expect(result.isAuthenticated).toBe(true);
    expect(JSON.stringify(result.policyDocuments)).toContain("topic/myapp-dev/user-1/*");
    expect(JSON.stringify(result.policyDocuments)).toContain("topic/myapp-dev/__all__/*");
  });

  it("hashes a user id that is not topic-safe, such as an email address", async () => {
    storeReturns(sessionItem(2_592_000_000, "jane@example.com"));

    const result = await handler(eventWithCookie("__Host-SID=session-id-123"), context);

    const policies = JSON.stringify(result.policyDocuments);
    expect(result.isAuthenticated).toBe(true);
    expect(policies).toContain("topic/myapp-dev/h-");
    expect(policies).not.toContain("jane@example.com");
  });

  it("closes the connection when the session expires before the max duration", async () => {
    storeReturns(sessionItem(1_000_000));

    const result = await handler(eventWithCookie("__Host-SID=session-id-123"), context);

    expect(result.disconnectAfterInSeconds).toBeLessThanOrEqual(1000);
    expect(result.disconnectAfterInSeconds).toBeGreaterThan(900);
  });

  it("denies an unknown session", async () => {
    storeReturns(undefined);

    const result = await handler(eventWithCookie("__Host-SID=session-id-123"), context);

    expect(result.isAuthenticated).toBe(false);
    expect(result.policyDocuments).toEqual([]);
  });

  it("denies an expired session", async () => {
    storeReturns(sessionItem(-60_000));

    const result = await handler(eventWithCookie("__Host-SID=session-id-123"), context);

    expect(result.isAuthenticated).toBe(false);
  });

  it("denies a request without a cookie without reading the store", async () => {
    storeReturns(sessionItem(2_592_000_000));

    const result = await handler(eventWithCookie(undefined), context);

    expect(send).not.toHaveBeenCalled();
    expect(result.isAuthenticated).toBe(false);
  });
});
