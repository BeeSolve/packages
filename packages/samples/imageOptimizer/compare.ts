import { appendFileSync, existsSync, readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

import type { ImageTiming } from "./timings.ts";

/**
 * Compares screenshots and timings of the current run with a baseline run.
 * Timings come from `timings.ts` (`timings.json`, schemaVersion 2: every image fetched once, sequentially).
 * Only valid samples (2xx and `x-cache: Miss`) count. Invalid samples are listed apart and never set `regression`.
 * A `timings.json` of another schemaVersion is treated as absent.
 * The throwaway `warmup` request is listed apart and never counts.
 * When fewer than `IMAGE_OPTIMIZER_TIMING_MIN_VALID_PERCENT` of the samples are valid, the summary says so and the
 * step output `timings` is `degraded` (`ok` or `missing` otherwise). This does not set `regression`.
 *
 * Usage:
 *   bun imageOptimizer/compare.ts <baselineDir> <currentDir> <diffDir>
 *   bun imageOptimizer/compare.ts --aggregate <dir...>
 *
 * Environment:
 *   IMAGE_OPTIMIZER_PIXEL_TOLERANCE        per-channel difference (0-255) a pixel may have and still match, default 2
 *   IMAGE_OPTIMIZER_PIXEL_MAX_PERCENT      max percentage of differing pixels, default 0.1
 *   IMAGE_OPTIMIZER_ANIMATED_MAX_PERCENT   same for animated pages, default 5
 *   IMAGE_OPTIMIZER_TIMING_MAX_MS          flags images whose totalMs is higher than this in the current run, unset by default
 *   IMAGE_OPTIMIZER_TIMING_REGRESSION_PERCENT  flags images whose totalMs is higher than the baseline by more than this percent, unset by default
 *   IMAGE_OPTIMIZER_TIMING_MIN_VALID_PERCENT  share of valid samples below which the timings are reported as degraded, default 50
 *
 * Unset timing thresholds flag nothing, timings are only listed. Set thresholds flag, which sets `regression=true`.
 * The exit code is 0 even when a regression is flagged, because the workflow decides what to do with the output.
 */
const animatedPages = new Set(["animated.png"]);
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The cache key depends on `Accept`, so the same URL with another `Accept` is another sample. */
const sampleKey = (image: ImageTiming) => `${image.accept} ${image.url}`;

interface Raster {
  width: number;
  height: number;
  data: Uint8Array;
}

if (process.argv[2] === "--aggregate") {
  const directories = process.argv.slice(3);
  if (directories.length === 0) {
    console.error("Usage: bun imageOptimizer/compare.ts --aggregate <dir...>");
    process.exit(1);
  }
  console.log(await aggregate(directories));
  process.exit(0);
}

const [baselineDirectory, currentDirectory, diffDirectory] = process.argv.slice(2);
if (
  baselineDirectory === undefined ||
  currentDirectory === undefined ||
  diffDirectory === undefined
) {
  console.error("Usage: bun imageOptimizer/compare.ts <baselineDir> <currentDir> <diffDir>");
  process.exit(1);
}

const pixelTolerance = numberFromEnv("IMAGE_OPTIMIZER_PIXEL_TOLERANCE") ?? 2;
const maxPercent = numberFromEnv("IMAGE_OPTIMIZER_PIXEL_MAX_PERCENT") ?? 0.1;
const animatedMaxPercent = numberFromEnv("IMAGE_OPTIMIZER_ANIMATED_MAX_PERCENT") ?? 5;
const timingMaxMs = numberFromEnv("IMAGE_OPTIMIZER_TIMING_MAX_MS");
const timingRegressionPercent = numberFromEnv("IMAGE_OPTIMIZER_TIMING_REGRESSION_PERCENT");

const timingMinValidPercent = numberFromEnv("IMAGE_OPTIMIZER_TIMING_MIN_VALID_PERCENT") ?? 50;

const currentPages = pngFiles(currentDirectory);
if (currentPages.length === 0) {
  console.error(`No screenshots found in ${currentDirectory}`);
  process.exit(1);
}
const baselinePages = new Set(pngFiles(baselineDirectory));
const baselineFound = baselinePages.size > 0;

const identical: Array<string> = [];
const regressedPages: Array<{ page: string; detail: string }> = [];
const newPages: Array<string> = [];
const tolerated: Array<{ page: string; percent: number }> = [];
const removedPages = [...baselinePages].filter((page) => !currentPages.includes(page));

if (baselineFound) {
  await mkdir(diffDirectory, { recursive: true });
  for (const page of currentPages) {
    if (!baselinePages.has(page)) {
      newPages.push(page);
      continue;
    }
    const baselineBytes = await Bun.file(join(baselineDirectory, page)).bytes();
    const currentBytes = await Bun.file(join(currentDirectory, page)).bytes();
    if (hash(baselineBytes) === hash(currentBytes)) {
      identical.push(page);
      continue;
    }
    let baselineImage: Raster;
    let currentImage: Raster;
    try {
      baselineImage = decodePng(baselineBytes);
      currentImage = decodePng(currentBytes);
    } catch (error) {
      regressedPages.push({
        page,
        detail: `bytes differ and the PNG could not be decoded: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    const result = diff(baselineImage, currentImage);
    const limit = animatedPages.has(page) ? animatedMaxPercent : maxPercent;
    const dimensionsDiffer =
      baselineImage.width !== currentImage.width || baselineImage.height !== currentImage.height;
    if (dimensionsDiffer || result.percent > limit) {
      await Bun.write(join(diffDirectory, page), encodePng(result.image));
      regressedPages.push({
        page,
        detail: dimensionsDiffer
          ? `size ${baselineImage.width}x${baselineImage.height} -> ${currentImage.width}x${currentImage.height}`
          : `${result.percent.toFixed(3)}% of pixels differ (limit ${limit}%)`,
      });
    } else {
      tolerated.push({ page, percent: result.percent });
    }
  }
}

const baselineTimings = await readTimings(baselineDirectory);
const currentTimings = await readTimings(currentDirectory);
const currentWarmup = await readWarmup(currentDirectory);
const timingRows = timingComparison();
const invalidTimings = (currentTimings ?? []).filter((image) => !isValid(image));
const timingsStatus =
  currentTimings === undefined
    ? "missing"
    : currentTimings.length === 0 ||
        (timingRows.length / currentTimings.length) * 100 < timingMinValidPercent
      ? "degraded"
      : "ok";
if (timingsStatus === "degraded") {
  console.log(
    `::warning::Only ${timingRows.length} of ${currentTimings!.length} timing samples are valid cache misses, so the timing gate says little about this run`,
  );
}
const timingFlags = timingRows.filter((row) => row.flag !== undefined);

for (const page of removedPages) {
  regressedPages.push({ page, detail: "present in the baseline, missing in the current run" });
}

const regression = regressedPages.length > 0 || timingFlags.length > 0;
const summary = renderSummary();
console.log(summary);
if (process.env.GITHUB_OUTPUT !== undefined) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `regression=${regression}\nbaseline=${baselineFound ? "found" : "missing"}\ntimings=${timingsStatus}\n`,
  );
}
if (process.env.GITHUB_STEP_SUMMARY !== undefined) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
}
process.exit(0);

function numberFromEnv(name: string): number | undefined {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`${name} must be a number, got "${value}"`);
  }
  return parsed;
}

function pngFiles(directory: string): Array<string> {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory)
    .filter((name) => name.endsWith(".png"))
    .sort();
}

function hash(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

async function readTimings(directory: string): Promise<Array<ImageTiming> | undefined> {
  const file = Bun.file(join(directory, "timings.json"));
  if (!(await file.exists())) {
    return undefined;
  }
  try {
    const parsed = (await file.json()) as { schemaVersion?: unknown; images?: unknown };
    if (parsed.schemaVersion !== 2 || !Array.isArray(parsed.images)) {
      return undefined;
    }
    return parsed.images as Array<ImageTiming>;
  } catch {
    return undefined;
  }
}

async function readWarmup(directory: string): Promise<ImageTiming | undefined> {
  try {
    const parsed = (await Bun.file(join(directory, "timings.json")).json()) as {
      schemaVersion?: unknown;
      warmup?: ImageTiming;
    };
    return parsed.schemaVersion === 2 ? parsed.warmup : undefined;
  } catch {
    return undefined;
  }
}

function isValid(image: ImageTiming): boolean {
  return image.valid === true && typeof image.totalMs === "number";
}

function timingComparison() {
  const rows: Array<{
    image: ImageTiming;
    baseline?: number;
    current: number;
    deltaMs?: number;
    deltaPercent?: number;
    flag?: string;
  }> = [];
  const baselineByKey = new Map(
    (baselineTimings ?? []).filter(isValid).map((image) => [sampleKey(image), image.totalMs!]),
  );
  for (const image of (currentTimings ?? []).filter(isValid)) {
    const current = image.totalMs!;
    const baseline = baselineByKey.get(sampleKey(image));
    const deltaMs = baseline === undefined ? undefined : current - baseline;
    const deltaPercent =
      baseline === undefined || baseline === 0 ? undefined : (deltaMs! / baseline) * 100;
    const flags: Array<string> = [];
    if (timingMaxMs !== undefined && current > timingMaxMs) {
      flags.push(`over ${timingMaxMs} ms`);
    }
    if (
      timingRegressionPercent !== undefined &&
      deltaPercent !== undefined &&
      deltaPercent > timingRegressionPercent
    ) {
      flags.push(`over +${timingRegressionPercent}% vs baseline`);
    }
    rows.push({
      image,
      baseline,
      current,
      deltaMs,
      deltaPercent,
      flag: flags.length > 0 ? flags.join(", ") : undefined,
    });
  }
  return rows;
}

function renderSummary(): string {
  const lines = ["## Image optimizer visual regression", ""];
  lines.push(
    `Baseline: ${baselineFound ? "found" : "missing, nothing to compare, so this run passes without review and becomes the baseline when it runs on main"}. Regression: ${regression ? "**yes**" : "no"}.`,
    "",
  );
  if (baselineFound) {
    lines.push(
      `Pages: ${currentPages.length} total, ${identical.length} byte-identical, ${tolerated.length} within tolerance, ${newPages.length} new, ${regressedPages.length} regressed.`,
      "",
    );
  }
  if (regressedPages.length > 0) {
    lines.push("### Regressed pages", "", "| Page | Difference |", "| --- | --- |");
    for (const { page, detail } of regressedPages) {
      lines.push(`| ${page} | ${detail} |`);
    }
    lines.push("", "Diff images are in the diff directory (differing pixels in red).", "");
  }
  if (newPages.length > 0) {
    lines.push("### New pages (not a regression)", "", ...newPages.map((page) => `- ${page}`), "");
  }
  if (tolerated.length > 0) {
    lines.push(
      "### Within tolerance",
      "",
      ...tolerated.map(({ page, percent }) => `- ${page}: ${percent.toFixed(3)}%`),
      "",
    );
  }
  if (currentTimings === undefined) {
    lines.push("No timings recorded in the current run (missing or not schemaVersion 2).", "");
    return lines.join("\n");
  }
  if (baselineTimings === undefined) {
    lines.push(
      "The baseline has no timings (missing or not schemaVersion 2), so there are no deltas.",
      "",
    );
  }
  if (timingsStatus === "degraded") {
    lines.push(
      `> **Timings degraded:** only ${timingRows.length} of ${currentTimings.length} samples are valid cache misses (minimum ${timingMinValidPercent}%). The timing gate did not check most images in this run, see the invalid samples below.`,
      "",
    );
  }
  if (currentWarmup !== undefined) {
    lines.push(
      `Warm-up request (throwaway URL \`${currentWarmup.url}\`, not part of the samples): ${currentWarmup.totalMs === undefined ? (currentWarmup.invalidReason ?? "failed") : `totalMs ${currentWarmup.totalMs.toFixed(0)}, headersMs ${currentWarmup.headersMs?.toFixed(0) ?? "-"}${currentWarmup.valid ? "" : ` (${currentWarmup.invalidReason})`}`}.`,
      "",
    );
  }
  if (timingFlags.length > 0) {
    lines.push("### Timing regressions", "", ...timingTable(timingFlags, true), "");
  }
  if (timingRows.length > 0) {
    const slowest = [...timingRows].sort((a, b) => b.current - a.current).slice(0, 10);
    lines.push("### Slowest images (totalMs)", "", ...timingTable(slowest, false), "");
    lines.push(
      "<details><summary>All image timings (sequential fetch, CloudFront cache miss, in fetch order)</summary>",
      "",
      ...timingTable(timingRows, false),
      "",
      "</details>",
      "",
    );
  }
  if (invalidTimings.length > 0) {
    lines.push(
      "### Invalid timing samples (excluded from thresholds and deltas)",
      "",
      "| Order | Image | Reason |",
      "| ---: | --- | --- |",
      ...invalidTimings.map(
        (image) => `| ${image.order} | \`${image.url}\` | ${image.invalidReason ?? "unknown"} |`,
      ),
      "",
    );
  }
  return lines.join("\n");

  function timingTable(rows: typeof timingRows, withFlag: boolean): Array<string> {
    const format = (value: number | undefined, digits = 0) =>
      value === undefined ? "-" : value.toFixed(digits);
    return [
      `| Order | Pages | Image | Outcome | Headers ms | Baseline ms | Current ms | Delta ms | Delta %${withFlag ? " | Flag" : ""} |`,
      `| ---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |${withFlag ? " --- |" : ""}`,
      ...rows.map(
        (row) =>
          `| ${row.image.order} | ${row.image.pages.join(", ")} | \`${row.image.url}\` | ${row.image.outcome ?? "-"} | ${format(row.image.headersMs)} | ${format(row.baseline)} | ${format(row.current)} | ${format(row.deltaMs)} | ${format(row.deltaPercent, 1)}${withFlag ? ` | ${row.flag}` : ""} |`,
      ),
    ];
  }
}

async function aggregate(directories: Array<string>): Promise<string> {
  const total = new Map<string, Array<number>>();
  const headers = new Map<string, Array<number>>();
  const outcomes = new Map<string, number>();
  const firstRequests: Array<string> = [];
  const warmups: Array<string> = [];
  const allTotal: Array<number> = [];
  const allHeaders: Array<number> = [];
  let invalid = 0;
  for (const directory of directories) {
    const images = (await readTimings(directory)) ?? [];
    const warmup = await readWarmup(directory);
    if (warmup?.totalMs !== undefined) {
      warmups.push(
        `| ${directory} | \`${warmup.url}\` | ${warmup.totalMs.toFixed(0)} | ${warmup.headersMs?.toFixed(0) ?? "-"} | ${warmup.valid ? "yes" : (warmup.invalidReason ?? "no")} |`,
      );
    }
    for (const image of images) {
      if (!isValid(image)) {
        invalid++;
        continue;
      }
      const key = `\`${image.url}\`${image.accept === "any" ? " (Accept */*)" : ""}`;
      total.set(key, [...(total.get(key) ?? []), image.totalMs!]);
      allTotal.push(image.totalMs!);
      if (image.headersMs !== undefined) {
        headers.set(key, [...(headers.get(key) ?? []), image.headersMs]);
        allHeaders.push(image.headersMs);
      }
      const outcome = image.outcome ?? "none";
      outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);
      if (image.order < 5) {
        firstRequests.push(
          `| ${directory} | ${image.order} | \`${image.url}\` | ${image.totalMs!.toFixed(0)} | ${image.headersMs?.toFixed(0) ?? "-"} |`,
        );
      }
    }
  }
  const row = (label: string, values: Array<number> | undefined) => {
    const sorted = [...(values ?? [])].sort((a, b) => a - b);
    if (sorted.length === 0) {
      return `| ${label} | 0 | - | - | - | - |`;
    }
    const cells = [sorted[0], percentile(sorted, 50), percentile(sorted, 95), sorted.at(-1)];
    return `| ${label} | ${sorted.length} | ${cells.map((cell) => cell!.toFixed(0)).join(" | ")} |`;
  };
  const table = (title: string, byImage: Map<string, Array<number>>, all: Array<number>) => [
    title,
    "",
    "| Image | Count | Min | p50 | p95 | Max |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...[...byImage].map(([key, values]) => row(key, values)),
    row("**All images**", all),
    "",
  ];
  return [
    `Aggregated valid samples over ${directories.length} run(s), ${invalid} invalid sample(s) excluded`,
    "",
    ...table("totalMs", total, allTotal),
    ...table("headersMs", headers, allHeaders),
    "Outcome distribution (X-Image-Optimizer)",
    "",
    "| Outcome | Count |",
    "| --- | ---: |",
    ...[...outcomes].map(([outcome, count]) => `| ${outcome} | ${count} |`),
    "",
    "Warm-up requests (throwaway URL fetched first, these pay DNS, TLS and the Lambda cold start, not counted above)",
    "",
    "| Run | Image | totalMs | headersMs | Valid miss |",
    "| --- | --- | ---: | ---: | --- |",
    ...warmups,
    "",
    "First requests of each run (fetch order 0 to 4, after the warm-up)",
    "",
    "| Run | Order | Image | totalMs | headersMs |",
    "| --- | ---: | --- | ---: | ---: |",
    ...firstRequests,
  ].join("\n");

  function percentile(sorted: Array<number>, percent: number): number {
    const index = Math.min(sorted.length - 1, Math.ceil((percent / 100) * sorted.length) - 1);
    return sorted[Math.max(0, index)]!;
  }
}

function decodePng(bytes: Uint8Array): Raster {
  const buffer = Buffer.from(bytes);
  if (!buffer.subarray(0, 8).equals(pngSignature)) {
    throw new Error("Not a PNG file");
  }
  let width = 0;
  let height = 0;
  let colorType = 0;
  let palette = Buffer.alloc(0);
  let transparency = Buffer.alloc(0);
  const chunks: Array<Buffer> = [];
  for (let offset = 8; offset < buffer.length;) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      colorType = body[9]!;
      if (body[8] !== 8 || body[12] !== 0) {
        throw new Error("Only 8-bit non-interlaced PNG files are supported");
      }
    } else if (type === "PLTE") {
      palette = body;
    } else if (type === "tRNS") {
      transparency = body;
    } else if (type === "IDAT") {
      chunks.push(body);
    } else if (type === "IEND") {
      break;
    }
  }
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (channels === undefined) {
    throw new Error(`Unsupported PNG color type ${colorType}`);
  }
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(chunks));
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const source = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[y * stride + x - channels]! : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
      const upLeft = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels]! : 0;
      const value = raw[source + x]!;
      let predictor = 0;
      if (filter === 1) {
        predictor = left;
      } else if (filter === 2) {
        predictor = up;
      } else if (filter === 3) {
        predictor = (left + up) >> 1;
      } else if (filter === 4) {
        const estimate = left + up - upLeft;
        const distanceLeft = Math.abs(estimate - left);
        const distanceUp = Math.abs(estimate - up);
        const distanceUpLeft = Math.abs(estimate - upLeft);
        predictor =
          distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft
            ? left
            : distanceUp <= distanceUpLeft
              ? up
              : upLeft;
      } else if (filter !== 0) {
        throw new Error(`Unsupported PNG filter ${filter}`);
      }
      pixels[y * stride + x] = (value + predictor) & 0xff;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    const from = index * channels;
    const to = index * 4;
    if (colorType === 6) {
      data.set(pixels.subarray(from, from + 4), to);
    } else if (colorType === 2) {
      data.set(pixels.subarray(from, from + 3), to);
      data[to + 3] = 255;
    } else if (colorType === 0 || colorType === 4) {
      data.fill(pixels[from]!, to, to + 3);
      data[to + 3] = colorType === 4 ? pixels[from + 1]! : 255;
    } else {
      const entry = pixels[from]! * 3;
      data.set(palette.subarray(entry, entry + 3), to);
      data[to + 3] = transparency[pixels[from]!] ?? 255;
    }
  }
  return { width, height, data };
}

function diff(baseline: Raster, current: Raster): { percent: number; image: Raster } {
  const width = Math.max(baseline.width, current.width);
  const height = Math.max(baseline.height, current.height);
  const data = new Uint8Array(width * height * 4);
  let differing = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4;
      const inBaseline = x < baseline.width && y < baseline.height;
      const inCurrent = x < current.width && y < current.height;
      let differs = inBaseline !== inCurrent;
      if (inBaseline && inCurrent) {
        const a = (y * baseline.width + x) * 4;
        const b = (y * current.width + x) * 4;
        for (let channel = 0; channel < 4 && !differs; channel++) {
          differs =
            Math.abs(baseline.data[a + channel]! - current.data[b + channel]!) > pixelTolerance;
        }
        const gray = Math.round(
          (current.data[b]! + current.data[b + 1]! + current.data[b + 2]!) / 3 / 3 + 170,
        );
        data.set([gray, gray, gray, 255], to);
      }
      if (differs) {
        differing++;
        data.set([255, 0, 0, 255], to);
      }
    }
  }
  return { percent: (differing / (width * height)) * 100, image: { width, height, data } };
}

function encodePng({ width, height, data }: Raster): Uint8Array {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    pngSignature,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);

  function chunk(type: string, body: Buffer): Buffer {
    const typed = Buffer.concat([Buffer.from(type, "latin1"), body]);
    const result = Buffer.alloc(typed.length + 8);
    result.writeUInt32BE(body.length, 0);
    typed.copy(result, 4);
    result.writeUInt32BE(Bun.hash.crc32(typed), typed.length + 4);
    return result;
  }
}
