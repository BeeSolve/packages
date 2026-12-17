/* oxlint-disable typescript/no-explicit-any, typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-assertion */
import { describe, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import { isNewDeviceLogin, parseAuthEvent } from "../events.ts";
import { Devices } from "../src/devices.ts";

const maxAge = 31_536_000;

/** In-memory stand-in for the devices table: handles the UpdateItems the module sends (device rows and the marker row). */
function createFakeDynamo(rows: Array<Record<string, unknown>> = []) {
  const send = mock((command: { constructor: { name: string }; input: any }) => {
    const { input } = command;
    if (command.constructor.name !== "UpdateCommand") throw new Error("unexpected command");
    if (input.Key.sk === "#account") {
      const marker = rows.find((row) => row.pk === input.Key.pk && row.sk === "#account");
      if (marker == null) {
        rows.push({ ...input.Key, firstDeviceAt: input.ExpressionAttributeValues[":now"] });
      }
      return Promise.resolve(marker == null ? {} : { Attributes: marker });
    }
    const index = rows.findIndex((row) => row.pk === input.Key.pk && row.sk === input.Key.sk);
    const old = rows[index];
    const values = input.ExpressionAttributeValues;
    const next = {
      ...input.Key,
      count: ((old?.count as number | undefined) ?? 0) + 1,
      firstSeenAt: old?.firstSeenAt ?? values[":now"],
      lastSeenAt: values[":now"],
      expiresAt: values[":expiresAt"],
    };
    if (index === -1) rows.push(next);
    else rows[index] = next;
    return Promise.resolve(old == null ? {} : { Attributes: old });
  });
  return { send: send as any, calls: send.mock.calls as Array<Array<any>>, rows };
}

function createDevices(dynamo: { send: any }) {
  const events = { putEvents: mock(() => Promise.resolve()) };
  const devices = new Devices({ dynamo, tableName: "Devices", events, maxAge });
  return { devices, events };
}

const nowSeconds = () => Math.floor(Date.now() / 1000);
const hash = (token: string) => createHash("sha256").update(token).digest("base64url");
const token = "a".repeat(43);

function track(devices: Devices, overrides: Record<string, unknown> = {}) {
  return devices.trackLogin({
    accountId: "acc-1",
    getEmailAddress: async () => "user@example.com",
    method: "emailCode",
    headers: new Headers(),
    cookieToken: token,
    ...overrides,
  } as Parameters<Devices["trackLogin"]>[0]);
}

describe("Devices.trackLogin", () => {
  test("unknown device emits NewDeviceLogin with raw signals and stores only the hash", async () => {
    const dynamo = createFakeDynamo();
    const { devices, events } = createDevices(dynamo);
    const headers = new Headers({
      "user-agent": "Mozilla/5.0 Test",
      "cloudfront-viewer-address": "203.0.113.7:51234",
      "cloudfront-viewer-asn": "64500",
      "cloudfront-viewer-country": "SK",
      "cloudfront-viewer-country-region": "BL",
      "cloudfront-viewer-city": "Bratislava",
      "cloudfront-is-desktop-viewer": "true",
      "cloudfront-is-mobile-viewer": "false",
    });

    const result = await track(devices, { headers });

    expect(result).toEqual({ token, maxAge });
    const event = (events.putEvents.mock.calls as Array<Array<any>>)[0]?.[0];
    expect(event.type).toBe("NewDeviceLogin");
    expect(event.detail).toMatchObject({
      accountId: "acc-1",
      emailAddress: "user@example.com",
      method: "emailCode",
      isFirstDevice: true,
      deviceHash: hash(token),
      ip: "203.0.113.7",
      asn: "64500",
      country: "SK",
      region: "BL",
      city: "Bratislava",
      userAgent: "Mozilla/5.0 Test",
      desktopViewer: true,
      mobileViewer: false,
      tabletViewer: null,
    });
    expect(new Date(event.detail.occurredAt).toISOString()).toBe(event.detail.occurredAt);

    expect(dynamo.rows).toHaveLength(2);
    const stored = JSON.stringify(dynamo.rows);
    expect(stored).not.toContain(token);
    expect(stored).not.toContain("203.0.113.7");
    expect(stored).not.toContain("Mozilla");
    expect(dynamo.rows[0]).toMatchObject({ pk: "acc-1", sk: hash(token), count: 1 });
  });

  test("UpdateItem uses atomic ADD, ALL_OLD and a rolling expiresAt", async () => {
    const dynamo = createFakeDynamo();
    const { devices } = createDevices(dynamo);
    const before = nowSeconds();

    await track(devices);

    const update = dynamo.calls
      .map((call) => call[0])
      .find((c) => c.constructor.name === "UpdateCommand");
    expect(update.input.TableName).toBe("Devices");
    expect(update.input.Key).toEqual({ pk: "acc-1", sk: hash(token) });
    expect(update.input.UpdateExpression).toContain("ADD #count :one");
    expect(update.input.UpdateExpression).toContain("if_not_exists(firstSeenAt, :now)");
    expect(update.input.ReturnValues).toBe("ALL_OLD");
    expect(update.input.ExpressionAttributeValues[":expiresAt"]).toBeGreaterThanOrEqual(
      before + maxAge,
    );
    expect(update.input.ExpressionAttributeValues[":expiresAt"]).toBeLessThanOrEqual(
      nowSeconds() + maxAge,
    );
  });

  test("known device emits nothing and increments the count", async () => {
    const dynamo = createFakeDynamo([
      { pk: "acc-1", sk: hash(token), count: 1, firstSeenAt: 1, expiresAt: nowSeconds() + 1000 },
    ]);
    const { devices, events } = createDevices(dynamo);

    const result = await track(devices);

    expect(events.putEvents).not.toHaveBeenCalled();
    expect(result).toEqual({ token, maxAge });
    expect(dynamo.rows[0]).toMatchObject({ count: 2, firstSeenAt: 1 });
  });

  test("a row past its expiresAt (TTL lag) counts as a new device", async () => {
    const dynamo = createFakeDynamo([
      { pk: "acc-1", sk: hash(token), count: 5, firstSeenAt: 1, expiresAt: nowSeconds() - 10 },
    ]);
    const { devices, events } = createDevices(dynamo);

    await track(devices);

    expect(events.putEvents).toHaveBeenCalledTimes(1);
  });

  test("missing cookie generates a 32 byte base64url token and is new", async () => {
    const dynamo = createFakeDynamo();
    const { devices, events } = createDevices(dynamo);

    const result = await track(devices, { cookieToken: null });

    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(result.token, "base64url")).toHaveLength(32);
    expect(dynamo.rows[0]?.sk).toBe(hash(result.token));
    expect(events.putEvents).toHaveBeenCalledTimes(1);
  });

  test("malformed cookie value is replaced by a fresh token", async () => {
    const { devices } = createDevices(createFakeDynamo());

    const result = await track(devices, { cookieToken: "not a token!" });

    expect(result.token).not.toBe("not a token!");
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test("cookie from another account is new for this account", async () => {
    const dynamo = createFakeDynamo([
      {
        pk: "other-acc",
        sk: hash(token),
        count: 1,
        firstSeenAt: 1,
        expiresAt: nowSeconds() + 1000,
      },
    ]);
    const { devices, events } = createDevices(dynamo);

    await track(devices);

    expect(events.putEvents).toHaveBeenCalledTimes(1);
    const event = (events.putEvents.mock.calls as Array<Array<any>>)[0]?.[0];
    expect(event.detail.isFirstDevice).toBe(true);
  });

  const commandNames = (dynamo: { calls: Array<Array<any>> }) =>
    dynamo.calls.map((call) => call[0].constructor.name);

  test("known device makes exactly one DynamoDB call: no query, no marker", async () => {
    const dynamo = createFakeDynamo([
      { pk: "acc-1", sk: hash(token), count: 1, firstSeenAt: 1, expiresAt: nowSeconds() + 1000 },
    ]);
    const { devices, events } = createDevices(dynamo);

    await track(devices);

    expect(dynamo.calls).toHaveLength(1);
    expect(commandNames(dynamo)).toEqual(["UpdateCommand"]);
    expect(dynamo.calls[0]?.[0].input.Key).toEqual({ pk: "acc-1", sk: hash(token) });
    expect(events.putEvents).not.toHaveBeenCalled();
  });

  test("new device updates the device row, then the permanent marker row", async () => {
    const dynamo = createFakeDynamo();
    const { devices } = createDevices(dynamo);
    const before = nowSeconds();

    await track(devices);

    expect(commandNames(dynamo)).toEqual(["UpdateCommand", "UpdateCommand"]);
    expect(dynamo.calls[0]?.[0].input.Key).toEqual({ pk: "acc-1", sk: hash(token) });
    const marker = dynamo.calls[1]?.[0].input;
    expect(marker.TableName).toBe("Devices");
    expect(marker.Key).toEqual({ pk: "acc-1", sk: "#account" });
    expect(marker.UpdateExpression).toBe("SET firstDeviceAt = if_not_exists(firstDeviceAt, :now)");
    expect(marker.ReturnValues).toBe("ALL_OLD");
    expect(marker.ExpressionAttributeValues[":now"]).toBeGreaterThanOrEqual(before);
    expect(JSON.stringify(marker)).not.toContain("expiresAt");
    expect(dynamo.rows.find((row) => row.sk === "#account")).not.toHaveProperty("expiresAt");
  });

  test("marker without old Attributes means isFirstDevice true", async () => {
    const { devices, events } = createDevices(createFakeDynamo());

    await track(devices);

    const event = (events.putEvents.mock.calls as Array<Array<any>>)[0]?.[0];
    expect(event.detail.isFirstDevice).toBe(true);
  });

  test("marker with old Attributes means isFirstDevice false, even with no device rows left", async () => {
    const dynamo = createFakeDynamo([{ pk: "acc-1", sk: "#account", firstDeviceAt: 1 }]);
    const { devices, events } = createDevices(dynamo);

    await track(devices);

    const event = (events.putEvents.mock.calls as Array<Array<any>>)[0]?.[0];
    expect(event.detail.isFirstDevice).toBe(false);
    expect(dynamo.rows.find((row) => row.sk === "#account")?.firstDeviceAt).toBe(1);
  });

  test("an expired device row is new and the marker decides isFirstDevice", async () => {
    const dynamo = createFakeDynamo([
      { pk: "acc-1", sk: hash(token), count: 5, firstSeenAt: 1, expiresAt: nowSeconds() - 10 },
      { pk: "acc-1", sk: "#account", firstDeviceAt: 1 },
    ]);
    const { devices, events } = createDevices(dynamo);

    await track(devices);

    expect(commandNames(dynamo)).toEqual(["UpdateCommand", "UpdateCommand"]);
    const event = (events.putEvents.mock.calls as Array<Array<any>>)[0]?.[0];
    expect(event.detail.isFirstDevice).toBe(false);
  });

  test("marker failure still emits the event with isFirstDevice false", async () => {
    const inner = createFakeDynamo();
    const send = mock((command: any) =>
      command.input.Key.sk === "#account"
        ? Promise.reject(new Error("throttled"))
        : inner.send(command),
    );
    const { devices, events } = createDevices({ send });

    const result = await track(devices);

    expect(result).toEqual({ token, maxAge });
    expect(events.putEvents).toHaveBeenCalledTimes(1);
    const event = (events.putEvents.mock.calls as Array<Array<any>>)[0]?.[0];
    expect(event.detail.isFirstDevice).toBe(false);
  });

  test("DynamoDB failure does not throw and still returns the cookie", async () => {
    const { devices, events } = createDevices({ send: () => Promise.reject(new Error("boom")) });

    const result = await track(devices);

    expect(result).toEqual({ token, maxAge });
    expect(events.putEvents).not.toHaveBeenCalled();
  });

  test("putEvents failure does not throw", async () => {
    const dynamo = createFakeDynamo();
    const events = { putEvents: mock(() => Promise.reject(new Error("bus down"))) };
    const devices = new Devices({ dynamo, tableName: "Devices", events, maxAge });

    expect(await track(devices)).toEqual({ token, maxAge });
  });
});

describe("Devices.signalsFromHeaders", () => {
  test("returns nulls when headers are absent", () => {
    expect(Devices.signalsFromHeaders(new Headers())).toMatchObject({
      ip: null,
      asn: null,
      userAgent: null,
      desktopViewer: null,
    });
  });

  test.each([
    ["1.2.3.4:5678", "1.2.3.4"],
    ["[2001:db8::1]:5678", "2001:db8::1"],
    ["1.2.3.4", "1.2.3.4"],
  ])("strips the port from %s", (address, expected) => {
    const headers = new Headers({ "cloudfront-viewer-address": address });
    expect(Devices.signalsFromHeaders(headers).ip).toBe(expected);
  });
});

describe("NewDeviceLogin consumer schema", () => {
  const detail = {
    accountId: "acc-1",
    emailAddress: null,
    occurredAt: new Date().toISOString(),
    method: "passkey",
    isFirstDevice: false,
    deviceHash: "h",
    ip: null,
    asn: null,
    country: "SK",
    region: null,
    city: null,
    userAgent: "UA",
    desktopViewer: true,
    mobileViewer: null,
    tabletViewer: null,
    androidViewer: null,
    iosViewer: null,
    smartTvViewer: null,
  };

  test("parseAuthEvent accepts a NewDeviceLogin and the type guard matches", () => {
    const body = JSON.stringify({ "detail-type": "NewDeviceLogin", source: "s", detail });
    const parsed = parseAuthEvent(body);
    expect(parsed?.["detail-type"]).toBe("NewDeviceLogin");
    expect(isNewDeviceLogin(parsed)).toBe(true);
  });

  test("rejects an unknown method", () => {
    const body = JSON.stringify({
      "detail-type": "NewDeviceLogin",
      source: "s",
      detail: { ...detail, method: "sms" },
    });
    expect(parseAuthEvent(body)).toBeNull();
  });
});
