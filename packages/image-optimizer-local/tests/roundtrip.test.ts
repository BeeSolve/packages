import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  defaultMinSourceToBucketRatio,
  defaultSizeBuckets,
} from "../../image-optimizer/src/buckets.ts";
import type { ImageOptimizerConfig } from "../../image-optimizer/src/config.ts";
import { handleLocalRequest } from "../../image-optimizer/src/handleLocalRequest.ts";
import { blobKey } from "../../image-optimizer/src/localProtocol.ts";
import { createLocalImageSource } from "../../image-optimizer/src/source.ts";
import type { ImageSource } from "../../image-optimizer/src/source.ts";
import { createFakeSource, createFakeStore } from "../../image-optimizer/tests/fakes.ts";
import { createImage } from "../../image-optimizer/tests/fixtures.ts";
import { createRequestHandler } from "../src/serve.ts";
import type { StagingStore } from "../src/serve.ts";

const session = "k3j2k3j2k3j2k3j2k3j2k3j2k3";
const scope = "image-local";

const config: ImageOptimizerConfig = {
  sourceBucket: "source",
  intermediateBucket: "intermediates",
  assetsPrefixes: ["assets"],
  cacheTtlSeconds: 60,
  sizeBuckets: defaultSizeBuckets,
  maxSourceBytes: 10_000_000,
  maxPixels: 50_000_000,
  maxOutputPixels: 25_000_000,
  minSourceToBucketRatio: defaultMinSourceToBucketRatio,
  maxAnimationFrames: 300,
  maxAnimationPixels: 300_000_000,
};

let folder: string;
let catBytes: Uint8Array;

beforeAll(async () => {
  Bun.Image.backend = "bun";
  folder = await mkdtemp(join(tmpdir(), "image-local-roundtrip-"));
  await mkdir(join(folder, "assets"));
  catBytes = await createImage({ width: 4000, height: 2000, format: "jpeg" });
  await writeFile(join(folder, "assets", "cat.jpg"), catBytes);
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

type Mode = "client" | "ack-only" | "none";

interface Published {
  topic: string;
  payload: string;
}

/**
 * Both sides of the protocol with the real code and fake transports: the Lambda source publishes
 * into an in-memory topic, the client request handler reads it and writes into the same object
 * map the source polls. `mode` decides whether the client is listening. Without a listening
 * client the source clock jumps 500 ms per reading, so the waits end without real delay.
 */
function setup(mode: Mode, requestTimeoutMs = 10_000) {
  const objects = new Map<string, Uint8Array>();
  const published: Array<Published> = [];
  const pending: Array<Promise<void>> = [];
  let clock = 1_000_000;

  const clientStore: StagingStore = {
    async head(key) {
      return objects.has(key) ? { lastModified: Date.now() } : undefined;
    },
    async put(props) {
      objects.set(props.key, props.body);
    },
  };
  const client = createRequestHandler({
    session,
    folder,
    store: clientStore,
    concurrency: 4,
    now: () => Date.now(),
  });

  const local = createLocalImageSource({
    session,
    scope,
    bucket: "staging",
    requestTimeoutMs,
    maxSourceBytes: config.maxSourceBytes,
    readObject: async (key) => objects.get(key),
    now: mode === "client" ? () => Date.now() : () => (clock += 500),
    publish: async (message) => {
      published.push(message);
      if (mode === "client") pending.push(client(message.payload));
      if (mode === "ack-only") {
        const request = JSON.parse(message.payload);
        objects.set(`ack/${session}/${request.id}`, new Uint8Array());
      }
    },
  });

  const etags = new Map<string, string>();
  const source: ImageSource = {
    async stat(key) {
      const stat = await local.stat(key);
      if (stat != null) etags.set(key, stat.etag);
      return stat;
    },
    readRange: async (props) => {
      const bytes = await blob(props.key);
      return bytes.slice(0, props.length);
    },
    read: async (key) => (await blob(key)).slice(),
    stream: (key) => {
      const bytes = objects.get(blobKey(etags.get(key) ?? ""));
      if (bytes == null) throw new Error(`No staged blob for ${key}`);
      return new Response(bytes.slice()).body ?? new ReadableStream<Uint8Array>();
    },
  };

  async function blob(key: string): Promise<Uint8Array> {
    const bytes = objects.get(blobKey(etags.get(key) ?? ""));
    if (bytes == null) throw new Error(`No staged blob for ${key}`);
    return bytes;
  }

  const fake = createFakeStore();
  const unusedProduction = createFakeSource({});

  function get(path: string): Promise<Response> {
    return handleLocalRequest({
      request: new Request(`https://example.com${path}`),
      config,
      source: unusedProduction.source,
      store: fake.store,
      createLocalSource: () => source,
    });
  }

  return { objects, published, pending, source, store: fake, get };
}

describe("local images round trip", () => {
  it("stats a real file with its sha256 as etag and reads identical bytes", async () => {
    const t = setup("client");

    const stat = await t.source.stat("assets/cat.jpg");

    expect(stat).toEqual({
      etag: createHash("sha256").update(catBytes).digest("hex"),
      size: catBytes.length,
      contentType: "image/jpeg",
    });
    expect(await t.source.read("assets/cat.jpg")).toEqual(catBytes);
    expect(await t.source.readRange({ key: "assets/cat.jpg", length: 16 })).toEqual(
      catBytes.slice(0, 16),
    );
    await Promise.all(t.pending);
  });

  it("resizes the local file through the dev handler and never caches the response", async () => {
    const t = setup("client");

    const response = await t.get(`/_local/${session}/assets/cat.jpg?w=100&fm=webp`);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const output = new Uint8Array(await response.arrayBuffer());
    expect(await new Bun.Image(output).metadata()).toMatchObject({ width: 100, height: 50 });
    expect(Object.keys(t.store.items)).toHaveLength(1);
  });

  it("serves new bytes under a new intermediate key after the file changed", async () => {
    const t = setup("client");
    const file = join(folder, "assets", "changing.jpg");
    await writeFile(file, await createImage({ width: 4000, height: 2000, format: "jpeg" }));
    const first = await t.get(`/_local/${session}/assets/changing.jpg?w=100&fm=webp`);
    const firstKeys = Object.keys(t.store.items);

    await writeFile(file, await createImage({ width: 3000, height: 3000, format: "jpeg" }));
    await utimes(file, new Date(), new Date(Date.now() + 5000));
    const second = await t.get(`/_local/${session}/assets/changing.jpg?w=100&fm=webp`);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(Object.keys(t.store.items)).toHaveLength(2);
    expect(Object.keys(t.store.items).filter((key) => !firstKeys.includes(key))).toHaveLength(1);
    const dimensions = async (response: Response) =>
      new Bun.Image(new Uint8Array(await response.arrayBuffer())).metadata();
    expect(await dimensions(second)).toMatchObject({ width: 100, height: 100 });
  });

  it("answers 404 for a file that is not in the folder and for a path that escapes it", async () => {
    const t = setup("client");

    const missing = await t.get(`/_local/${session}/assets/nope.jpg?w=100`);
    const escape = await t.get(`/_local/${session}/assets/..%2f..%2fetc%2fpasswd.jpg?w=100`);

    expect(missing.status).toBe(404);
    expect(escape.status).not.toBe(200);
    expect(Object.keys(t.store.items)).toHaveLength(0);
  });

  it("answers 503 without a client and has no effect beyond the one published request", async () => {
    const t = setup("none");

    const response = await t.get(`/_local/${session}/assets/cat.jpg?w=100`);

    expect(response.status).toBe(503);
    expect(await response.text()).toContain("Local image client is not connected");
    expect(t.published).toHaveLength(1);
    expect(t.published[0]?.topic).toBe(`${scope}/${session}/req`);
    expect(t.objects.size).toBe(0);
    expect(Object.keys(t.store.items)).toHaveLength(0);
  });

  it("answers 504 when the client acked but did not answer in time", async () => {
    const t = setup("ack-only", 3_000);

    const response = await t.get(`/_local/${session}/assets/cat.jpg?w=100`);

    expect(response.status).toBe(504);
    expect(t.published).toHaveLength(1);
    expect([...t.objects.keys()].filter((key) => key.startsWith("res/"))).toEqual([]);
  });
});
