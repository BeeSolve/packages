import { afterEach, describe, expect, it } from "bun:test";

import type { PublishCommand } from "@aws-sdk/client-iot-data-plane";
import { defineChannel, parseChunk } from "@beesolve/realtime-core";
import * as v from "valibot";

import { createRealtimePublisher } from "../publish.ts";

const channel = defineChannel({
  name: "orders/paid",
  schema: v.object({ orderId: v.string(), amount: v.pipe(v.string(), v.transform(Number)) }),
});

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

function createFakeClient(props: { failTopics?: ReadonlyArray<string> } = {}) {
  const commands: Array<PublishCommand> = [];
  return {
    commands,
    async send(command: PublishCommand): Promise<unknown> {
      commands.push(command);
      if (props.failTopics?.includes(command.input.topic ?? "")) {
        throw new Error(`boom ${command.input.topic}`);
      }
      return {};
    },
  };
}

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("Expected the promise to reject");
}

function payloadText(command: PublishCommand | undefined): string {
  const payload = command?.input.payload;
  return payload instanceof Uint8Array ? Buffer.from(payload).toString() : "";
}

function topics(commands: ReadonlyArray<PublishCommand>): Array<string | undefined> {
  return commands.map((command) => command.input.topic);
}

describe("createRealtimePublisher", () => {
  it("publishes to a single user", async () => {
    const client = createFakeClient();
    const publisher = createRealtimePublisher({ scope: "app", client });
    await publisher.publish({
      channel,
      to: { userId: "user1" },
      payload: { orderId: "o1", amount: "42" },
    });
    expect(topics(client.commands)).toEqual(["app/user1/orders/paid"]);
    const [command] = client.commands;
    expect(command?.input.qos).toBe(1);
    expect(command?.input.payload).toEqual(
      Buffer.from(JSON.stringify({ orderId: "o1", amount: 42 })),
    );
  });

  it("publishes to deduplicated users", async () => {
    const client = createFakeClient();
    const publisher = createRealtimePublisher({ scope: "app", client });
    await publisher.publish({
      channel,
      to: { userIds: ["a", "b", "a"] },
      payload: { orderId: "o1", amount: "1" },
    });
    expect(topics(client.commands)).toEqual(["app/a/orders/paid", "app/b/orders/paid"]);
  });

  it("publishes to a group", async () => {
    const client = createFakeClient();
    const publisher = createRealtimePublisher({ scope: "app", client });
    await publisher.publish({
      channel,
      to: { group: "team1" },
      payload: { orderId: "o1", amount: "1" },
    });
    expect(topics(client.commands)).toEqual(["app/team1/orders/paid"]);
  });

  it("publishes to broadcast", async () => {
    const client = createFakeClient();
    const publisher = createRealtimePublisher({ scope: "app", client });
    await publisher.publish({
      channel,
      to: { broadcast: true },
      payload: { orderId: "o1", amount: "1" },
    });
    expect(topics(client.commands)).toEqual(["app/__all__/orders/paid"]);
  });

  it("rejects unsafe ids without sending", async () => {
    const client = createFakeClient();
    const publisher = createRealtimePublisher({ scope: "app", client });
    const error = await rejection(
      publisher.publish({
        channel,
        to: { userIds: ["ok", "bad/id"] },
        payload: { orderId: "o1", amount: "1" },
      }),
    );
    expect(error.message).toContain("Invalid realtime id");
    expect(client.commands).toHaveLength(0);
  });

  it("sends nothing for an invalid payload", async () => {
    const client = createFakeClient();
    const publisher = createRealtimePublisher({ scope: "app", client });
    const error = await rejection(
      publisher.publish({
        channel,
        to: { userId: "user1" },
        // @ts-expect-error orderId must be a string
        payload: { orderId: 1, amount: "1" },
      }),
    );
    expect(error.message).toContain("");
    expect(client.commands).toHaveLength(0);
  });

  it("rejects payloads above maxPayloadBytes", async () => {
    const client = createFakeClient();
    const bigChannel = defineChannel({ name: "big", schema: v.string() });
    const publisher = createRealtimePublisher({ scope: "app", client, maxPayloadBytes: 1024 });
    const error = await rejection(
      publisher.publish({
        channel: bigChannel,
        to: { userId: "user1" },
        payload: "x".repeat(2048),
      }),
    );
    expect(error.message).toContain("maximum");
    expect(client.commands).toHaveLength(0);
  });

  it("rejects maxChunkBytes above the AWS limit", () => {
    expect(() => createRealtimePublisher({ scope: "app", maxChunkBytes: 129 * 1024 })).toThrow(
      "maxChunkBytes",
    );
  });

  it("splits a payload above 128 KB into chunks below 128 KB", async () => {
    const client = createFakeClient();
    const bigChannel = defineChannel({ name: "big", schema: v.string() });
    const publisher = createRealtimePublisher({ scope: "app", client });
    const text = 'héllo "😀" '.repeat(40_000);
    await publisher.publish({ channel: bigChannel, to: { userId: "user1" }, payload: text });

    const messages = client.commands.map((command) => payloadText(command));
    expect(messages.length).toBeGreaterThan(3);
    for (const message of messages)
      expect(Buffer.byteLength(message)).toBeLessThanOrEqual(100 * 1024);
    const chunks = messages.map((message) => parseChunk(message));
    expect(new Set(chunks.map((chunk) => chunk?.id)).size).toBe(1);
    expect(chunks.map((chunk) => chunk?.seq)).toEqual(messages.map((_, index) => index));
    expect(chunks.every((chunk) => chunk?.total === messages.length)).toBe(true);
    const body = chunks.map((chunk) => chunk?.data).join("");
    expect(JSON.parse(body)).toBe(text);
    expect(chunks[0]?.len).toBe(Buffer.byteLength(body));
  });

  it("rejects a maxChunkBytes too small for the envelope", () => {
    expect(() => createRealtimePublisher({ scope: "app", maxChunkBytes: 50 })).toThrow("too small");
  });

  it("splits once and sends the same chunks to every topic", async () => {
    const client = createFakeClient();
    const bigChannel = defineChannel({ name: "big", schema: v.string() });
    const publisher = createRealtimePublisher({ scope: "app", client, maxChunkBytes: 4096 });
    await publisher.publish({
      channel: bigChannel,
      to: { userIds: ["a", "b"] },
      payload: "x".repeat(10_000),
    });
    const of = (topic: string) =>
      client.commands.filter((c) => c.input.topic === topic).map((c) => payloadText(c));
    expect(of("app/a/big")).toEqual(of("app/b/big"));
  });

  it("retries a failed chunk once before giving up", async () => {
    const client = createFakeClient();
    const original = client.send.bind(client);
    let calls = 0;
    client.send = async (command: PublishCommand) => {
      if (++calls === 2) throw new Error("transient");
      return original(command);
    };
    const bigChannel = defineChannel({ name: "big", schema: v.string() });
    const publisher = createRealtimePublisher({ scope: "app", client, maxChunkBytes: 4096 });
    await publisher.publish({
      channel: bigChannel,
      to: { userId: "a" },
      payload: "x".repeat(10_000),
    });
    const chunks = client.commands.map((c) => parseChunk(payloadText(c)));
    expect(chunks.map((chunk) => chunk?.seq)).toEqual(chunks.map((_, index) => index));
    expect(chunks).toHaveLength(chunks[0]?.total ?? -1);
  });

  it("sends the first chunk twice at most when a topic keeps failing", async () => {
    const client = createFakeClient({ failTopics: ["app/a/big"] });
    const bigChannel = defineChannel({ name: "big", schema: v.string() });
    const publisher = createRealtimePublisher({ scope: "app", client, maxChunkBytes: 4096 });
    await rejection(
      publisher.publish({ channel: bigChannel, to: { userId: "a" }, payload: "x".repeat(10_000) }),
    );
    expect(client.commands).toHaveLength(2);
  });

  it("uses one id per publish and sends chunks of each topic in order", async () => {
    const client = createFakeClient();
    const bigChannel = defineChannel({ name: "big", schema: v.string() });
    const publisher = createRealtimePublisher({ scope: "app", client, maxChunkBytes: 4096 });
    await publisher.publish({
      channel: bigChannel,
      to: { userIds: ["a", "b"] },
      payload: "x".repeat(10_000),
    });
    const byTopic = new Map<string, Array<ReturnType<typeof parseChunk>>>();
    for (const command of client.commands) {
      const list = byTopic.get(command.input.topic ?? "") ?? [];
      list.push(parseChunk(payloadText(command)));
      byTopic.set(command.input.topic ?? "", list);
    }
    const [a, b] = [byTopic.get("app/a/big") ?? [], byTopic.get("app/b/big") ?? []];
    expect(a.length).toBeGreaterThan(1);
    expect(a.map((chunk) => chunk?.seq)).toEqual(a.map((_, index) => index));
    expect(b.map((chunk) => chunk?.seq)).toEqual(b.map((_, index) => index));
    expect(a[0]?.id).toBe(b[0]?.id);
  });

  it("sends a small payload unchanged", async () => {
    const client = createFakeClient();
    const bigChannel = defineChannel({ name: "big", schema: v.string() });
    const publisher = createRealtimePublisher({ scope: "app", client });
    await publisher.publish({ channel: bigChannel, to: { userId: "u" }, payload: "small" });
    expect(client.commands).toHaveLength(1);
    expect(payloadText(client.commands[0])).toBe('"small"');
  });

  it("wraps a small object with a $rt key into a single chunk", async () => {
    const client = createFakeClient();
    const objectChannel = defineChannel({ name: "obj", schema: v.looseObject({}) });
    const publisher = createRealtimePublisher({ scope: "app", client });
    await publisher.publish({ channel: objectChannel, to: { userId: "u" }, payload: { $rt: 1 } });
    expect(client.commands).toHaveLength(1);
    const chunk = parseChunk(payloadText(client.commands[0]));
    expect(chunk?.total).toBe(1);
    expect(chunk?.data).toBe('{"$rt":1}');
  });

  it("throws an AggregateError when a chunk fails and still sends other topics", async () => {
    const client = createFakeClient({ failTopics: ["app/a/big"] });
    const bigChannel = defineChannel({ name: "big", schema: v.string() });
    const publisher = createRealtimePublisher({ scope: "app", client, maxChunkBytes: 4096 });
    const error = await rejection(
      publisher.publish({
        channel: bigChannel,
        to: { userIds: ["a", "b"] },
        payload: "x".repeat(10_000),
      }),
    );
    expect(error).toBeInstanceOf(AggregateError);
    expect(error.message).toContain("app/a/big");
    const bCommands = client.commands.filter((command) => command.input.topic === "app/b/big");
    expect(bCommands.length).toBeGreaterThan(1);
    const aCommands = client.commands.filter((command) => command.input.topic === "app/a/big");
    expect(aCommands).toHaveLength(2);
  });

  it("throws an AggregateError on partial failure and still sends the rest", async () => {
    const client = createFakeClient({ failTopics: ["app/b/orders/paid"] });
    const publisher = createRealtimePublisher({ scope: "app", client });
    const error = await rejection(
      publisher.publish({
        channel,
        to: { userIds: ["a", "b", "c"] },
        payload: { orderId: "o1", amount: "1" },
      }),
    );
    expect(error).toBeInstanceOf(AggregateError);
    expect(error.message).toContain("app/b/orders/paid");
    expect(error.message).not.toContain("app/a/orders/paid");
    expect(error instanceof AggregateError ? error.errors : []).toHaveLength(1);
    expect(topics(client.commands)).toEqual([
      "app/a/orders/paid",
      "app/b/orders/paid",
      "app/c/orders/paid",
    ]);
  });

  it("reads the scope from the environment lazily", async () => {
    process.env.BEESOLVE_REALTIME_SCOPE = "envscope";
    const client = createFakeClient();
    const publisher = createRealtimePublisher({ client });
    await publisher.publish({
      channel,
      to: { broadcast: true },
      payload: { orderId: "o1", amount: "1" },
    });
    expect(topics(client.commands)).toEqual(["envscope/__all__/orders/paid"]);
  });

  it("does not throw on creation without env, only on publish", async () => {
    delete process.env.BEESOLVE_REALTIME_SCOPE;
    delete process.env.BEESOLVE_REALTIME_ENDPOINT;
    const publisher = createRealtimePublisher();
    const error = await rejection(
      publisher.publish({
        channel,
        to: { broadcast: true },
        payload: { orderId: "o1", amount: "1" },
      }),
    );
    expect(error.message).toContain("BEESOLVE_REALTIME_SCOPE");
  });

  it("requires the endpoint when no client is given", async () => {
    process.env.BEESOLVE_REALTIME_SCOPE = "envscope";
    delete process.env.BEESOLVE_REALTIME_ENDPOINT;
    const publisher = createRealtimePublisher();
    const error = await rejection(
      publisher.publish({
        channel,
        to: { broadcast: true },
        payload: { orderId: "o1", amount: "1" },
      }),
    );
    expect(error.message).toContain("BEESOLVE_REALTIME_ENDPOINT");
  });
});
