import { describe, expect, it } from "bun:test";

import * as v from "valibot";

import {
  broadcastGroup,
  defineChannel,
  isTopicSafeId,
  parsePayload,
  parseTopic,
  RealtimePayloadError,
  toSubscriptionFilter,
  toTopic,
} from "../index.ts";

const orderSchema = v.object({ id: v.string(), total: v.pipe(v.string(), v.transform(Number)) });

describe("defineChannel", () => {
  it.each(["orders", "orders/paid", "a-b_c/D1", "a/b/c/d/e/f"])("accepts %s", (name) => {
    expect(defineChannel({ name, schema: orderSchema }).name).toBe(name);
  });

  it.each(["", "a+", "+", "#", "a/#", "a//b", "/a", "a/", "a/b/c/d/e/f/g", "ünï", "a b", "a.b"])(
    "rejects %j",
    (name) => {
      expect(() => defineChannel({ name, schema: orderSchema })).toThrow("Invalid channel name");
    },
  );

  it("keeps the schema and name types", () => {
    const channel = defineChannel({ name: "orders", schema: orderSchema });
    const name = "orders" satisfies typeof channel.name;
    expect(name).toBe(channel.name);
    expect(channel.schema).toBe(orderSchema);
  });
});

describe("parsePayload", () => {
  const schema = v.object({ id: v.string(), count: v.pipe(v.string(), v.transform(Number)) });

  it("returns the validated output with the inferred type", async () => {
    const output = await parsePayload({ schema, value: { id: "a", count: "3" } });
    const typed = output satisfies { id: string; count: number };
    expect(typed).toEqual({ id: "a", count: 3 });
  });

  it("supports async schemas", async () => {
    const asyncSchema = v.pipeAsync(
      v.string(),
      v.checkAsync(async (value) => value === "ok", "not ok"),
    );
    expect(await parsePayload({ schema: asyncSchema, value: "ok" })).toBe("ok");
    expect(parsePayload({ schema: asyncSchema, value: "no" })).rejects.toThrow("not ok");
  });

  it("throws RealtimePayloadError listing every issue", async () => {
    const error = await parsePayload({ schema, value: { id: 1, count: 2 } }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RealtimePayloadError);
    if (!(error instanceof RealtimePayloadError)) throw new Error("unreachable");
    expect(error.issues).toHaveLength(2);
    expect(error.message).toBe(
      `Invalid realtime payload: ${error.issues.map((issue) => issue.message).join("; ")}`,
    );
    expect(error.name).toBe("RealtimePayloadError");
  });
});

describe("isTopicSafeId", () => {
  it("accepts safe ids", () => {
    expect(isTopicSafeId("user-1_A")).toBe(true);
    expect(isTopicSafeId("a".repeat(128))).toBe(true);
    expect(isTopicSafeId(broadcastGroup)).toBe(true);
  });

  it.each(["", "a".repeat(129), "a/b", "a+", "#", "a b", "ü"])("rejects %j", (value) => {
    expect(isTopicSafeId(value)).toBe(false);
  });
});

describe("topics", () => {
  it("builds topics and filters", () => {
    expect(toTopic({ scope: "app-dev", group: "u1", channel: "orders/paid" })).toBe(
      "app-dev/u1/orders/paid",
    );
    expect(toSubscriptionFilter({ scope: "app-dev", channel: "orders/paid" })).toBe(
      "app-dev/+/orders/paid",
    );
  });

  it("round trips through parseTopic", () => {
    for (const group of ["u1", broadcastGroup, "team_7"]) {
      const topic = toTopic({ scope: "app", group, channel: "a/b/c" });
      expect(parseTopic({ scope: "app", topic })).toEqual({ group, channel: "a/b/c" });
    }
  });

  it("returns null for foreign scopes and malformed topics", () => {
    expect(parseTopic({ scope: "app", topic: "other/u1/orders" })).toBeNull();
    expect(parseTopic({ scope: "app", topic: "app2/u1/orders" })).toBeNull();
    expect(parseTopic({ scope: "app", topic: "app/u1" })).toBeNull();
    expect(parseTopic({ scope: "app", topic: "app//orders" })).toBeNull();
    expect(parseTopic({ scope: "app", topic: "app/u1/a/b/c/d/e/f/g" })).toBeNull();
    expect(parseTopic({ scope: "app", topic: "app/+/orders" })).toBeNull();
    expect(parseTopic({ scope: "a/b", topic: "a/b/u1/orders" })).toBeNull();
  });

  it("rejects unsafe ids and channels", () => {
    expect(() => toTopic({ scope: "a/b", group: "u1", channel: "orders" })).toThrow("scope");
    expect(() => toTopic({ scope: "app", group: "u+1", channel: "orders" })).toThrow("group");
    expect(() => toTopic({ scope: "app", group: "", channel: "orders" })).toThrow("group");
    expect(() => toTopic({ scope: "app", group: "u1", channel: "a#" })).toThrow("channel");
    expect(() => toSubscriptionFilter({ scope: "", channel: "orders" })).toThrow("scope");
    expect(() => toSubscriptionFilter({ scope: "app", channel: "a//b" })).toThrow("channel");
  });

  it("throws when the topic reaches 256 bytes", () => {
    const scope = "s".repeat(20);
    const group = "g".repeat(20);
    const tooLong = ["a".repeat(75), "b".repeat(75), "c".repeat(75)].join("/");
    expect(() => toTopic({ scope, group, channel: tooLong })).toThrow("256");
    const fits = ["a".repeat(75), "b".repeat(75), "c".repeat(50)].join("/");
    expect(toTopic({ scope, group, channel: fits }).length).toBeLessThan(256);
    const longFilterChannel = ["a".repeat(45), "b".repeat(45), "c".repeat(45)].join("/");
    expect(() =>
      toSubscriptionFilter({ scope: "s".repeat(128), channel: longFilterChannel }),
    ).toThrow("256");
  });
});
