import { beforeAll, describe, expect, it } from "bun:test";

import { defaultMinSourceToBucketRatio, defaultSizeBuckets } from "../src/buckets";
import type { ImageOptimizerConfig } from "../src/config";
import { handleRequest, pathToKey, pendingScanKey } from "../src/handleRequest";
import { createFakeSource, createFakeStore } from "./fakes";
import { createImage } from "./fixtures";

beforeAll(() => {
  Bun.Image.backend = "bun";
});

const config: ImageOptimizerConfig = {
  sourceBucket: "source",
  intermediateBucket: "intermediates",
  assetsPrefixes: ["assets", "private"],
  cacheTtlSeconds: 60,
  sizeBuckets: defaultSizeBuckets,
  maxSourceBytes: 10_000_000,
  maxPixels: 50_000_000,
  maxOutputPixels: 25_000_000,
  minSourceToBucketRatio: defaultMinSourceToBucketRatio,
  maxAnimationFrames: 300,
  maxAnimationPixels: 300_000_000,
};

async function handle(props: { path: string; method?: string; headers?: Record<string, string> }) {
  const bytes = await createImage({ width: 200, height: 100, format: "jpeg" });
  const fake = createFakeSource({
    "assets/photos/cat.jpg": { bytes, etag: '"e"', contentType: "image/jpeg" },
    "assets/my photos/cat 1.jpg": { bytes, etag: '"e"', contentType: "image/jpeg" },
    "private/u1/cat.jpg": { bytes, etag: '"e"', contentType: "image/jpeg" },
    "secret/cat.jpg": { bytes, etag: '"e"', contentType: "image/jpeg" },
  });
  return handleRequest({
    request: new Request(`https://cdn.example.com${props.path}`, {
      method: props.method ?? "GET",
      headers: props.headers,
    }),
    config,
    source: fake.source,
    store: createFakeStore().store,
  });
}

describe("handleRequest", () => {
  it("serves an optimized image", async () => {
    const response = await handle({
      path: "/assets/photos/cat.jpg?w=100",
      headers: { accept: "image/webp" },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    expect(response.headers.get("X-Image-Optimizer")).toBe("optimized");
  });

  it("sets nosniff on optimized images", async () => {
    const response = await handle({ path: "/assets/photos/cat.jpg?w=100" });

    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("serves the original and answers 400 when original=1 is combined", async () => {
    const original = await handle({ path: "/assets/photos/cat.jpg?original=1" });
    expect(original.status).toBe(200);
    expect(original.headers.get("X-Image-Optimizer")).toBe("original");

    const combined = await handle({ path: "/assets/photos/cat.jpg?original=1&w=100" });
    expect(combined.status).toBe(400);
    expect(await combined.text()).toContain('"original" can not be combined');
  });

  it("serves images under every configured prefix", async () => {
    expect((await handle({ path: "/private/u1/cat.jpg?w=100" })).status).toBe(200);
  });

  it("decodes percent-encoded path segments", async () => {
    const response = await handle({ path: "/assets/my%20photos/cat%201.jpg" });

    expect(response.status).toBe(200);
  });

  it("returns 404 for a missing object", async () => {
    expect((await handle({ path: "/assets/photos/dog.jpg" })).status).toBe(404);
  });

  it("returns 404 outside the assets prefix, even for existing objects", async () => {
    expect((await handle({ path: "/secret/cat.jpg" })).status).toBe(404);
    expect((await handle({ path: "/other/photos/cat.jpg" })).status).toBe(404);
    expect((await handle({ path: "/assets/" })).status).toBe(404);
    expect((await handle({ path: "/" })).status).toBe(404);
  });

  it("returns 400 for invalid parameters with a readable body", async () => {
    const response = await handle({ path: "/assets/photos/cat.jpg?w=99999" });

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Invalid image parameters");
  });

  it("returns 400 for unsupported parameters", async () => {
    expect((await handle({ path: "/assets/photos/cat.jpg?crop=faces" })).status).toBe(400);
    expect((await handle({ path: "/assets/photos/cat.jpg?fit=crop" })).status).toBe(400);
  });

  it("never serves traversal attempts", async () => {
    for (const path of [
      "/assets/%2e%2e/secret.jpg",
      "/assets/photos/%2E%2E/%2e%2e/x.jpg",
      "/assets/photos%2F..%2Fcat.jpg",
      "/assets//photos/cat.jpg",
      "/assets/%E0%A4%A.jpg",
    ]) {
      const response = await handle({ path });
      expect([400, 404]).toContain(response.status);
    }
  });

  it("returns 400 for encoded separators and malformed encoding", async () => {
    expect((await handle({ path: "/assets/photos%2F..%2Fcat.jpg" })).status).toBe(400);
    expect((await handle({ path: "/assets//photos/cat.jpg" })).status).toBe(400);
    expect((await handle({ path: "/assets/%E0%A4%A.jpg" })).status).toBe(400);
  });

  it("returns 405 for other methods", async () => {
    expect((await handle({ path: "/assets/photos/cat.jpg", method: "POST" })).status).toBe(405);
  });
});

describe("Cache-Control on every response", () => {
  const cacheable = "public, max-age=60";
  const cases: Array<{
    name: string;
    path: string;
    headers?: Record<string, string>;
    status: number;
    cacheControl: string;
  }> = [
    {
      name: "optimized",
      path: "/assets/photos/cat.jpg?w=100",
      status: 200,
      cacheControl: cacheable,
    },
    {
      name: "not smaller than the original",
      path: "/assets/photos/cat.jpg?w=100&q=100&fm=jpg",
      status: 200,
      cacheControl: cacheable,
    },
    {
      name: "original",
      path: "/assets/photos/cat.jpg?original=1",
      status: 200,
      cacheControl: cacheable,
    },
    {
      name: "placeholder",
      path: "/assets/photos/cat.jpg?placeholder=1",
      status: 200,
      cacheControl: cacheable,
    },
    {
      name: "invalid parameter",
      path: "/assets/photos/cat.jpg?w=abc",
      status: 400,
      cacheControl: "no-store",
    },
    { name: "traversal", path: "/assets//photos/cat.jpg", status: 400, cacheControl: "no-store" },
    {
      name: "missing object",
      path: "/assets/photos/none.jpg?w=100",
      status: 404,
      cacheControl: "no-store",
    },
    {
      name: "outside the prefixes",
      path: "/secret/cat.jpg",
      status: 404,
      cacheControl: "no-store",
    },
    {
      name: "native module missing",
      path: "/assets/photos/cat.jpg?rect=0,0,10,10",
      status: 501,
      cacheControl: "no-store",
    },
    {
      name: "method not allowed",
      path: "/assets/photos/cat.jpg",
      status: 405,
      cacheControl: "no-store",
    },
  ];

  for (const entry of cases) {
    it(`sets ${entry.cacheControl} on ${entry.name}`, async () => {
      const method = entry.status === 405 ? "POST" : "GET";
      const response = await handle({ path: entry.path, method, headers: entry.headers });

      expect(response.status).toBe(entry.status);
      expect(response.headers.get("Cache-Control")).toBe(entry.cacheControl);
    });
  }

  it("sets no-store on an unprocessable image", async () => {
    const valid = await createImage({ width: 200, height: 100, format: "jpeg" });
    const fake = createFakeSource({
      "assets/bad.jpg": { bytes: valid.slice(0, 40), etag: '"e"', contentType: "image/jpeg" },
    });
    const response = await handleRequest({
      request: new Request("https://cdn.example.com/assets/bad.jpg?w=100"),
      config,
      source: fake.source,
      store: createFakeStore().store,
    });

    expect(response.status).toBe(422);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("pathToKey", () => {
  it("rejects traversal, empty segments and encoded separators", () => {
    for (const pathname of [
      "/assets/../secret.jpg",
      "/assets/%2e%2e/secret.jpg",
      "/assets/a/./b.jpg",
      "/assets/a//b.jpg",
      "/assets/a%2Fb.jpg",
    ]) {
      expect(pathToKey({ pathname, assetsPrefixes: ["assets"] })).toEqual({
        error: "Invalid path",
        status: 400,
      });
    }
  });

  it("decodes segments and keeps the prefix in the key", () => {
    expect(pathToKey({ pathname: "/assets/a%20b/c.jpg", assetsPrefixes: ["assets"] })).toEqual({
      key: "assets/a b/c.jpg",
    });
  });

  it("supports nested and empty prefixes", () => {
    expect(pathToKey({ pathname: "/static/img/a.jpg", assetsPrefixes: ["static/img"] })).toEqual({
      key: "static/img/a.jpg",
    });
    expect(pathToKey({ pathname: "/a/b.jpg", assetsPrefixes: [""] })).toEqual({ key: "a/b.jpg" });
  });

  it("matches the request path against several prefixes", () => {
    const assetsPrefixes = ["public", "private/users"];

    expect(pathToKey({ pathname: "/public/a.jpg", assetsPrefixes })).toEqual({
      key: "public/a.jpg",
    });
    expect(pathToKey({ pathname: "/private/users/u1/a.jpg", assetsPrefixes })).toEqual({
      key: "private/users/u1/a.jpg",
    });
  });

  it("prefers the longest matching prefix and rejects paths outside all prefixes", () => {
    expect(pathToKey({ pathname: "/a/b/c.jpg", assetsPrefixes: ["a", "a/b"] })).toEqual({
      key: "a/b/c.jpg",
    });
    expect(pathToKey({ pathname: "/other/a.jpg", assetsPrefixes: ["public", "private"] })).toEqual({
      error: "Not Found",
      status: 404,
    });
  });

  it("does not match a prefix that is only a string prefix", () => {
    expect(pathToKey({ pathname: "/assetsx/a.jpg", assetsPrefixes: ["assets"] })).toEqual({
      error: "Not Found",
      status: 404,
    });
  });
});

describe("pending scan", () => {
  const scanConfig: ImageOptimizerConfig = {
    ...config,
    assetsPrefixes: ["public", "private", "docs/images"],
    pendingScanPrefixes: { public: "quarantine/public", "docs/images": "wait/docs" },
  };

  async function handleWith(path: string): Promise<Response> {
    const bytes = await createImage({ width: 200, height: 100, format: "jpeg" });
    const fake = createFakeSource({
      "public/ready.jpg": { bytes, etag: '"e"', contentType: "image/jpeg" },
      "quarantine/public/waiting.jpg": { bytes, etag: '"e"', contentType: "image/jpeg" },
      "quarantine/private/waiting.jpg": { bytes, etag: '"e"', contentType: "image/jpeg" },
      "wait/docs/waiting.jpg": { bytes, etag: '"e"', contentType: "image/jpeg" },
    });
    return handleRequest({
      request: new Request(`https://cdn.example.com${path}`),
      config: scanConfig,
      source: fake.source,
      store: createFakeStore().store,
    });
  }

  it("answers pending for a file that waits in quarantine", async () => {
    const response = await handleWith("/public/waiting.jpg?w=100");

    expect(response.status).toBe(202);
    expect(response.headers.get("X-Image-Optimizer")).toBe("pending-scan");
  });

  it("serves a file that was promoted and 404s an unknown one", async () => {
    expect((await handleWith("/public/ready.jpg?w=100")).status).toBe(200);
    expect((await handleWith("/public/unknown.jpg")).status).toBe(404);
  });

  it("does not look in quarantine for a prefix without a pending scan prefix", async () => {
    expect((await handleWith("/private/waiting.jpg")).status).toBe(404);
  });

  it("uses the pending prefix of nested path prefixes", async () => {
    expect((await handleWith("/docs/images/waiting.jpg")).status).toBe(202);
  });

  it("derives the unscanned key with the longest matching prefix", () => {
    expect(
      pendingScanKey({
        key: "docs/images/a/b.jpg",
        assetsPrefixes: ["docs", "docs/images"],
        pendingScanPrefixes: { docs: "q/docs", "docs/images": "q/images" },
      }),
    ).toBe("q/images/a/b.jpg");
    expect(
      pendingScanKey({
        key: "other/a.jpg",
        assetsPrefixes: ["public"],
        pendingScanPrefixes: { public: "q/public" },
      }),
    ).toBeUndefined();
  });
});
