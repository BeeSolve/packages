import { afterEach, describe, expect, it } from "bun:test";

import type { PublishCommand } from "@aws-sdk/client-iot-data-plane";
import { defineChannel } from "@beesolve/realtime-core";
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

  it("rejects payloads larger than 128 KB", async () => {
    const client = createFakeClient();
    const bigChannel = defineChannel({ name: "big", schema: v.string() });
    const publisher = createRealtimePublisher({ scope: "app", client });
    const error = await rejection(
      publisher.publish({
        channel: bigChannel,
        to: { userId: "user1" },
        payload: "x".repeat(128 * 1024),
      }),
    );
    expect(error.message).toContain("maximum");
    expect(client.commands).toHaveLength(0);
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
