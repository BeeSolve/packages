import { describe, expect, test } from "bun:test";

process.env.BEESOLVE_AUTH_SDK_HANDLER_ARN = "arn:aws:lambda:eu-central-1:111122223333:function:sdk";

const { parseDeviceHash } = await import("../sdk.ts");
const { Devices } = await import("../src/devices.ts");

const token = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ-_".slice(0, 43);

describe("parseDeviceHash", () => {
  test("returns the hash used as the device sort key", () => {
    expect(token).toHaveLength(43);
    expect(parseDeviceHash(`a=b; __Host-DID=${token}; __Host-SID=sid`)).toBe(
      Devices.hashToken(token),
    );
  });

  test("equals the sort key written by trackLogin", async () => {
    const written: Array<string> = [];
    const dynamo = {
      send: (command: unknown) => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        written.push((command as { input: { Key: { sk: string } } }).input.Key.sk);
        return Promise.resolve({});
      },
    };
    const devices = new Devices({
      dynamo,
      tableName: "Devices",
      events: { putEvents: () => Promise.resolve() },
      maxAge: 60,
    });
    await devices.trackLogin({
      accountId: "acc",
      getEmailAddress: async () => null,
      method: "emailCode",
      headers: new Headers(),
      cookieToken: token,
    });

    expect(written[0]).toBe(parseDeviceHash(`__Host-DID=${token}`) ?? "missing");
  });

  test("returns null without the cookie", () => {
    expect(parseDeviceHash("a=b; __Host-SID=sid")).toBeNull();
    expect(parseDeviceHash(null)).toBeNull();
    expect(parseDeviceHash(undefined)).toBeNull();
    expect(parseDeviceHash("")).toBeNull();
  });

  test("returns null for a malformed token", () => {
    expect(parseDeviceHash("__Host-DID=short")).toBeNull();
    expect(parseDeviceHash(`__Host-DID=${token}x`)).toBeNull();
    expect(parseDeviceHash(`__Host-DID=${token.slice(0, 42)}=`)).toBeNull();
    expect(parseDeviceHash(`__Host-DID=${token.slice(0, 42)}!`)).toBeNull();
    expect(parseDeviceHash("__Host-DID=")).toBeNull();
  });
});
