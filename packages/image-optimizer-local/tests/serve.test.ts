import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRequestHandler, presignUrl, releaseInstanceMarker } from "../src/serve.ts";
import type { StagingStore } from "../src/serve.ts";

const session = "k3j2k3j2k3j2k3j2k3j2k3j2k3";
const hour = 60 * 60 * 1000;

let folder: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "image-local-serve-"));
  await writeFile(join(folder, "cat.jpg"), "cat bytes");
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

interface Put {
  key: string;
  contentType: string;
}

function createMemoryStore(now: () => number) {
  const objects = new Map<string, { body: Uint8Array; lastModified: number }>();
  const puts: Array<Put> = [];
  const store: StagingStore = {
    async head(key) {
      const object = objects.get(key);
      return object == null ? undefined : { lastModified: object.lastModified };
    },
    async put(props) {
      puts.push({ key: props.key, contentType: props.contentType });
      objects.set(props.key, { body: props.body, lastModified: now() });
    },
  };
  return { store, objects, puts };
}

function setup(options: { concurrency?: number; failPutsMatching?: string } = {}) {
  let clock = 1_000_000;
  const now = () => clock;
  const memory = createMemoryStore(now);
  const lines: Array<string> = [];
  const store: StagingStore = {
    head: (key) => memory.store.head(key),
    put: async (props) => {
      if (options.failPutsMatching != null && props.key.includes(options.failPutsMatching)) {
        throw new Error("S3 is down");
      }
      await memory.store.put(props);
    },
  };
  const handle = createRequestHandler({
    session,
    folder,
    store,
    concurrency: options.concurrency ?? 4,
    now,
    log: (line) => lines.push(line),
  });
  return {
    handle,
    lines,
    ...memory,
    advance: (ms: number) => {
      clock += ms;
    },
    request: (overrides: Record<string, unknown> = {}) => {
      const message = {
        version: 1,
        id: crypto.randomUUID().replaceAll("-", ""),
        path: "cat.jpg",
        max: 1_000_000,
        exp: clock + 10_000,
        ...overrides,
      };
      return { id: message.id, text: JSON.stringify(message) };
    },
    reply: (id: string) => {
      const object = memory.objects.get(`res/${session}/${id}.json`);
      return object == null ? undefined : JSON.parse(new TextDecoder().decode(object.body));
    },
  };
}

describe("createRequestHandler", () => {
  it("acks, stages the blob and replies ok with the sha256 of the file", async () => {
    const t = setup();
    const { id, text } = t.request();

    await t.handle(text);

    const etag = createHash("sha256").update("cat bytes").digest("hex");
    expect(t.reply(id)).toEqual({
      status: "ok",
      etag,
      size: 9,
      contentType: "image/jpeg",
    });
    expect(t.objects.has(`ack/${session}/${id}`)).toBe(true);
    expect(new TextDecoder().decode(t.objects.get(`blobs/${etag}`)?.body)).toBe("cat bytes");
    expect(t.puts.find((put) => put.key === `blobs/${etag}`)?.contentType).toBe("image/jpeg");
    expect(t.puts.map((put) => put.key)).toEqual([
      `ack/${session}/${id}`,
      `blobs/${etag}`,
      `res/${session}/${id}.json`,
    ]);
  });

  it("keeps the ack when the reply cannot be written", async () => {
    const t = setup({ failPutsMatching: "res/" });
    const { id, text } = t.request();

    await t.handle(text);

    expect(t.objects.has(`ack/${session}/${id}`)).toBe(true);
    expect(t.reply(id)).toBeUndefined();
    expect(t.lines.join("\n")).toContain(`Request ${id} failed: S3 is down`);
  });

  it("replies missing for a file that does not exist and for a rejected path", async () => {
    const t = setup();
    const missing = t.request({ path: "nope.jpg" });
    const traversal = t.request({ path: "../cat.jpg" });

    await t.handle(missing.text);
    await t.handle(traversal.text);

    expect(t.reply(missing.id)).toEqual({ status: "missing" });
    expect(t.reply(traversal.id)).toEqual({ status: "missing" });
    expect([...t.objects.keys()].some((key) => key.startsWith("blobs/"))).toBe(false);
  });

  it("replies too_large without uploading the file", async () => {
    const t = setup();
    const { id, text } = t.request({ max: 4 });

    await t.handle(text);

    expect(t.reply(id)).toEqual({ status: "too_large", size: 9 });
    expect([...t.objects.keys()].some((key) => key.startsWith("blobs/"))).toBe(false);
  });

  it("replies error with a generic message when staging fails", async () => {
    const t = setup({ failPutsMatching: "blobs/" });
    const { id, text } = t.request();

    await t.handle(text);

    expect(t.reply(id)).toEqual({
      status: "error",
      message: "The local client could not stage the file",
    });
    expect(t.lines.join("\n")).toContain("S3 is down");
  });

  it("ignores exp, so a client clock ahead of the Lambda clock still answers", async () => {
    const t = setup();
    const { id, text } = t.request({ exp: 1 });

    await t.handle(text);

    expect(t.objects.has(`ack/${session}/${id}`)).toBe(true);
    expect(t.reply(id)?.status).toBe("ok");
  });

  it("drops a request that waited too long for a free slot, after the ack", async () => {
    let clock = 1_000_000;
    const memory = createMemoryStore(() => clock);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const handle = createRequestHandler({
      session,
      folder,
      concurrency: 1,
      maxQueueMs: 5_000,
      now: () => clock,
      store: {
        head: (key) => memory.store.head(key),
        put: async (props) => {
          if (props.key.startsWith("blobs/")) await gate;
          await memory.store.put(props);
        },
      },
    });
    const message = (id: string) =>
      JSON.stringify({ version: 1, id, path: "cat.jpg", max: 1000, exp: 1 });
    const first = "a".repeat(32);
    const second = "b".repeat(32);

    const running = handle(message(first));
    await Bun.sleep(20);
    const queued = handle(message(second));
    await Bun.sleep(20);
    clock += 6_000;
    release();
    await Promise.all([running, queued]);

    expect(memory.objects.has(`res/${session}/${first}.json`)).toBe(true);
    expect(memory.objects.has(`ack/${session}/${second}`)).toBe(true);
    expect(memory.objects.has(`res/${session}/${second}.json`)).toBe(false);
  });

  it("drops invalid messages without ack or reply", async () => {
    const t = setup();
    const valid = JSON.parse(t.request().text);
    const messages = [
      "not json",
      "{}",
      JSON.stringify({ ...valid, version: 2 }),
      JSON.stringify({ ...valid, id: "short" }),
      JSON.stringify({ ...valid, path: "a".repeat(1025) }),
      JSON.stringify({ ...valid, max: 0 }),
    ];

    for (const message of messages) await t.handle(message);

    expect(t.puts).toEqual([]);
  });

  it("reuses the staged blob on the second request", async () => {
    const t = setup();
    const first = t.request();
    const second = t.request();

    await t.handle(first.text);
    await t.handle(second.text);

    const blobPuts = t.puts.filter((put) => put.key.startsWith("blobs/"));
    expect(blobPuts).toHaveLength(1);
    expect(t.reply(second.id)).toEqual(t.reply(first.id));
    expect(t.lines.at(-1)).toContain("cached");
  });

  it("uploads the blob again when it is older than 20 hours", async () => {
    const t = setup();

    await t.handle(t.request().text);
    t.advance(19 * hour);
    await t.handle(t.request().text);
    expect(t.puts.filter((put) => put.key.startsWith("blobs/"))).toHaveLength(1);

    t.advance(2 * hour);
    await t.handle(t.request().text);
    expect(t.puts.filter((put) => put.key.startsWith("blobs/"))).toHaveLength(2);
  });

  it("hashes a changed file again and stages new bytes under a new key", async () => {
    const t = setup();
    const file = join(folder, "changing.png");
    await writeFile(file, "version one");
    const first = t.request({ path: "changing.png" });
    await t.handle(first.text);

    await writeFile(file, "version two!");
    await utimes(file, new Date(), new Date(Date.now() + 5000));
    const second = t.request({ path: "changing.png" });
    await t.handle(second.text);

    const before = t.reply(first.id);
    const after = t.reply(second.id);
    expect(before.etag).toBe(createHash("sha256").update("version one").digest("hex"));
    expect(after.etag).toBe(createHash("sha256").update("version two!").digest("hex"));
    expect(after.size).toBe(12);
  });

  it("stages at most `concurrency` files at the same time but acks all of them", async () => {
    let active = 0;
    let peak = 0;
    const memory = createMemoryStore(() => 1_000_000);
    const store: StagingStore = {
      head: (key) => memory.store.head(key),
      put: async (props) => {
        if (props.key.startsWith("blobs/")) {
          active++;
          peak = Math.max(peak, active);
          await Bun.sleep(20);
          active--;
        }
        await memory.store.put(props);
      },
    };
    const handle = createRequestHandler({
      session,
      folder,
      store,
      concurrency: 2,
      now: () => 1_000_000,
    });
    for (let index = 0; index < 5; index++) {
      await writeFile(join(folder, `many-${index}.jpg`), `content ${index}`);
    }

    const messages = Array.from({ length: 5 }, (_, index) =>
      JSON.stringify({
        version: 1,
        id: crypto.randomUUID().replaceAll("-", ""),
        path: `many-${index}.jpg`,
        max: 1000,
        exp: 1_010_000,
      }),
    );
    await Promise.all(messages.map((message) => handle(message)));

    expect(peak).toBe(2);
    expect([...memory.objects.keys()].filter((key) => key.startsWith("ack/"))).toHaveLength(5);
    expect([...memory.objects.keys()].filter((key) => key.startsWith("res/"))).toHaveLength(5);
  });
});

describe("presignUrl", () => {
  const credentials = {
    accessKeyId: "AKIAEXAMPLE",
    secretAccessKey: "secret",
    sessionToken: "token/with+chars=",
  };

  it("signs a wss URL without the session token and appends the token after signing", async () => {
    const url = new URL(
      await presignUrl({
        endpoint: "abc-ats.iot.eu-west-1.amazonaws.com",
        region: "eu-west-1",
        credentials,
      }),
    );

    expect(url.protocol).toBe("wss:");
    expect(url.host).toBe("abc-ats.iot.eu-west-1.amazonaws.com");
    expect(url.pathname).toBe("/mqtt");
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-Credential")).toContain(
      "/eu-west-1/iotdevicegateway/aws4_request",
    );
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.searchParams.get("X-Amz-Security-Token")).toBe("token/with+chars=");
    expect([...url.searchParams.keys()].at(-1)).toBe("X-Amz-Security-Token");
  });

  it("omits the token for long-lived credentials", async () => {
    const url = new URL(
      await presignUrl({
        endpoint: "abc-ats.iot.eu-west-1.amazonaws.com",
        region: "eu-west-1",
        credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret" },
      }),
    );

    expect(url.searchParams.has("X-Amz-Security-Token")).toBe(false);
  });
});

describe("releaseInstanceMarker", () => {
  function fake(marker: string | undefined) {
    const calls: Array<string> = [];
    return {
      calls,
      props: {
        instance: "mine",
        read: async () => {
          calls.push("read");
          if (marker == null) throw new Error("NoSuchKey");
          return marker;
        },
        remove: async () => {
          calls.push("remove");
        },
      },
    };
  }

  it("deletes the marker that holds its own instance id", async () => {
    const t = fake(JSON.stringify({ instance: "mine" }));
    await releaseInstanceMarker(t.props);
    expect(t.calls).toEqual(["read", "remove"]);
  });

  it("keeps the marker of a client that started with --force", async () => {
    const t = fake(JSON.stringify({ instance: "other" }));
    await releaseInstanceMarker(t.props);
    expect(t.calls).toEqual(["read"]);
  });

  it("does nothing when the marker is gone or unreadable", async () => {
    const gone = fake(undefined);
    await releaseInstanceMarker(gone.props);
    const junk = fake("not json");
    await releaseInstanceMarker(junk.props);
    expect(gone.calls).toEqual(["read"]);
    expect(junk.calls).toEqual(["read"]);
  });
});
