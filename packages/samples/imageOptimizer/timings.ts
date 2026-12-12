import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { testPages } from "./testPages.ts";

/**
 * Fetches every image of the test pages one after another and records how long each takes.
 *
 * Usage: bun imageOptimizer/timings.ts <baseUrl> [outputDir, default image-optimizer-screenshots]
 *
 * Run it before anything else requests the images, so that the first request of every URL is a CloudFront cache miss.
 * Fetching sequentially means no request shares bandwidth with another one.
 * Every URL is fetched once, with the `Accept` header the browser would send, so the cache key is the same.
 */
export interface CollectedImage {
  url: string;
  pages: Array<string>;
  accept: AcceptKind;
}

export type AcceptKind = "image" | "any";

export interface ImageTiming {
  order: number;
  url: string;
  pages: Array<string>;
  accept: AcceptKind;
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
 * (loaded by the page script through `fetch`). Deduplicated by URL and `Accept`, in first-seen order.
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
        const key = `${accept} ${url}`;
        const entry = found.get(key) ?? { url, pages: [], accept };
        if (!entry.pages.includes(page)) {
          entry.pages.push(page);
        }
        found.set(key, entry);
      }
    }
  }
  return [...found.values()];
}

export function unescapeHtml(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
}

export async function timeImages(
  baseUrl: string,
  images: Array<CollectedImage>,
): Promise<Array<ImageTiming>> {
  const results: Array<ImageTiming> = [];
  for (const [order, image] of images.entries()) {
    const base = { order, url: image.url, pages: image.pages, accept: image.accept };
    const start = performance.now();
    try {
      const response = await fetch(`${baseUrl}${image.url}`, {
        headers: { accept: image.accept === "image" ? imageAccept : anyAccept },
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
      results.push({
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
      });
    } catch (error) {
      results.push({
        ...base,
        valid: false,
        invalidReason: `request failed: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  return results;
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
  const images = await timeImages(baseUrl, collectImages(testPages()));
  await mkdir(outputDirectory, { recursive: true });
  await Bun.write(
    join(outputDirectory, "timings.json"),
    JSON.stringify(
      {
        schemaVersion: 2,
        generatedAt: new Date().toISOString(),
        baseUrl,
        mode: "sequential",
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
  for (const image of images.filter((entry) => !entry.valid)) {
    console.log(`::warning::Timing of ${image.url} is not used: ${image.invalidReason}`);
  }
  process.exit(0);
}
