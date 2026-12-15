import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { canonicalizeQuery } from "../../image-optimizer/src/query.ts";

/**
 * Fetches every image of the test pages one after another and records how long each takes.
 *
 * Usage: bun imageOptimizer/timings.ts <baseUrl> [outputDir, default image-optimizer-screenshots]
 *
 * Run it before anything else requests the images, so that the first request of every URL is a CloudFront cache miss.
 * Fetching sequentially means no request shares bandwidth with another one.
 * Every canonical URL is fetched once, with the `Accept` header the browser would send, so the cache key is the same.
 *
 * Before the measured fetches, one throwaway URL (the first `<img>` path with a random width) is fetched and reported
 * separately as `warmup`. It pays DNS, TLS and the Lambda initialization, so order 0 is comparable to the others.
 * It has its own cache key. A second request with another webp-capable `Accept` would be a cache hit,
 * because the edge function normalizes `Accept` to either `image/webp` or a wildcard before the cache lookup.
 */
export interface CollectedImage {
  url: string;
  pages: Array<string>;
  accept: AcceptKind;
  /** Other raw spellings of `url` with the same canonical URL, so the same CloudFront cache key. */
  aliases?: Array<string>;
}

export type AcceptKind = "image" | "any";

export interface ImageTiming {
  order: number;
  url: string;
  pages: Array<string>;
  accept: AcceptKind;
  aliases?: Array<string>;
  status?: number;
  bytes?: number;
  headersMs?: number;
  totalMs?: number;
  xCache?: string;
  outcome?: string;
  valid: boolean;
  invalidReason?: string;
}

/** `Accept` of an `<img>` request in Chrome. */
export const imageAccept = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";
/** `Accept` of the `fetch()` the page script uses for placeholders. */
export const anyAccept = "*/*";

/**
 * Collects the images of the pages: `src` of `<img>` (loaded by the browser) and `data-placeholder` of `<img>`
 * (loaded by the page script through `fetch`). Deduplicated by canonical URL and `Accept`, in first-seen order.
 * Spellings that canonicalize to the same URL share a cache key, so only the first one is fetched. The others are
 * kept in `aliases` and their pages are added to `pages`.
 */
export function collectImages(pages: Record<string, string>): Array<CollectedImage> {
  const found = new Map<string, CollectedImage>();
  for (const [page, html] of Object.entries(pages)) {
    for (const tag of html.match(/<img\b[^>]*>/g) ?? []) {
      for (const [attribute, accept] of [
        ["src", "image"],
        ["data-placeholder", "any"],
      ] as const) {
        const value = new RegExp(`\\s${attribute}="([^"]*)"`).exec(tag)?.[1];
        if (value === undefined) {
          continue;
        }
        const url = unescapeHtml(value);
        const key = `${accept} ${canonicalUrl(url)}`;
        const entry = found.get(key) ?? { url, pages: [], accept };
        if (entry.url !== url && !(entry.aliases ?? []).includes(url)) {
          entry.aliases = [...(entry.aliases ?? []), url];
        }
        if (!entry.pages.includes(page)) {
          entry.pages.push(page);
        }
        found.set(key, entry);
      }
    }
  }
  return [...found.values()];
}

/**
 * The path plus the canonical query, which is what the edge function turns into the cache key.
 * A URL whose query is rejected by `canonicalizeQuery` stays as it is.
 */
export function canonicalUrl(url: string): string {
  const separator = url.indexOf("?");
  if (separator === -1) {
    return url;
  }
  const result = canonicalizeQuery(url.slice(separator + 1));
  if ("error" in result) {
    return url;
  }
  return result.query === ""
    ? url.slice(0, separator)
    : `${url.slice(0, separator)}?${result.query}`;
}

export function unescapeHtml(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
}

/** Upper bound of one request, above the Lambda timeout plus the CloudFront origin read timeout. */
export const requestTimeoutMs = 60_000;

/**
 * A rendition of the first `<img>` path that no page requests, so its first request is a cache miss of its own.
 * `w` is a supported parameter, so it is part of the cache key (unsupported ones are dropped by the edge function).
 */
export function warmupImage(images: Array<CollectedImage>): CollectedImage | undefined {
  const first = images.find((image) => image.accept === "image");
  if (first === undefined) {
    return undefined;
  }
  const width = 101 + Math.floor(Math.random() * 399);
  return { url: `${first.url.split("?")[0]}?w=${width}`, pages: [], accept: "image" };
}

export async function timeImages(
  baseUrl: string,
  images: Array<CollectedImage>,
): Promise<Array<ImageTiming>> {
  const results: Array<ImageTiming> = [];
  for (const [order, image] of images.entries()) {
    results.push(await timeImage(baseUrl, image, order));
  }
  return results;
}

export async function timeImage(
  baseUrl: string,
  image: CollectedImage,
  order: number,
): Promise<ImageTiming> {
  const base = {
    order,
    url: image.url,
    pages: image.pages,
    accept: image.accept,
    ...(image.aliases === undefined ? {} : { aliases: image.aliases }),
  };
  const start = performance.now();
  try {
    const response = await fetch(`${baseUrl}${image.url}`, {
      headers: { accept: image.accept === "image" ? imageAccept : anyAccept },
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    const headersMs = performance.now() - start;
    const body = await response.arrayBuffer();
    const totalMs = performance.now() - start;
    const xCache = response.headers.get("x-cache") ?? undefined;
    const invalidReason = !response.ok
      ? `status ${response.status}`
      : !(xCache ?? "").startsWith("Miss")
        ? `x-cache is ${xCache ?? "missing"}, not a cache miss`
        : undefined;
    return {
      ...base,
      status: response.status,
      bytes: body.byteLength,
      headersMs,
      totalMs,
      ...(xCache === undefined ? {} : { xCache }),
      ...(response.headers.get("x-image-optimizer") === null
        ? {}
        : { outcome: response.headers.get("x-image-optimizer")! }),
      valid: invalidReason === undefined,
      ...(invalidReason === undefined ? {} : { invalidReason }),
    };
  } catch (error) {
    return {
      ...base,
      valid: false,
      invalidReason: `request failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

if (import.meta.main) {
  const baseUrl = (process.argv[2] ?? process.env.IMAGE_OPTIMIZER_URL ?? "").replace(/\/+$/, "");
  const outputDirectory = process.argv[3] ?? "image-optimizer-screenshots";
  if (baseUrl === "") {
    console.error(
      "Usage: bun imageOptimizer/timings.ts https://<distribution>.cloudfront.net [output dir]",
    );
    process.exit(1);
  }
  const { testPages } = await import("./testPages.ts");
  const collected = collectImages(testPages());
  const warmupSource = warmupImage(collected);
  const warmup =
    warmupSource === undefined ? undefined : await timeImage(baseUrl, warmupSource, -1);
  const images = await timeImages(baseUrl, collected);
  await mkdir(outputDirectory, { recursive: true });
  await Bun.write(
    join(outputDirectory, "timings.json"),
    JSON.stringify(
      {
        schemaVersion: 2,
        generatedAt: new Date().toISOString(),
        baseUrl,
        mode: "sequential",
        ...(warmup === undefined ? {} : { warmup }),
        images,
      },
      null,
      2,
    ),
  );
  const valid = images.filter((image) => image.valid);
  const total = valid.map((image) => image.totalMs!).sort((a, b) => a - b);
  console.log(
    `${images.length} images fetched sequentially, ${valid.length} valid cache misses` +
      (total.length > 0
        ? `, totalMs min ${total[0]!.toFixed(0)}, median ${total[Math.floor(total.length / 2)]!.toFixed(0)}, max ${total.at(-1)!.toFixed(0)}`
        : ""),
  );
  if (warmup !== undefined) {
    console.log(
      `Warm-up ${warmup.url} (reported separately): ${warmup.valid ? `totalMs ${warmup.totalMs!.toFixed(0)}, headersMs ${warmup.headersMs!.toFixed(0)}` : warmup.invalidReason}`,
    );
  }
  if (valid.length < images.length / 2) {
    console.log(
      `::warning::Only ${valid.length} of ${images.length} timing samples are valid cache misses, the timing gate is not meaningful for this run`,
    );
  }
  for (const image of images.filter((entry) => !entry.valid)) {
    console.log(`::warning::Timing of ${image.url} is not used: ${image.invalidReason}`);
  }
  process.exit(0);
}
