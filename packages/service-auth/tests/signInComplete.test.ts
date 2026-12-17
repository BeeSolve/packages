/* oxlint-disable typescript/no-explicit-any */
import { describe, expect, mock, test } from "bun:test";

import {
  ExpiredTokenError,
  TokenDoesNotExistError,
  TokenInvalidError,
} from "@beesolve/action-tokens/model";

import { Devices } from "../src/devices.ts";
import { signInComplete } from "../src/handlers/signInComplete.ts";

const mockTokenResult = {
  owner: "tok",
  action: "signInRequest",
  value: "123456",
  remainingUses: 3,
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  data: { emailAddress: "user@example.com" },
};

const mockAccount = {
  id: "acc-123",
  username: "user@example.com",
  type: "email" as const,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const mockSession = {
  id: "sid-123",
  sessionId: "sess-123",
  userId: "acc-123",
  startedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 2_592_000_000).toISOString(),
  updatedAt: new Date().toISOString(),
  data: {},
  maxAge: 2_592_000,
};

function createDeps(overrides: Record<string, unknown> = {}) {
  const events = { putEvents: mock(() => Promise.resolve()) };
  const devicesDynamo = {
    send: mock((command: { constructor: { name: string } }): Promise<any> =>
      Promise.resolve(command.constructor.name === "QueryCommand" ? { Items: [] } : {}),
    ),
  };
  return {
    devicesDynamo,
    actionTokens: {
      use: mock(() => Promise.resolve(mockTokenResult)),
    },
    sessions: { createOne: mock(() => Promise.resolve(mockSession)) },
    accounts: {
      getOne: mock(() => Promise.resolve(mockAccount)),
      createNew: mock(() => Promise.resolve(mockAccount)),
    },
    events,
    devices: new Devices({
      dynamo: devicesDynamo,
      tableName: "Devices",
      events,
      maxAge: 31_536_000,
    }),
    headers: new Headers(),
    requestBody: () => Promise.resolve({ code: "123456", token: "tok" }),
    allowSignUp: false,
    dataToken: undefined,
    ...overrides,
  };
}

const deviceToken = "d".repeat(43);

// oxlint-disable-next-line typescript/no-explicit-any
function mockCalls(fn: { mock: { calls: Array<Array<any>> } }): Array<Array<any>> {
  return fn.mock.calls;
}

describe("signInComplete", () => {
  test("known email creates a session and sets cookie", async () => {
    const deps = createDeps();
    const res = await signInComplete(deps);

    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toContain("sid-123");
    expect(mockCalls(deps.sessions.createOne).length).toBe(1);

    const emittedTypes = mockCalls(deps.events.putEvents).map((call) => call[0]?.type);
    expect(emittedTypes).not.toContain("UnsuccessfulAuth");
  });

  test("known email with json accept returns 200 with cookie", async () => {
    const deps = createDeps({ headers: new Headers({ accept: "application/json" }) });
    const res = await signInComplete(deps);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.redirectTo).toBe("/");
    expect(res.headers.get("set-cookie")).toContain("sid-123");
  });

  test("unknown email with allowSignUp=false emits emailNotRegistered and does not leak", async () => {
    const deps = createDeps({
      accounts: {
        getOne: mock(() => Promise.reject(new Error("not found"))),
        createNew: mock(() => Promise.resolve(mockAccount)),
      },
    });
    const res = await signInComplete(deps);

    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(mockCalls(deps.sessions.createOne).length).toBe(0);

    const event = mockCalls(deps.events.putEvents)[0]?.[0];
    expect(event.type).toBe("UnsuccessfulAuth");
    expect(event.detail.code).toBe("emailNotRegistered");
    expect(event.detail.emailAddress).toBe("user@example.com");
  });

  test("unknown email with allowSignUp=false and json accept returns 200 without cookie", async () => {
    const deps = createDeps({
      allowSignUp: false,
      headers: new Headers({ accept: "application/json" }),
      accounts: {
        getOne: mock(() => Promise.reject(new Error("not found"))),
        createNew: mock(() => Promise.resolve(mockAccount)),
      },
    });
    const res = await signInComplete(deps);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(body).not.toContain("Email not registered");
  });

  test("unknown email with allowSignUp=true creates account, session, and emits EmailAddressVerified", async () => {
    const deps = createDeps({
      allowSignUp: true,
      accounts: {
        getOne: mock(() => Promise.reject(new Error("not found"))),
        createNew: mock(() => Promise.resolve(mockAccount)),
      },
    });
    const res = await signInComplete(deps);

    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toContain("sid-123");
    expect(mockCalls(deps.accounts.createNew).length).toBe(1);
    expect(mockCalls(deps.sessions.createOne).length).toBe(1);

    const emittedTypes = mockCalls(deps.events.putEvents).map((call) => call[0]?.type);
    expect(emittedTypes).toContain("EmailAddressVerified");
  });

  test("invalid token emits invalidToken and rethrows", async () => {
    const deps = createDeps({
      actionTokens: {
        use: mock(() => Promise.reject(new TokenInvalidError("Invalid code."))),
      },
    });

    expect(signInComplete(deps)).rejects.toBeInstanceOf(TokenInvalidError);

    await signInComplete(deps).catch(() => {});
    const event = mockCalls(deps.events.putEvents)[0]?.[0];
    expect(event.type).toBe("UnsuccessfulAuth");
    expect(event.detail.code).toBe("invalidToken");
  });

  test("a token that no longer exists is reported as an expired code", async () => {
    const deps = createDeps({
      actionTokens: {
        use: mock(() => Promise.reject(new TokenDoesNotExistError("Token not found."))),
      },
    });

    const error = await signInComplete(deps).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ExpiredTokenError);
    expect(error).toMatchObject({ message: "Token has expired." });
    const event = mockCalls(deps.events.putEvents)[0]?.[0];
    expect(event.type).toBe("UnsuccessfulAuth");
    expect(event.detail.code).toBe("invalidToken");
  });

  test("new device sets __Host-DID and emits NewDeviceLogin with raw signals", async () => {
    const deps = createDeps({
      headers: new Headers({
        "user-agent": "UA/1.0",
        "cloudfront-viewer-address": "198.51.100.4:4000",
        "cloudfront-viewer-country": "CZ",
      }),
    });

    const res = await signInComplete(deps);

    expect(res.status).toBe(303);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.includes("sid-123"))).toBe(true);
    expect(
      cookies.some((c) =>
        /^__Host-DID=[\w-]{43}; HttpOnly; Max-Age=31536000; SameSite=Lax/.test(c),
      ),
    ).toBe(true);
    const event = mockCalls(deps.events.putEvents)
      .map((call) => call[0])
      .find((e) => e.type === "NewDeviceLogin");
    expect(event.detail).toMatchObject({
      accountId: "acc-123",
      emailAddress: "user@example.com",
      method: "emailCode",
      isFirstDevice: true,
      ip: "198.51.100.4",
      country: "CZ",
      userAgent: "UA/1.0",
    });
  });

  test("known device refreshes the cookie and emits no NewDeviceLogin", async () => {
    const deps = createDeps({
      headers: new Headers({ cookie: `__Host-DID=${deviceToken}` }),
    });
    deps.devicesDynamo.send.mockImplementation((command: { constructor: { name: string } }) =>
      Promise.resolve(
        command.constructor.name === "QueryCommand"
          ? { Items: [{}] }
          : { Attributes: { expiresAt: Math.floor(Date.now() / 1000) + 1000 } },
      ),
    );

    const res = await signInComplete(deps);

    expect(res.headers.getSetCookie().some((c) => c.startsWith(`__Host-DID=${deviceToken};`))).toBe(
      true,
    );
    const types = mockCalls(deps.events.putEvents).map((call) => call[0]?.type);
    expect(types).not.toContain("NewDeviceLogin");
  });

  test("a second device for the account has isFirstDevice false", async () => {
    const deps = createDeps();
    deps.devicesDynamo.send.mockImplementation((command: { constructor: { name: string } }) =>
      Promise.resolve(command.constructor.name === "QueryCommand" ? { Items: [{}] } : {}),
    );

    await signInComplete(deps);

    const event = mockCalls(deps.events.putEvents)
      .map((call) => call[0])
      .find((e) => e.type === "NewDeviceLogin");
    expect(event.detail.isFirstDevice).toBe(false);
  });

  test("DynamoDB failure in device tracking still completes the login", async () => {
    const deps = createDeps();
    deps.devicesDynamo.send.mockImplementation(() => Promise.reject(new Error("dynamo down")));

    const res = await signInComplete(deps);

    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie().some((c) => c.includes("sid-123"))).toBe(true);
  });

  test("putEvents failure for NewDeviceLogin still completes the login", async () => {
    const deps = createDeps();
    deps.events.putEvents.mockImplementation(() => Promise.reject(new Error("bus down")));

    const res = await signInComplete(deps);

    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie().some((c) => c.includes("sid-123"))).toBe(true);
  });

  test("unregistered email does not track a device", async () => {
    const deps = createDeps({
      accounts: {
        getOne: mock(() => Promise.reject(new Error("none"))),
        createNew: mock(() => Promise.resolve(mockAccount)),
      },
    });

    const res = await signInComplete(deps);

    expect(deps.devicesDynamo.send).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie().some((c) => c.startsWith("__Host-DID"))).toBe(false);
  });
});
