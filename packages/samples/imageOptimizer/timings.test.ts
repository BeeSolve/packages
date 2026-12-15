import { describe, expect, test } from "bun:test";

import { canonicalUrl, collectImages, timeImage, unescapeHtml, warmupImage } from "./timings.ts";

describe("collectImages", () => {
  test("collects src and data-placeholder, dedupes by Accept and URL and unescapes &amp;", () => {
    const images = collectImages({
      "a.html":
        '<img src="/assets/p.jpeg?w=100&amp;h=50" data-placeholder="/assets/p.jpeg?w=10&amp;placeholder=1">' +
        '<img src="/assets/p.jpeg?w=100&amp;h=50">',
      "b.html": '<img class="x" src="/assets/p.jpeg?w=100&amp;h=50">',
    });
    expect(images).toEqual([
      { url: "/assets/p.jpeg?w=100&h=50", pages: ["a.html", "b.html"], accept: "image" },
      { url: "/assets/p.jpeg?w=10&placeholder=1", pages: ["a.html"], accept: "any" },
    ]);
  });

  test("fetches the first spelling of URLs with the same canonical query and records the aliases", () => {
    const base = "/assets/photos/01.jpeg?crop=focalpoint&fit=crop";
    const images = collectImages({
      "focal.html":
        `<img src="${base}&amp;fp-x=0&amp;h=400&amp;w=400">` +
        `<img src="${base}&amp;fp-x=0&amp;fp-y=0.5&amp;h=400&amp;w=400">`,
      "other.html": `<img src="/assets/photos/01.jpeg?w=400&amp;h=400&amp;fit=crop&amp;crop=focalpoint&amp;fp-x=0.0&amp;fp-y=0.5">`,
      "b.html": '<img src="/p.jpg?fit=clip&amp;q=75&amp;w=10"><img src="/p.jpg?w=10">',
    });
    expect(images).toEqual([
      {
        url: `${base}&fp-x=0&h=400&w=400`,
        pages: ["focal.html", "other.html"],
        accept: "image",
        aliases: [
          `${base}&fp-x=0&fp-y=0.5&h=400&w=400`,
          "/assets/photos/01.jpeg?w=400&h=400&fit=crop&crop=focalpoint&fp-x=0.0&fp-y=0.5",
        ],
      },
      {
        url: "/p.jpg?fit=clip&q=75&w=10",
        pages: ["b.html"],
        accept: "image",
        aliases: ["/p.jpg?w=10"],
      },
    ]);
  });

  test("merges the pages of aliases and does not merge different Accept", () => {
    const images = collectImages({
      "a.html": '<img src="/p.jpg?w=10&amp;h=5" data-placeholder="/p.jpg?h=5&amp;w=10">',
      "b.html": '<img src="/p.jpg?h=5&amp;w=10&amp;q=75">',
    });
    expect(images).toEqual([
      {
        url: "/p.jpg?w=10&h=5",
        pages: ["a.html", "b.html"],
        accept: "image",
        aliases: ["/p.jpg?h=5&w=10&q=75"],
      },
      { url: "/p.jpg?h=5&w=10", pages: ["a.html"], accept: "any" },
    ]);
  });

  test("keeps a URL whose query is rejected as its own key", () => {
    const images = collectImages({
      "a.html": '<img src="/p.jpg?blur=5"><img src="/p.jpg?blur=6"><img src="/p.jpg?blur=5">',
    });
    expect(images.map((image) => image.url)).toEqual(["/p.jpg?blur=5", "/p.jpg?blur=6"]);
  });

  test("ignores other attributes that end in src and tags that are not img", () => {
    const images = collectImages({
      "a.html":
        '<img data-src="/lazy.jpg"><script src="/s.js"></script><img data-placeholder-src="/x.jpg">',
    });
    expect(images).toEqual([]);
  });

  test("keeps first-seen order", () => {
    const images = collectImages({
      "a.html": '<img src="/2.jpg"><img src="/1.jpg">',
    });
    expect(images.map((image) => image.url)).toEqual(["/2.jpg", "/1.jpg"]);
  });
});

describe("canonicalUrl", () => {
  test("drops defaults, sorts keys and removes an empty query", () => {
    expect(canonicalUrl("/p.jpg?w=10&q=75&dpr=1")).toBe("/p.jpg?w=10");
    expect(canonicalUrl("/p.jpg?q=75")).toBe("/p.jpg");
    expect(canonicalUrl("/p.jpg")).toBe("/p.jpg");
  });
});

test("unescapeHtml decodes &amp; last", () => {
  expect(unescapeHtml("a&amp;lt;b&lt;")).toBe("a&lt;b<");
});

describe("warmupImage", () => {
  test("uses the path of the first img with a width no page requests", () => {
    const warmup = warmupImage([
      { url: "/assets/p.jpeg?w=100&fit=max", pages: ["a.html"], accept: "image" },
    ]);
    expect(warmup?.url).toMatch(/^\/assets\/p\.jpeg\?w=\d+$/);
    expect(warmup?.pages).toEqual([]);
  });

  test("is undefined without img sources", () => {
    expect(warmupImage([{ url: "/p.jpg?w=10", pages: ["a.html"], accept: "any" }])).toBeUndefined();
  });
});

describe("timeImage", () => {
  const image = { url: "/p.jpg?w=100", pages: ["a.html"], accept: "image" as const };

  async function withServer(
    handler: (request: Request) => Response | Promise<Response>,
    run: (baseUrl: string) => Promise<void>,
  ) {
    const server = Bun.serve({ port: 0, fetch: handler });
    try {
      await run(`http://localhost:${server.port}`);
    } finally {
      await server.stop(true);
    }
  }

  test("a cache miss is valid and records the optimizer outcome", async () => {
    await withServer(
      () =>
        new Response("body", {
          headers: { "x-cache": "Miss from cloudfront", "x-image-optimizer": "optimized" },
        }),
      async (baseUrl) => {
        const timing = await timeImage(baseUrl, image, 3);
        expect(timing).toMatchObject({
          order: 3,
          status: 200,
          bytes: 4,
          valid: true,
          outcome: "optimized",
        });
        expect(timing.invalidReason).toBeUndefined();
      },
    );
  });

  test("a cache hit is invalid", async () => {
    await withServer(
      () => new Response("body", { headers: { "x-cache": "Hit from cloudfront" } }),
      async (baseUrl) => {
        const timing = await timeImage(baseUrl, image, 0);
        expect(timing.valid).toBe(false);
        expect(timing.invalidReason).toContain("not a cache miss");
      },
    );
  });

  test("an error status is invalid", async () => {
    await withServer(
      () => new Response("no", { status: 500, headers: { "x-cache": "Error from cloudfront" } }),
      async (baseUrl) => {
        const timing = await timeImage(baseUrl, image, 0);
        expect(timing.valid).toBe(false);
        expect(timing.invalidReason).toBe("status 500");
      },
    );
  });

  test("a failed request is invalid instead of throwing", async () => {
    const timing = await timeImage("http://localhost:1", image, 0);
    expect(timing.valid).toBe(false);
    expect(timing.invalidReason).toContain("request failed");
  });
});
