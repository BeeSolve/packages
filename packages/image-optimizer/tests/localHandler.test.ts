import { beforeAll, describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { buildAll } from "../build";
import { defaultMinSourceToBucketRatio, defaultSizeBuckets } from "../src/buckets";
import type { ImageOptimizerConfig } from "../src/config";
import { parseLocalConfig } from "../src/config";
import { handleLocalRequest } from "../src/handleLocalRequest";
import { LocalSourceError } from "../src/source";
import type { ImageSource } from "../src/source";
import { createFakeSource, createFakeStore } from "./fakes";
import { createImage } from "./fixtures";

beforeAll(async () => {
  Bun.Image.backend = "bun";
  await buildAll();
}, 60_000);

const session = "k3j2k3j2k3j2k3j2k3j2k3j2k3";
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

async function handle(path: string, createLocalSource?: (session: string) => ImageSource) {
  const bytes = await createImage({ width: 200, height: 100, format: "jpeg" });
  const local = createFakeSource({
    "assets/photos/cat.jpg": { bytes, etag: "e".repeat(64), contentType: "image/jpeg" },
  });
  const production = createFakeSource({
    "assets/photos/cat.jpg": { bytes, etag: '"prod"', contentType: "image/jpeg" },
  });
  const sessions: Array<string> = [];
  const response = await handleLocalRequest({
    request: new Request(`https://example.com${path}`),
    config,
    source: production.source,
    store: createFakeStore().store,
    createLocalSource:
      createLocalSource ??
      ((requested) => {
        sessions.push(requested);
        return local.source;
      }),
  });
  return { response, local, production, sessions };
}

function failingSource(error: LocalSourceError): (session: string) => ImageSource {
  return () => ({
    stat: () => Promise.reject(error),
    readRange: () => Promise.reject(error),
    read: () => Promise.reject(error),
    stream: () => {
      throw error;
    },
  });
}

describe("handleLocalRequest", () => {
  it("serves /_local/<session>/<key> from the local source, never cached", async () => {
    const { response, local, production, sessions } = await handle(
      `/_local/${session}/assets/photos/cat.jpg?w=100&fm=webp`,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    expect(sessions).toEqual([session]);
    expect(local.stats.stat).toBe(1);
    expect(production.stats.stat).toBe(0);
  });

  it("serves requests outside /_local/ from the production source with the normal cache header", async () => {
    const { response, local, production } = await handle("/assets/photos/cat.jpg?w=100");

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).not.toBe("no-store");
    expect(production.stats.stat).toBe(1);
    expect(local.stats.stat).toBe(0);
  });

  it("answers 404 without contacting the client for a non-image extension or a bad session", async () => {
    for (const path of [
      `/_local/${session}/assets/notes.txt`,
      `/_local/${session}/assets/photos`,
      `/_local/${session}`,
      `/_local/short/assets/photos/cat.jpg`,
      `/_local/${session.toUpperCase()}/assets/photos/cat.jpg`,
    ]) {
      const { response, sessions } = await handle(path);

      expect(response.status).toBe(404);
      expect(sessions).toEqual([]);
    }
  });

  it("maps client errors to HTTP statuses with no-store", async () => {
    const cases = [
      { code: "not_connected", status: 503, text: "Local image client is not connected" },
      { code: "timeout", status: 504, text: "did not answer in time" },
      { code: "too_large", status: 422, text: "maxSourceBytes" },
      { code: "client_error", status: 502, text: "disk on fire" },
    ] as const;
    for (const item of cases) {
      const { response } = await handle(
        `/_local/${session}/assets/photos/cat.jpg`,
        failingSource(new LocalSourceError({ code: item.code, message: "disk on fire" })),
      );

      expect(response.status).toBe(item.status);
      expect(await response.text()).toContain(item.text);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
  });
});

describe("local config", () => {
  it("parses the local environment and rejects an unsafe scope", () => {
    const env = {
      LOCAL_STAGING_BUCKET: "staging",
      LOCAL_SCOPE: "image-local",
      LOCAL_IOT_ENDPOINT: "abc-ats.iot.eu-central-1.amazonaws.com",
      LOCAL_REQUEST_TIMEOUT_SECONDS: "10",
    };

    expect(parseLocalConfig(env).requestTimeoutSeconds).toBe(10);
    expect(() => parseLocalConfig({ ...env, LOCAL_SCOPE: "a/b" })).toThrow("local images");
  });
});

describe("built bundles", () => {
  const dist = join(import.meta.dir, "../dist");

  it("keeps the IoT client out of the production handler and in the dev variant", async () => {
    const production = await readFile(join(dist, "handler/handler.js"), "utf8");
    const dev = await readFile(join(dist, "localHandler/localHandler.js"), "utf8");

    expect(production).not.toContain("IoTDataPlane");
    expect(production).not.toContain("iotdata");
    expect(dev).toContain("IoTDataPlane");
  });
});
