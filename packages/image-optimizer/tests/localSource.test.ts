import { describe, expect, it } from "bun:test";

import * as v from "valibot";

import {
  ackKey,
  ackTimeoutMs,
  localReplySchema,
  localRequestSchema,
  replyKey,
  requestTopic,
} from "../src/localProtocol";
import type { LocalReply, LocalRequest } from "../src/localProtocol";
import { createLocalImageSource, LocalSourceError } from "../src/source";

const session = "k3j2k3j2k3j2k3j2k3j2k3j2k3";
const etag = "a".repeat(64);
const encoder = new TextEncoder();

interface Client {
  ack: boolean;
  reply?: unknown;
}

function setup(client: Client) {
  const objects = new Map<string, Uint8Array>();
  const published: Array<{ topic: string; request: LocalRequest }> = [];
  const reads: Array<string> = [];
  let clock = 1_000_000;

  const source = createLocalImageSource({
    session,
    scope: "image-local",
    bucket: "staging",
    requestTimeoutMs: 10_000,
    maxSourceBytes: 5000,
    now: () => clock,
    async publish({ topic, payload }) {
      const request = v.parse(localRequestSchema, JSON.parse(payload));
      published.push({ topic, request });
      if (client.ack) objects.set(ackKey({ session, id: request.id }), new Uint8Array(1));
      if (client.reply != null) {
        objects.set(
          replyKey({ session, id: request.id }),
          encoder.encode(JSON.stringify(client.reply)),
        );
      }
    },
    async readObject(key) {
      reads.push(key);
      // Each poll costs 500 ms of fake time so deadlines pass without waiting.
      clock += 500;
      return objects.get(key);
    },
  });
  return { source, published, reads };
}

const okReply: LocalReply = { status: "ok", etag, size: 1234, contentType: "image/jpeg" };

async function failure(promise: Promise<unknown>): Promise<LocalSourceError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof LocalSourceError) return error;
    throw error;
  }
  throw new Error("Expected the promise to reject");
}

describe("local protocol", () => {
  const request = {
    version: 1,
    id: "0123456789abcdef0123456789abcdef",
    path: "assets/cat.jpg",
    max: 100,
    exp: 1,
  };

  it("accepts a valid request and rejects a bad version, id and path length", () => {
    expect(v.safeParse(localRequestSchema, request).success).toBe(true);
    expect(v.safeParse(localRequestSchema, { ...request, version: 2 }).success).toBe(false);
    expect(v.safeParse(localRequestSchema, { ...request, id: "../x" }).success).toBe(false);
    expect(v.safeParse(localRequestSchema, { ...request, path: "a".repeat(1025) }).success).toBe(
      false,
    );
  });

  it("accepts every reply status and rejects a malformed etag", () => {
    for (const reply of [okReply, { status: "missing" }, { status: "too_large", size: 9 }]) {
      expect(v.safeParse(localReplySchema, reply).success).toBe(true);
    }
    expect(v.safeParse(localReplySchema, { ...okReply, etag: "xyz" }).success).toBe(false);
    expect(v.safeParse(localReplySchema, { status: "other" }).success).toBe(false);
  });
});

describe("createLocalImageSource", () => {
  it("publishes a request to the session topic and returns the staged file", async () => {
    const { source, published } = setup({ ack: true, reply: okReply });

    const stat = await source.stat("assets/photos/cat.jpg");

    expect(stat).toEqual({ etag, size: 1234, contentType: "image/jpeg" });
    expect(published).toHaveLength(1);
    expect(published[0]?.topic).toBe(requestTopic({ scope: "image-local", session }));
    expect(published[0]?.request).toMatchObject({ path: "assets/photos/cat.jpg", max: 5000 });
    expect(published[0]?.request.exp).toBe(1_010_000);
  });

  it("returns undefined when the file is missing", async () => {
    const { source } = setup({ ack: true, reply: { status: "missing" } });

    expect(await source.stat("assets/nope.jpg")).toBeUndefined();
  });

  it("reports too_large with the size", async () => {
    const { source } = setup({ ack: true, reply: { status: "too_large", size: 9999 } });

    const error = await failure(source.stat("assets/big.jpg"));

    expect(error.code).toBe("too_large");
    expect(error.size).toBe(9999);
  });

  it("reports the message of an error reply and an invalid reply as client errors", async () => {
    const failed = setup({ ack: true, reply: { status: "error", message: "disk on fire" } });
    const invalid = setup({ ack: true, reply: { status: "ok", etag: "short" } });

    expect((await failure(failed.source.stat("assets/a.jpg"))).message).toBe("disk on fire");
    expect((await failure(invalid.source.stat("assets/a.jpg"))).code).toBe("client_error");
  });

  it("answers not_connected when no ack arrives within the ack timeout, without waiting for the request timeout", async () => {
    const { source, reads } = setup({ ack: false });

    const error = await failure(source.stat("assets/a.jpg"));

    expect(error.code).toBe("not_connected");
    // Fake time advances 500 ms per read and two reads happen per poll.
    expect(reads.length).toBeLessThanOrEqual((ackTimeoutMs / 500) * 2);
  });

  it("answers timeout when the client acked but never replied", async () => {
    const { source } = setup({ ack: true });

    expect((await failure(source.stat("assets/a.jpg"))).code).toBe("timeout");
  });

  it("returns a reply even when the ack is not visible yet", async () => {
    const { source } = setup({ ack: false, reply: okReply });

    expect((await source.stat("assets/a.jpg"))?.etag).toBe(etag);
  });

  it("only reads ack and reply objects, never a session object", async () => {
    const { source, reads } = setup({ ack: true, reply: okReply });

    await source.stat("assets/a.jpg");

    expect(reads.length).toBeGreaterThan(0);
    for (const key of reads) expect(key).toMatch(/^(ack|res)\//);
  });

  it("refuses to read a file whose stat was not called", async () => {
    const { source } = setup({ ack: true, reply: okReply });

    expect(() => source.read("assets/a.jpg")).toThrow("stat was not called");
  });
});
