import { afterAll, beforeEach, describe, expect, it, mock, setSystemTime, spyOn } from "bun:test";

import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import type { VerifyResult } from "@beesolve/auth-service/sessionAuthorizer";
import type { APIGatewayProxyEventV2, Context } from "aws-lambda";

import { clientErrorLimits, reportRateLimitPerHour } from "../src/model.ts";

Object.assign(process.env, {
  CLIENT_ERRORS_TABLE_NAME: "errors",
  CLIENT_ERRORS_TTL_DAYS: "7",
  ORIGIN_TOKEN: "token",
  BEESOLVE_AUTH_SESSIONS_TABLE_NAME: "sessions",
  BEESOLVE_AUTH_SESSIONS_USER_ID_INDEX_NAME: "userId",
  BEESOLVE_AUTH_SESSION_MAX_AGE: "100",
  BEESOLVE_AUTH_SESSION_REFRESH_DRIFT: "10",
  BEESOLVE_AUTH_SESSION_REFRESH_INTERVAL: "10",
});

interface SentInput {
  Item?: Record<string, unknown>;
  ExpressionAttributeValues?: Record<string, number>;
}

const now = new Date("2026-03-10T12:34:56.000Z");
const validResult: VerifyResult = {
  type: "valid",
  validSession: {
    userId: "user-1",
    sessionId: "s",
    expiresAt: "2030-01-01T00:00:00.000Z",
    impersonating: false,
  },
};

let sent: Array<SentInput> = [];
let rateCount = 0;
let failPut = false;
let verifyResult: VerifyResult = validResult;

const dynamoSend = mock((command: { constructor: { name: string }; input: SentInput }) => {
  if (command.constructor.name === "UpdateCommand") {
    const limit = command.input.ExpressionAttributeValues?.[":limit"] ?? 0;
    if (rateCount >= limit) {
      return Promise.reject(new ConditionalCheckFailedException({ message: "x", $metadata: {} }));
    }
    rateCount += 1;
    return Promise.resolve({});
  }
  if (failPut) return Promise.reject(new Error("dynamo down"));
  sent.push(command.input);
  return Promise.resolve({});
});

const realDynamoHelpers = await import("@beesolve/dynamo-helpers");
void mock.module("@beesolve/dynamo-helpers", () => ({
  ...realDynamoHelpers,
  toDynamoClient: () => ({ send: dynamoSend }),
}));

const realAuthorizer = await import("@beesolve/auth-service/sessionAuthorizer");
void mock.module("@beesolve/auth-service/sessionAuthorizer", () => ({
  ...realAuthorizer,
  SessionAuthorizer: class {
    readonly verify = (props: { cookieHeader: string | null }) =>
      Promise.resolve(
        props.cookieHeader == null
          ? ({ type: "invalid", error: "Invalid cookie." } satisfies VerifyResult)
          : verifyResult,
      );
  },
}));

const { handler } = await import("../src/report.ts");

const report = { source: "window", message: "boom", url: "https://example.com/a" };

interface PostOptions {
  readonly method?: string;
  readonly cookie?: boolean;
  readonly token?: boolean;
}

function makeEvent(body: string, options: PostOptions = {}): APIGatewayProxyEventV2 {
  const method = options.method ?? "POST";
  return {
    version: "2.0",
    routeKey: `${method} /report-error`,
    rawPath: "/report-error",
    rawQueryString: "",
    headers: {
      host: "example.com",
      "user-agent": "test-agent",
      "cloudfront-viewer-country": "CZ",
      ...(options.token === false ? {} : { "x-origin-token": "token" }),
    },
    cookies: options.cookie === false ? [] : ["__Host-SID=abc"],
    requestContext: {
      accountId: "123",
      apiId: "abc",
      domainName: "example.com",
      domainPrefix: "abc",
      http: {
        method,
        path: "/report-error",
        protocol: "HTTP/1.1",
        sourceIp: "1.2.3.4",
        userAgent: "test-agent",
      },
      requestId: "req1",
      routeKey: `${method} /report-error`,
      stage: "$default",
      time: "10/Mar/2026:12:34:56 +0000",
      timeEpoch: now.getTime(),
    },
    body: method === "GET" ? undefined : body,
    isBase64Encoded: false,
  };
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the handler does not read the context
const context = {} as Context;

async function post(body: string, options: PostOptions = {}) {
  const result = await handler(makeEvent(body, options), context, () => {});
  if (result == null || typeof result === "string") throw new Error("Unexpected handler result");
  return result;
}

async function expectSilent(body: string, options: PostOptions = {}): Promise<void> {
  const result = await post(body, options);
  expect(result.statusCode).toBe(204);
  expect(result.body ?? "").toBe("");
}

describe("report handler", () => {
  beforeEach(() => {
    sent = [];
    rateCount = 0;
    failPut = false;
    verifyResult = validResult;
    dynamoSend.mockClear();
    setSystemTime(now);
    spyOn(console, "error").mockImplementation(() => {});
  });

  afterAll(() => {
    setSystemTime();
  });

  it("stores one event for a valid session", async () => {
    await expectSilent(JSON.stringify(report));

    expect(sent).toHaveLength(1);
    const item = sent[0]?.Item;
    expect(item?.pk).toBe("DAY#2026-03-10");
    expect(String(item?.sk)).toStartWith("2026-03-10T12:34:56.000Z#");
    expect(item?.userId).toBe("user-1");
    expect(item?.userAgent).toBe("test-agent");
    expect(item?.country).toBe("CZ");
    expect(item?.message).toBe("boom");
    expect(item?.ttl).toBe(now.getTime() / 1000 + 7 * 86400);
  });

  it("truncates over-long fields instead of rejecting", async () => {
    const message = "m".repeat(clientErrorLimits.message + 500);

    await expectSilent(JSON.stringify({ ...report, message }));

    expect(sent[0]?.Item?.message).toBe("m".repeat(clientErrorLimits.message));
  });

  it("drops a request without a cookie", async () => {
    await expectSilent(JSON.stringify(report), { cookie: false });
    expect(dynamoSend).not.toHaveBeenCalled();
  });

  it("drops an invalid session", async () => {
    verifyResult = { type: "expired", expiredAt: "2020-01-01T00:00:00.000Z" };

    await expectSilent(JSON.stringify(report));
    expect(dynamoSend).not.toHaveBeenCalled();
  });

  it("drops invalid JSON without logging the payload", async () => {
    await expectSilent("{secret-nope");

    expect(sent).toHaveLength(0);
    expect(JSON.stringify(errorCalls())).not.toContain("secret-nope");
  });

  it("drops a body with the wrong shape", async () => {
    await expectSilent(JSON.stringify({ source: "other", message: 1 }));
    await expectSilent(JSON.stringify([report]));
    expect(sent).toHaveLength(0);
  });

  it("drops a body over 16 KB", async () => {
    await expectSilent(JSON.stringify({ ...report, stack: "s".repeat(17 * 1024) }));
    expect(sent).toHaveLength(0);
  });

  it("drops a non-POST request", async () => {
    await expectSilent("", { method: "GET" });
    expect(dynamoSend).not.toHaveBeenCalled();
  });

  it("answers 204 and logs when DynamoDB fails", async () => {
    failPut = true;

    await expectSilent(JSON.stringify(report));
    expect(console.error).toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it("drops the report after the hourly limit", async () => {
    for (let index = 0; index < reportRateLimitPerHour + 1; index += 1) {
      await expectSilent(JSON.stringify(report));
    }

    expect(sent).toHaveLength(reportRateLimitPerHour);
  });

  it("rejects a request without the origin token with 403", async () => {
    const result = await post(JSON.stringify(report), { token: false });

    expect(result.statusCode).toBe(403);
    expect(dynamoSend).not.toHaveBeenCalled();
  });
});

function errorCalls(): Array<Array<unknown>> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- spy installed in beforeEach
  return (console.error as unknown as { mock: { calls: Array<Array<unknown>> } }).mock.calls;
}
