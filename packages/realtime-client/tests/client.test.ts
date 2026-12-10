import { afterEach, beforeEach, describe, expect, it, jest, spyOn } from "bun:test";

import { defineChannel, splitIntoChunks } from "@beesolve/realtime-core";
import * as v from "valibot";

import { createRealtimeClient } from "../index.ts";
import type { RealtimeStatus } from "../index.ts";
import type { RealtimeTransport } from "../transport.ts";

const channel = defineChannel({ name: "orders/paid", schema: v.object({ orderId: v.string() }) });
const otherChannel = defineChannel({ name: "news", schema: v.object({ title: v.string() }) });

interface FakeTransport extends RealtimeTransport {
  readonly connects: Array<{ url: string; clientId: string; keepAliveSeconds: number }>;
  readonly subscribes: Array<{ filter: string; qos: 0 | 1 }>;
  readonly unsubscribes: Array<string>;
  disconnects: number;
  failConnect: boolean;
  receive(message: { topic: string; payload: string }): void;
  drop(): void;
}

function createFakeTransportHub() {
  const transports: Array<FakeTransport> = [];
  const state = { failConnect: false };

  async function factory(): Promise<RealtimeTransport> {
    let messageListener: (message: { topic: string; payload: string }) => void = () => {};
    let lostListener: (error: { code: number; message: string }) => void = () => {};
    const fake: FakeTransport = {
      connects: [],
      subscribes: [],
      unsubscribes: [],
      disconnects: 0,
      failConnect: false,
      connect: async (props) => {
        fake.connects.push(props);
        if (state.failConnect) throw new Error("connect failed");
      },
      subscribe: async (props) => {
        fake.subscribes.push(props);
      },
      unsubscribe: async (filter) => {
        fake.unsubscribes.push(filter);
      },
      disconnect: () => {
        fake.disconnects++;
      },
      onMessage: (listener) => {
        messageListener = listener;
      },
      onConnectionLost: (listener) => {
        lostListener = listener;
      },
      receive: (message) => messageListener(message),
      drop: () => lostListener({ code: 8, message: "AMQJS0008I Socket closed." }),
    };
    transports.push(fake);
    return fake;
  }

  return { factory, transports, state };
}

function setup(props: Partial<Parameters<typeof createRealtimeClient>[0]> = {}) {
  const hub = createFakeTransportHub();
  const client = createRealtimeClient({
    scope: "app",
    url: "wss://example.com/mqtt",
    transport: hub.factory,
    ...props,
  });
  const statuses: Array<RealtimeStatus> = [];
  client.onStatus((status) => statuses.push(status));
  return { hub, client, statuses };
}

async function advance(ms: number): Promise<void> {
  await flushMicrotasks();
  for (let elapsed = 0; elapsed < ms; elapsed++) {
    jest.advanceTimersByTime(1);
    await flushMicrotasks();
  }
}

async function flushMicrotasks(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}

let randomSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  jest.useFakeTimers();
  randomSpy = spyOn(Math, "random").mockReturnValue(1);
  spyOn(console, "debug").mockImplementation(() => {});
});

afterEach(() => {
  randomSpy.mockRestore();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("createRealtimeClient", () => {
  it("rejects a keepalive below 30 seconds", () => {
    expect(() =>
      createRealtimeClient({
        scope: "app",
        keepAliveSeconds: 29,
        transport: createFakeTransportHub().factory,
      }),
    ).toThrow("at least 30");
  });

  it("connects lazily on the first subscribe", async () => {
    const { hub, client, statuses } = setup();
    await advance(1_000);
    expect(hub.transports).toHaveLength(0);

    client.subscribe(channel, () => {});
    await advance(100);

    expect(hub.transports).toHaveLength(1);
    const [transport] = hub.transports;
    expect(transport?.connects[0]?.url).toBe("wss://example.com/mqtt");
    expect(transport?.connects[0]?.keepAliveSeconds).toBe(60);
    expect(transport?.connects[0]?.clientId).toMatch(/^rt-[0-9a-f-]{36}$/);
    expect(transport?.subscribes).toEqual([{ filter: "app/+/orders/paid", qos: 0 }]);
    expect(statuses).toEqual(["connecting", "connected"]);
  });

  it("passes a configured qos to subscriptions", async () => {
    const { hub, client } = setup({ qos: 1 });
    client.subscribe(channel, () => {});
    await advance(100);
    expect(hub.transports[0]?.subscribes).toEqual([{ filter: "app/+/orders/paid", qos: 1 }]);
  });

  it("shares one MQTT subscription between handlers of a channel", async () => {
    const { hub, client } = setup();
    const first: Array<unknown> = [];
    const second: Array<unknown> = [];
    client.subscribe(channel, (payload) => first.push(payload));
    client.subscribe(channel, (payload) => second.push(payload));
    await advance(100);

    const [transport] = hub.transports;
    expect(transport?.subscribes).toHaveLength(1);

    transport?.receive({ topic: "app/user1/orders/paid", payload: '{"orderId":"1"}' });
    await advance(0);
    expect(first).toEqual([{ orderId: "1" }]);
    expect(second).toEqual([{ orderId: "1" }]);
  });

  it("unsubscribes the filter once the last handler is gone", async () => {
    const { hub, client } = setup();
    const removeFirst = client.subscribe(channel, () => {});
    const removeSecond = client.subscribe(channel, () => {});
    client.subscribe(otherChannel, () => {});
    await advance(100);
    const [transport] = hub.transports;

    removeFirst();
    await advance(100);
    expect(transport?.unsubscribes).toEqual([]);

    removeSecond();
    removeSecond();
    await advance(100);
    expect(transport?.unsubscribes).toEqual(["app/+/orders/paid"]);
  });

  it("disconnects after the inactivity timeout", async () => {
    const { hub, client, statuses } = setup({ inactivityTimeoutMs: 5_000 });
    const remove = client.subscribe(channel, () => {});
    await advance(100);
    remove();
    await advance(4_000);
    expect(hub.transports[0]?.disconnects).toBe(0);
    await advance(1_100);
    expect(hub.transports[0]?.disconnects).toBe(1);
    expect(statuses.at(-1)).toBe("idle");
  });

  it("cancels the inactivity disconnect when a handler subscribes again", async () => {
    const { hub, client } = setup({ inactivityTimeoutMs: 5_000 });
    const remove = client.subscribe(channel, () => {});
    await advance(100);
    remove();
    await advance(4_000);
    client.subscribe(channel, () => {});
    await advance(10_000);
    expect(hub.transports[0]?.disconnects).toBe(0);
  });

  it("reconnects with a new clientId, resubscribes and reports connected again", async () => {
    const { hub, client, statuses } = setup();
    client.subscribe(channel, () => {});
    client.subscribe(otherChannel, () => {});
    await advance(100);

    hub.transports[0]?.drop();
    expect(statuses.at(-1)).toBe("reconnecting");
    await advance(1_000);

    expect(hub.transports).toHaveLength(2);
    const second = hub.transports[1];
    expect(second?.subscribes.map((subscription) => subscription.filter).sort()).toEqual([
      "app/+/news",
      "app/+/orders/paid",
    ]);
    expect(second?.connects[0]?.clientId).not.toBe(hub.transports[0]?.connects[0]?.clientId);
    expect(statuses).toEqual(["connecting", "connected", "reconnecting", "connected"]);
  });

  it("grows the backoff while connects fail and resets after a stable connection", async () => {
    const { hub, client, statuses } = setup();
    hub.state.failConnect = true;
    client.subscribe(channel, () => {});
    await advance(50);
    expect(hub.transports).toHaveLength(1);

    await advance(999);
    expect(hub.transports).toHaveLength(1);
    await advance(1);
    expect(hub.transports).toHaveLength(2);

    await advance(1_999);
    expect(hub.transports).toHaveLength(2);
    await advance(1);
    expect(hub.transports).toHaveLength(3);

    await advance(3_999);
    expect(hub.transports).toHaveLength(3);
    await advance(1);
    expect(hub.transports).toHaveLength(4);
    expect(statuses.at(-1)).toBe("reconnecting");

    hub.state.failConnect = false;
    await advance(8_000);
    expect(statuses.at(-1)).toBe("connected");

    await advance(60_000);
    hub.transports.at(-1)?.drop();
    await advance(999);
    expect(hub.transports).toHaveLength(5);
    await advance(1);
    expect(hub.transports).toHaveLength(6);
  });

  it("caps the backoff at the maximum delay", async () => {
    const { hub, client } = setup({ retry: { initialDelayMs: 1_000, maxDelayMs: 2_000 } });
    hub.state.failConnect = true;
    client.subscribe(channel, () => {});
    await advance(100);
    await advance(1_000);
    await advance(2_000);
    expect(hub.transports).toHaveLength(3);
    await advance(2_000);
    expect(hub.transports).toHaveLength(4);
  });

  it("does not connect while canConnect is false and polls at the max delay", async () => {
    let allowed = false;
    const { hub, client, statuses } = setup({ canConnect: () => allowed });
    client.subscribe(channel, () => {});
    await advance(100);

    expect(statuses).toEqual(["connecting", "blocked"]);
    expect(hub.transports).toHaveLength(0);

    await advance(29_000);
    expect(hub.transports).toHaveLength(0);

    allowed = true;
    await advance(1_000);
    expect(hub.transports).toHaveLength(1);
    expect(statuses.at(-1)).toBe("connected");
  });

  it("reports an invalid payload to onInvalid and still runs other handlers", async () => {
    const { hub, client } = setup();
    const invalid: Array<unknown> = [];
    const received: Array<unknown> = [];
    client.subscribe(channel, () => {}, { onInvalid: (error) => invalid.push(error) });
    client.subscribe(channel, (payload) => received.push(payload));
    await advance(100);
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});

    hub.transports[0]?.receive({ topic: "app/user1/orders/paid", payload: '{"orderId":1}' });
    await advance(0);
    hub.transports[0]?.receive({ topic: "app/user1/orders/paid", payload: "not json" });
    await advance(0);

    expect(invalid).toHaveLength(2);
    expect(received).toEqual([]);
    expect(errorSpy).toHaveBeenCalledTimes(2);

    hub.transports[0]?.receive({ topic: "app/user1/orders/paid", payload: '{"orderId":"2"}' });
    await advance(0);
    expect(received).toEqual([{ orderId: "2" }]);
  });

  it("falls back to console.error without onInvalid and never throws into the transport", async () => {
    const { hub, client } = setup();
    client.subscribe(channel, () => {});
    await advance(100);
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});

    expect(() =>
      hub.transports[0]?.receive({ topic: "app/user1/orders/paid", payload: "{}" }),
    ).not.toThrow();
    await advance(0);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("ignores topics of a foreign scope, malformed topics and unknown channels", async () => {
    const { hub, client } = setup();
    const received: Array<unknown> = [];
    client.subscribe(channel, (payload) => received.push(payload));
    await advance(100);
    const transport = hub.transports[0];

    transport?.receive({ topic: "other/user1/orders/paid", payload: '{"orderId":"1"}' });
    transport?.receive({ topic: "app/orders/paid", payload: '{"orderId":"1"}' });
    transport?.receive({ topic: "app/user1/news", payload: '{"orderId":"1"}' });
    await advance(0);

    expect(received).toEqual([]);
  });

  it("disconnect closes the connection and reconnect opens a new one", async () => {
    const { hub, client, statuses } = setup();
    client.subscribe(channel, () => {});
    await advance(100);

    client.disconnect();
    expect(hub.transports[0]?.disconnects).toBe(1);
    expect(statuses.at(-1)).toBe("idle");

    client.reconnect();
    await advance(100);
    expect(hub.transports).toHaveLength(2);
    expect(statuses.at(-1)).toBe("connected");
  });

  describe("chunked messages", () => {
    const body = JSON.stringify({ orderId: "é😀".repeat(500) });
    const topic = "app/user1/orders/paid";

    async function subscribed(props: Partial<Parameters<typeof createRealtimeClient>[0]> = {}) {
      const ctx = setup(props);
      const received: Array<unknown> = [];
      const invalid: Array<Error> = [];
      ctx.client.subscribe(channel, (payload) => received.push(payload), {
        onInvalid: (error) => invalid.push(error),
      });
      await advance(100);
      const transport = ctx.hub.transports[0];
      if (transport == null) throw new Error("no transport");
      return { ...ctx, transport, received, invalid };
    }

    function chunksOf(id: string, maxChunkBytes = 600): Array<string> {
      return splitIntoChunks({ body, maxChunkBytes, id });
    }

    it("delivers a payload once regardless of arrival order", async () => {
      const { transport, received, invalid } = await subscribed();
      const chunks = chunksOf("abcdefgh");
      expect(chunks.length).toBeGreaterThan(2);
      for (const payload of [...chunks].reverse()) transport.receive({ topic, payload });
      await advance(0);
      expect(received).toEqual([JSON.parse(body)]);
      expect(invalid).toEqual([]);
    });

    it("ignores duplicate chunks", async () => {
      const { transport, received } = await subscribed();
      const chunks = chunksOf("abcdefgh");
      for (const payload of [
        chunks[0] ?? "",
        chunks[0] ?? "",
        ...chunks.slice(1),
        chunks[1] ?? "",
      ]) {
        transport.receive({ topic, payload });
      }
      await advance(0);
      expect(received).toHaveLength(1);
    });

    it("keeps interleaved messages apart", async () => {
      const { transport, received } = await subscribed();
      const first = chunksOf("aaaaaaaa");
      const second = splitIntoChunks({
        body: '{"orderId":"second"}'.padEnd(2_000, " "),
        maxChunkBytes: 600,
        id: "bbbbbbbb",
      });
      const max = Math.max(first.length, second.length);
      for (let index = 0; index < max; index++) {
        for (const list of [first, second]) {
          const payload = list[index];
          if (payload != null) transport.receive({ topic, payload });
        }
      }
      await advance(0);
      expect(received).toHaveLength(2);
      expect(received).toContainEqual({ orderId: "second" });
    });

    it("keeps the same id on different topics apart", async () => {
      const { transport, received } = await subscribed();
      const chunks = chunksOf("abcdefgh");
      for (const payload of chunks) {
        transport.receive({ topic: "app/user1/orders/paid", payload });
        transport.receive({ topic: "app/user2/orders/paid", payload });
      }
      await advance(0);
      expect(received).toHaveLength(2);
    });

    it("drops an incomplete message after the timeout and reports it", async () => {
      const { transport, received, invalid } = await subscribed({ chunkTimeoutMs: 1_000 });
      const chunks = chunksOf("abcdefgh");
      transport.receive({ topic, payload: chunks[0] ?? "" });
      await advance(999);
      expect(invalid).toHaveLength(0);
      await advance(2);
      expect(invalid).toHaveLength(1);
      expect(invalid[0]?.message).toContain("timed out");
      for (const payload of chunks.slice(1)) transport.receive({ topic, payload });
      await advance(0);
      expect(received).toEqual([]);
    });

    it("reports a length mismatch", async () => {
      const { transport, received, invalid } = await subscribed();
      const chunks = splitIntoChunks({ body, maxChunkBytes: 600, id: "abcdefgh" }).map((chunk) =>
        chunk.replace(/"len":\d+/, '"len":5'),
      );
      for (const payload of chunks) transport.receive({ topic, payload });
      await advance(0);
      expect(received).toEqual([]);
      expect(invalid).toHaveLength(1);
      expect(invalid[0]?.message).toContain("length");
    });

    it("reports chunks that disagree on total", async () => {
      const { transport, invalid } = await subscribed();
      const chunks = chunksOf("abcdefgh");
      transport.receive({ topic, payload: chunks[0] ?? "" });
      transport.receive({ topic, payload: (chunks[1] ?? "").replace(/"total":\d+/, '"total":99') });
      await advance(0);
      expect(invalid).toHaveLength(1);
    });

    it("reports a rejected message once when the pending cap is hit", async () => {
      const { transport, invalid } = await subscribed({ chunkTimeoutMs: 100_000 });
      for (let index = 0; index < 64; index++) {
        const first = chunksOf(`fill${String(index).padStart(4, "0")}`)[0] ?? "";
        transport.receive({ topic, payload: first });
      }
      const rejected = chunksOf("rejected");
      for (const payload of rejected) transport.receive({ topic, payload });
      await advance(0);
      expect(invalid).toHaveLength(1);
      expect(invalid[0]?.message).toContain("Too many");
    });

    it("does not start a new assembly after a mismatch", async () => {
      const { transport, invalid } = await subscribed({ chunkTimeoutMs: 1_000 });
      const chunks = chunksOf("abcdefgh");
      transport.receive({ topic, payload: chunks[0] ?? "" });
      transport.receive({ topic, payload: (chunks[1] ?? "").replace(/"total":\d+/, '"total":99') });
      for (const payload of chunks.slice(2)) transport.receive({ topic, payload });
      await advance(5_000);
      expect(invalid).toHaveLength(1);
    });

    it("ignores a redelivered chunk after the message completed", async () => {
      const { transport, received, invalid } = await subscribed({ chunkTimeoutMs: 1_000 });
      const chunks = chunksOf("abcdefgh");
      for (const payload of chunks) transport.receive({ topic, payload });
      transport.receive({ topic, payload: chunks[0] ?? "" });
      await advance(5_000);
      expect(received).toHaveLength(1);
      expect(invalid).toEqual([]);
    });

    it("fails early when received data exceeds the announced length", async () => {
      const { transport, received, invalid } = await subscribed({ chunkTimeoutMs: 1_000 });
      const chunks = chunksOf("abcdefgh");
      const oversize = (chunks[0] ?? "").replace(/"data":"/, '"data":"' + "x".repeat(5_000));
      transport.receive({ topic, payload: oversize });
      for (const payload of chunks.slice(1)) transport.receive({ topic, payload });
      await advance(5_000);
      expect(received).toEqual([]);
      expect(invalid).toHaveLength(1);
      expect(invalid[0]?.message).toContain("exceeds");
    });

    it("reports a malformed chunk", async () => {
      const { transport, invalid } = await subscribed();
      transport.receive({ topic, payload: '{"$rt":1,"id":"x"}' });
      await advance(0);
      expect(invalid).toHaveLength(1);
    });

    it("reports a reassembled body that fails the schema", async () => {
      const { transport, received, invalid } = await subscribed();
      for (const payload of splitIntoChunks({
        body: '{"wrong":1}'.padEnd(1_500, " "),
        maxChunkBytes: 600,
        id: "abcdefgh",
      })) {
        transport.receive({ topic, payload });
      }
      await advance(0);
      expect(received).toEqual([]);
      expect(invalid).toHaveLength(1);
    });

    it("discards partial messages when the connection is lost", async () => {
      const { hub, transport, received } = await subscribed({ chunkTimeoutMs: 100_000 });
      const chunks = chunksOf("abcdefgh");
      transport.receive({ topic, payload: chunks[0] ?? "" });
      transport.drop();
      await advance(60_000);
      const next = hub.transports[1];
      for (const payload of chunks.slice(1)) next?.receive({ topic, payload });
      await advance(0);
      expect(received).toEqual([]);
    });

    it("still delivers messages that are not chunks", async () => {
      const { transport, received } = await subscribed();
      transport.receive({ topic, payload: '{"orderId":"1"}' });
      await advance(0);
      expect(received).toEqual([{ orderId: "1" }]);
    });
  });
});
