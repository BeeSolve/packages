import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { testPages, testPagesPrefix } from "./testPages.ts";

const baseUrl = (process.argv[2] ?? process.env.IMAGE_OPTIMIZER_URL ?? "").replace(/\/+$/, "");
const outputDirectory = process.argv[3] ?? "image-optimizer-screenshots";
const viewportWidth = 1400;
const maxViewportHeight = 16384;
const waitForImages = `(async () => {
  await Promise.all([...document.images].map((image) =>
    image.complete && image.src !== "" ? undefined : new Promise((resolve) => {
      image.addEventListener("load", resolve, { once: true });
      image.addEventListener("error", resolve, { once: true });
      setTimeout(resolve, 15000);
    })));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  return true;
})()`;

if (baseUrl === "") {
  console.error(
    "Usage: bun imageOptimizer/screenshots.ts https://<distribution>.cloudfront.net [output dir]",
  );
  process.exit(1);
}

const collectImageTimings = `JSON.stringify(performance.getEntriesByType("resource")
  .filter((entry) => entry.initiatorType === "img" && entry.name.startsWith("http"))
  .map((entry) => ({
    name: entry.name,
    startTime: entry.startTime,
    responseEnd: entry.responseEnd,
    duration: entry.duration,
    transferSize: entry.transferSize,
  })))`;

interface ImageTiming {
  url: string;
  startTime: number;
  responseEnd: number;
  durationMs: number;
  transferSize: number;
  notNetworkFetch?: true;
}

const pageTimings: Record<string, { height: number; images: Array<ImageTiming> }> = {};

await mkdir(outputDirectory, { recursive: true });
for (const page of Object.keys(testPages())) {
  const url = `${baseUrl}/${testPagesPrefix}/${page}`;
  const { height, images } = await pageHeight(url);
  pageTimings[page] = { height, images };
  const view = new Bun.WebView({ backend: "chrome", width: viewportWidth, height });
  await view.navigate(url);
  await view.evaluate(waitForImages);
  const screenshot = await view.screenshot({ encoding: "buffer", format: "png" });
  const file = join(outputDirectory, page.replace(".html", ".png"));
  await Bun.write(file, screenshot);
  view.close();
  console.log(`${file} ${viewportWidth}x${height}`);
}
await Bun.write(
  join(outputDirectory, "timings.json"),
  JSON.stringify({ generatedAt: new Date().toISOString(), baseUrl, pages: pageTimings }, null, 2),
);
process.exit(0);

/**
 * The first load of a page is the CloudFront cache miss, so timings are read here and not from the screenshot view.
 * Lazy images are made eager so that every image is requested in this view.
 * The resource timing API does not expose response headers, so `x-cache` is unavailable; entries with
 * `transferSize` 0 are flagged because they were not fetched from the network.
 */
async function pageHeight(url: string): Promise<{ height: number; images: Array<ImageTiming> }> {
  const view = new Bun.WebView({ backend: "chrome", width: viewportWidth, height: 1000 });
  await view.navigate(url);
  await view.evaluate(
    `document.querySelectorAll("img[loading=lazy]").forEach((image) => { image.loading = "eager"; })`,
  );
  await view.evaluate(waitForImages);
  const height = await view.evaluate<number>("document.documentElement.scrollHeight");
  const entries = JSON.parse(await view.evaluate<string>(collectImageTimings)) as Array<{
    name: string;
    startTime: number;
    responseEnd: number;
    duration: number;
    transferSize: number;
  }>;
  view.close();
  const images = entries.map((entry): ImageTiming => {
    const { pathname, search } = new URL(entry.name);
    return {
      url: `${pathname}${search}`,
      startTime: entry.startTime,
      responseEnd: entry.responseEnd,
      durationMs: entry.duration,
      transferSize: entry.transferSize,
      ...(entry.transferSize === 0 ? { notNetworkFetch: true as const } : {}),
    };
  });
  return { height: Math.min(maxViewportHeight, Math.max(600, Math.ceil(height))), images };
}
