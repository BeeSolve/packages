/* oxlint-disable typescript/no-explicit-any, typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-assertion */
import { describe, expect, mock, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";

import { Devices } from "../src/devices.ts";
import { passkeyAuthComplete } from "../src/handlers/passkeyAuthComplete.ts";

const rpId = "example.com";
const baseUri = "https://example.com";
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const publicKeySpki = publicKey.export({ format: "der", type: "spki" }).toString("base64url");

function buildRequest() {
  const authData = Buffer.alloc(37);
  createHash("sha256").update(rpId).digest().copy(authData, 0);
  authData[32] = 0x01;
  authData.writeUInt32BE(5, 33);
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge: "chal", origin: baseUri }),
  );
  const signature = sign(
    "SHA256",
    Buffer.concat([authData, createHash("sha256").update(clientDataJSON).digest()]),
    privateKey,
  );
  return {
    token: "tok",
    credentialId: "cred-1",
    response: {
      authenticatorData: authData.toString("base64url"),
      clientDataJSON: clientDataJSON.toString("base64url"),
      signature: signature.toString("base64url"),
    },
  };
}

const passkeyAccount = {
  id: "acc-123",
  username: "cred-1",
  type: "passkey" as const,
  publicKey: publicKeySpki,
  counter: 0,
  transports: [],
  aaguid: "",
  backedUp: false,
  algorithm: -7,
  createdAt: "",
  updatedAt: "",
};

const emailAccount = { id: "acc-123", username: "user@example.com", type: "email" as const };

function createDeps(overrides: Record<string, unknown> = {}) {
  const events = { putEvents: mock((..._args: Array<any>) => Promise.resolve()) };
  const devicesDynamo = {
    send: mock((command: { constructor: { name: string } }): Promise<any> =>
      Promise.resolve(command.constructor.name === "QueryCommand" ? { Items: [] } : {}),
    ),
  };
  return {
    devicesDynamo,
    events,
    actionTokens: { use: mock(() => Promise.resolve({})) },
    accounts: {
      getOne: mock(() => Promise.resolve(passkeyAccount)),
      getMany: mock(() => Promise.resolve([passkeyAccount, emailAccount])),
      updateCounter: mock(() => Promise.resolve()),
    },
    sessions: {
      createOne: mock(() => Promise.resolve({ id: "sid-123", maxAge: 100 })),
    },
    devices: new Devices({
      dynamo: devicesDynamo,
      tableName: "Devices",
      events,
      maxAge: 31_536_000,
    }),
    requestBody: () => Promise.resolve(buildRequest()),
    headers: new Headers({ "user-agent": "UA/2.0" }),
    rpId,
    baseUri,
    ...overrides,
  } as any;
}

describe("passkeyAuthComplete device tracking", () => {
  test("new device sets __Host-DID and emits NewDeviceLogin with the account email", async () => {
    const deps = createDeps();

    const res = await passkeyAuthComplete(deps);

    expect(res.status).toBe(303);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.includes("sid-123"))).toBe(true);
    expect(cookies.some((c) => /^__Host-DID=[\w-]{43};/.test(c))).toBe(true);
    const event = deps.events.putEvents.mock.calls
      .map((call: Array<any>) => call[0])
      .find((e: any) => e.type === "NewDeviceLogin");
    expect(event.detail).toMatchObject({
      accountId: "acc-123",
      emailAddress: "user@example.com",
      method: "passkey",
      isFirstDevice: true,
      userAgent: "UA/2.0",
    });
  });

  test("known device emits no NewDeviceLogin", async () => {
    const token = "k".repeat(43);
    const deps = createDeps({ headers: new Headers({ cookie: `__Host-DID=${token}` }) });
    deps.devicesDynamo.send.mockImplementation((command: { constructor: { name: string } }) =>
      Promise.resolve(
        command.constructor.name === "QueryCommand"
          ? { Items: [{}] }
          : { Attributes: { expiresAt: Math.floor(Date.now() / 1000) + 1000 } },
      ),
    );

    const res = await passkeyAuthComplete(deps);

    expect(res.headers.getSetCookie().some((c) => c.startsWith(`__Host-DID=${token};`))).toBe(true);
    const types = deps.events.putEvents.mock.calls.map((call: Array<any>) => call[0]?.type);
    expect(types).not.toContain("NewDeviceLogin");
  });

  test("tracking failures still return the normal login response", async () => {
    const deps = createDeps();
    deps.devicesDynamo.send.mockImplementation(() => Promise.reject(new Error("dynamo down")));

    const res = await passkeyAuthComplete(deps);

    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie().some((c) => c.includes("sid-123"))).toBe(true);
  });

  test("putEvents failure for NewDeviceLogin still returns the normal login response", async () => {
    const deps = createDeps();
    deps.events.putEvents.mockImplementation((...args: Array<any>) =>
      args[0]?.type === "NewDeviceLogin"
        ? Promise.reject(new Error("bus down"))
        : Promise.resolve(),
    );

    const res = await passkeyAuthComplete(deps);

    expect(res.status).toBe(303);
  });
});
