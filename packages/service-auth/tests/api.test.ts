import { describe, expect, mock, test } from "bun:test";

const expiredItem = {
  id: "expired-sid",
  sessionId: "logical",
  userId: "user-1",
  startedAt: new Date(Date.now() - 86_400_000).toISOString(),
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  expiresAt: Math.round((Date.now() - 60_000) / 1000),
};
const validItem = {
  ...expiredItem,
  id: "valid-sid",
  expiresAt: Math.round((Date.now() + 3_600_000) / 1000),
};

const send = mock(
  (command: { input: { Key?: { id: string } } }): Promise<{ Item?: typeof expiredItem }> =>
    Promise.resolve({
      Item: command.input.Key?.id === "valid-sid" ? validItem : expiredItem,
    }),
);

void mock.module("../src/dynamo.ts", () => ({ toDynamoClient: () => ({ send }) }));
Object.assign(process.env, {
  STAGE: "test",
  SESSIONS_TABLE_NAME: "sessions",
  SESSIONS_USER_ID_INDEX_NAME: "idx",
  ACCOUNTS_TABLE_NAME: "accounts",
  ACCOUNTS_REVERSE_INDEX_NAME: "rev",
  DEVICES_TABLE_NAME: "devices",
  EVENT_BUS_ARN: "arn:aws:events:eu-west-1:123456789012:event-bus/default",
  BASE_URI: "https://app.example.com",
  ALLOW_SIGN_UP: "false",
  EVENT_SOURCE: "test",
  RP_ID: "example.com",
  ALLOWED_ORIGINS: "https://app.example.com,https://fr.example.com",
  AWS_REGION: "eu-west-1",
  BEESOLVE_ACTION_TOKENS_TABLE_NAME: "tokens",
  BEESOLVE_ACTION_TOKENS_INDEX_NAME: "tokens-idx",
  BEESOLVE_TASKS_MAIN_QUEUE_URL: "https://sqs.eu-west-1.amazonaws.com/123456789012/q",
});

const { default: api } = await import("../api.ts");

function post(path: string, sid: string, origin?: string) {
  return api.fetch(
    new Request(`https://app.example.com${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `__Host-SID=${sid}`,
        ...(origin == null ? {} : { origin }),
      },
      body: "{}",
    }),
  );
}

describe("passkey registration session resolution", () => {
  test("rejects an expired session", async () => {
    const response = await post("/auth/passkey/registerOptions", "expired-sid");

    expect(response.status).toBe(401);
  });

  test("rejects an unknown session", async () => {
    send.mockImplementationOnce(() => Promise.resolve({}));

    const response = await post("/auth/passkey/registerOptions", "missing-sid");

    expect(response.status).toBe(401);
  });
});

describe("allowedOrigins", () => {
  test("rejects a listed-out origin with 403", async () => {
    const response = await post("/auth/signOut", "valid-sid", "https://evil.example.net");

    expect(response.status).toBe(403);
  });

  test("lets a listed origin through", async () => {
    const response = await post(
      "/auth/passkey/registerOptions",
      "expired-sid",
      "https://fr.example.com",
    );

    expect(response.status).toBe(401);
  });

  test("lets a request without Origin through", async () => {
    const response = await post("/auth/passkey/registerOptions", "expired-sid");

    expect(response.status).toBe(401);
  });
});
