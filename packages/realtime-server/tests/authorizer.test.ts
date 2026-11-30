import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import type { Context } from "aws-lambda";

import type { IotCustomAuthorizerEvent, RealtimeAuthorizeRequest } from "../authorizer.ts";
import { createRealtimeAuthorizerHandler } from "../authorizer.ts";
import fixture from "./fixtures/iotAuthorizerEvent.json";
import { receiveResources } from "./helpers.ts";

const event: IotCustomAuthorizerEvent = fixture;
const context: Context = {
  callbackWaitsForEmptyEventLoop: false,
  functionName: "authorizer",
  functionVersion: "1",
  invokedFunctionArn: "arn:aws:lambda:eu-central-1:123456789012:function:authorizer",
  memoryLimitInMB: "128",
  awsRequestId: "request",
  logGroupName: "group",
  logStreamName: "stream",
  getRemainingTimeInMillis: () => 1000,
  // oxlint-disable-next-line typescript/no-deprecated
  done: () => {},
  // oxlint-disable-next-line typescript/no-deprecated
  fail: () => {},
  // oxlint-disable-next-line typescript/no-deprecated
  succeed: () => {},
};

const originalEnv = { ...process.env };

beforeEach(() => {
  process.env.BEESOLVE_REALTIME_SCOPE = "myapp-dev";
  process.env.BEESOLVE_REALTIME_REFRESH_SECONDS = "3600";
  process.env.BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS = "86400";
  process.env.AWS_REGION = "eu-central-1";
  spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("createRealtimeAuthorizerHandler", () => {
  it("parses headers, query and clientId from the IoT event", async () => {
    let seen: RealtimeAuthorizeRequest | undefined;
    const handler = createRealtimeAuthorizerHandler(async (request) => {
      seen = request;
      return { type: "allow", userId: "user1" };
    });
    await handler(event, context);
    expect(seen?.headers.get("cookie")).toBe("__Host-SID=REDACTED; aSID=1");
    expect(seen?.query.get("x-amz-customauthorizer-name")).toBe("realtime-dev");
    expect(seen?.clientId).toBe("rt-4f1c9a2e");
  });

  it("allows with no groups", async () => {
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "allow",
      userId: "user-1_x",
    }));
    const result = await handler(event, context);
    expect(result.isAuthenticated).toBe(true);
    expect(result.principalId).toBe("user1x");
    expect(result.refreshAfterInSeconds).toBe(3600);
    expect(result.disconnectAfterInSeconds).toBe(86400);
    expect(receiveResources(result.policyDocuments)).toEqual([
      "arn:aws:iot:eu-central-1:123456789012:topic/myapp-dev/user-1_x/*",
      "arn:aws:iot:eu-central-1:123456789012:topic/myapp-dev/__all__/*",
    ]);
  });

  it("allows with 3 groups", async () => {
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "allow",
      userId: "u1",
      groups: ["team1", "team2", "team3"],
    }));
    const result = await handler(event, context);
    expect(receiveResources(result.policyDocuments)).toHaveLength(5);
  });

  it("deduplicates groups", async () => {
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "allow",
      userId: "u1",
      groups: ["u1", "__all__", "team1", "team1"],
    }));
    const result = await handler(event, context);
    expect(receiveResources(result.policyDocuments)).toHaveLength(3);
  });

  it("denies when 300 groups do not fit", async () => {
    const groups = Array.from({ length: 300 }, (_, index) => `g${String(index).padStart(42, "0")}`);
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "allow",
      userId: "u1",
      groups,
    }));
    const result = await handler(event, context);
    expect(result.isAuthenticated).toBe(false);
    expect(result.policyDocuments).toEqual([]);
  });

  it("splits 150 groups into documents of at most 2048 characters", async () => {
    const groups = Array.from({ length: 150 }, (_, index) => `g${String(index).padStart(42, "0")}`);
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "allow",
      userId: "u1",
      groups,
    }));
    const result = await handler(event, context);
    expect(result.isAuthenticated).toBe(true);
    expect(result.policyDocuments.length).toBeGreaterThan(1);
    for (const document of result.policyDocuments) {
      expect(JSON.stringify(document).length).toBeLessThanOrEqual(2048);
    }
  });

  it("clamps an expiresAt in 10s to 300 seconds", async () => {
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "allow",
      userId: "u1",
      expiresAt: new Date(Date.now() + 10_000),
    }));
    const result = await handler(event, context);
    expect(result.disconnectAfterInSeconds).toBe(300);
  });

  it("uses expiresAt when it is earlier than the max connection duration", async () => {
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "allow",
      userId: "u1",
      expiresAt: new Date(Date.now() + 3_600_000),
    }));
    const result = await handler(event, context);
    expect(result.disconnectAfterInSeconds).toBeGreaterThan(3590);
    expect(result.disconnectAfterInSeconds).toBeLessThanOrEqual(3600);
  });

  it("denies an invalid userId", async () => {
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "allow",
      userId: "a/b",
    }));
    const result = await handler(event, context);
    expect(result.isAuthenticated).toBe(false);
    expect(result.principalId).toBe("anonymous");
  });

  it("denies an invalid group", async () => {
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "allow",
      userId: "u1",
      groups: ["+"],
    }));
    expect((await handler(event, context)).isAuthenticated).toBe(false);
  });

  it("denies when authorize returns deny", async () => {
    const handler = createRealtimeAuthorizerHandler(async () => ({
      type: "deny",
      reason: "no session",
    }));
    expect((await handler(event, context)).isAuthenticated).toBe(false);
  });

  it("denies when authorize throws", async () => {
    const handler = createRealtimeAuthorizerHandler(async () => {
      throw new Error("boom");
    });
    const result = await handler(event, context);
    expect(result.isAuthenticated).toBe(false);
    expect(result.policyDocuments).toEqual([]);
  });

  it("never logs the cookie", async () => {
    const log = spyOn(console, "log");
    const handler = createRealtimeAuthorizerHandler(async () => {
      throw new Error("boom");
    });
    await handler(event, context);
    expect(JSON.stringify(log.mock.calls)).not.toContain("REDACTED");
  });
});
