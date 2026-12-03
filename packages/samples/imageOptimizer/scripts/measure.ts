import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { animatedGif, fixturesDirectory, frame, rgbaPng } from "../fixtures.ts";

const photosDirectory = join(import.meta.dirname, "..", "photos");
const imageAccept = "image/webp,image/avif,image/*,*/*;q=0.8";
const gapMs = 1200;
const burstQuality = 30;
const primeQuality = 100;
const missQualityBase = 60;

const { values: options } = parseArgs({
  options: {
    url: { type: "string" },
    stack: { type: "string", default: "SamplesImageOptimizer" },
    profile: { type: "string", default: "shared-dev" },
    region: { type: "string", default: "eu-central-1" },
    samples: { type: "string", default: "10" },
    only: { type: "string" },
    out: { type: "string" },
    idleMinutes: { type: "string" },
    keep: { type: "boolean", default: false },
    burstOnly: { type: "boolean", default: false },
    noPrime: { type: "boolean", default: false },
  },
});
const samplesPerCase = Number(options.samples);

interface StackOutputs {
  url: string;
  sourceBucket: string;
  intermediateBucket: string;
  functionName: string;
}

interface Case {
  id: string;
  group: string;
  source: string;
  query: string;
  bust: "quality" | "source";
  samples?: number;
  qualityBase?: number;
}

interface FirstEverCase {
  id: string;
  source: string;
  query: string;
  samples?: number;
}

interface Sample {
  caseId: string;
  kind: "burst" | "miss" | "hit" | "firstEver" | "idle";
  url: string;
  startMs: number;
  ttfbMs: number;
  ttlbMs: number;
  status: number;
  bytes: number;
  cache: string;
  outcome: string;
  contentType: string;
  pop: string;
  requestId: string;
}

interface Report {
  durationMs: number;
  billedMs: number;
  memorySizeMb: number;
  maxMemoryMb: number;
  initMs?: number;
}

const cases: Array<Case> = [
  c("resize-w400", "plain resize", "01.jpeg", "w=400"),
  c("resize-w1200", "plain resize", "01.jpeg", "w=1200"),
  c("resize-w2400", "plain resize", "01.jpeg", "w=2400"),
  c("resize-w3200-nobucket", "plain resize", "01.jpeg", "w=3200"),
  c("resize-02-w2900", "plain resize", "02.jpeg", "w=2900"),
  c("resize-02-w5000-nobucket", "plain resize", "02.jpeg", "w=5000"),
  c("fit-clip", "fit", "01.jpeg", "fit=clip&h=800&w=800"),
  c("fit-max", "fit", "01.jpeg", "fit=max&h=800&w=800"),
  c("fit-scale", "fit", "01.jpeg", "fit=scale&h=800&w=800"),
  c("dpr-2", "dpr", "01.jpeg", "dpr=2&w=400"),
  c("rot-90", "orientation", "01.jpeg", "rot=90&w=800"),
  c("flip-h", "orientation", "01.jpeg", "flip=h&w=800"),
  c("fm-webp", "format", "01.jpeg", "fm=webp&w=800"),
  c("fm-jpg", "format", "01.jpeg", "fm=jpg&w=800"),
  c("fm-png", "format", "01.jpeg", "fm=png&w=800"),
  { ...c("q-high-webp", "quality", "01.jpeg", "fm=webp&w=800"), qualityBase: 90 },
  { ...c("q-high-jpg", "quality", "01.jpeg", "fm=jpg&w=800"), qualityBase: 90 },
  c("placeholder", "placeholder", "01.jpeg", "placeholder=1&w=400"),
  c("bg-flatten-small-png", "background", "alpha.png", "bg=ffffff&fm=jpg&w=400"),
  c("bg-flatten-large-png", "background", "alpha-large.png", "bg=ffffff&fm=jpg&w=1200"),
  c("crop-center", "crop", "01.jpeg", "fit=crop&h=400&w=400"),
  c("crop-edge", "crop", "01.jpeg", "crop=top,left&fit=crop&h=400&w=400"),
  c("crop-focalpoint", "crop", "01.jpeg", "crop=focalpoint&fit=crop&fp-x=0.3&fp-y=0.4&h=400&w=400"),
  c(
    "crop-focalpoint-zoom",
    "crop",
    "01.jpeg",
    "crop=focalpoint&fit=crop&fp-x=0.3&fp-y=0.4&fp-z=2&h=400&w=400",
  ),
  c("crop-entropy", "crop", "01.jpeg", "crop=entropy&fit=crop&h=400&w=400"),
  c("crop-entropy-02", "crop", "02.jpeg", "crop=entropy&fit=crop&h=400&w=400"),
  c("pad-fill", "pad", "01.jpeg", "bg=ffffff&fit=fill&h=800&w=800"),
  c("pad-fillmax-png", "pad", "01.jpeg", "fit=fillmax&fm=png&h=800&w=800"),
  c("rect-small", "rect", "01.jpeg", "rect=100,100,800,600"),
  c("rect-small-resize", "rect", "01.jpeg", "rect=1000,500,2000,1500&w=400"),
  c("rect-fractions", "rect", "01.jpeg", "rect=0.25,0.25,0.5,0.5"),
  c("rect-fractions-resize", "rect", "01.jpeg", "rect=0.25,0.25,0.5,0.5&w=400"),
  c("rect-keywords", "rect", "01.jpeg", "rect=center,middle,0.5,0.5"),
  c("rect-large-02", "rect", "02.jpeg", "rect=0,0,5000,4000"),
  c("rect-large-02-resize", "rect", "02.jpeg", "rect=0,0,5000,4000&w=800"),
  { ...c("original-still-gif", "original", "still.gif", "original=1"), bust: "source" },
  { ...c("original-small-png", "original", "alpha.png", "original=1"), bust: "source" },
  { ...c("original-01-3mb", "original", "01.jpeg", "original=1"), bust: "source", samples: 5 },
  { ...c("original-02-4mb", "original", "02.jpeg", "original=1"), bust: "source", samples: 5 },
  {
    ...c("original-huge-jpeg-6mb", "original", "huge.jpeg", "original=1"),
    bust: "source",
    samples: 5,
  },
  {
    ...c("original-blob-20mb", "original", "blob-20mb.jpg", "original=1"),
    bust: "source",
    samples: 3,
  },
  c("anim-small-gif", "animation", "animated-small.gif", "w=80"),
  c("anim-small-webp", "animation", "animated-small.webp", "w=80"),
  c("anim-large-gif", "animation", "animated-large.gif", "w=320"),
  c("anim-large-webp", "animation", "animated-large.webp", "w=320"),
  { ...c("anim-30f-2000-gif", "animation", "animated-30f-2000.gif", "w=500"), samples: 5 },
  { ...c("huge-w400", "very large source", "huge.jpeg", "w=400"), samples: 5 },
  { ...c("huge-w3000", "very large source", "huge.jpeg", "w=3000"), samples: 5 },
  { ...c("huge-w7000-nobucket", "very large source", "huge.jpeg", "w=7000"), samples: 3 },
  {
    ...c("huge-rect-resize", "very large source", "huge.jpeg", "rect=0,0,6000,5000&w=800"),
    samples: 5,
  },
  {
    ...c("huge-rect-small", "very large source", "huge.jpeg", "rect=4000,3000,800,600"),
    samples: 5,
  },
  { ...c("huge-rect-full", "very large source", "huge.jpeg", "rect=0,0,8000,6000"), samples: 3 },
  {
    ...c("huge-rect-full-q75", "very large source", "huge.jpeg", "rect=0,0,8000,6000"),
    qualityBase: 75,
    samples: 2,
  },
  {
    ...c("original-blob-100mb", "original", "blob-100mb.jpg", "original=1"),
    bust: "source",
    samples: 2,
  },
];

const firstEverCases: Array<FirstEverCase> = [
  { id: "first-w400-bucket500", source: "01.jpeg", query: "w=400" },
  { id: "first-w1200-bucket1500", source: "01.jpeg", query: "w=1200" },
  { id: "first-w2400-bucket2500", source: "01.jpeg", query: "w=2400" },
  { id: "first-02-w2900-bucket3000", source: "02.jpeg", query: "w=2900" },
  { id: "first-huge-w400-bucket500", source: "huge.jpeg", query: "w=400", samples: 5 },
  { id: "first-huge-w3000-bucket3000", source: "huge.jpeg", query: "w=3000", samples: 5 },
  {
    id: "first-rect-small-resize-bucket1000",
    source: "01.jpeg",
    query: "rect=1000,500,2000,1500&w=400",
  },
  {
    id: "first-rect-large-02-resize-bucket1000",
    source: "02.jpeg",
    query: "rect=0,0,5000,4000&w=800",
  },
  {
    id: "first-huge-rect-resize-bucket1500",
    source: "huge.jpeg",
    query: "rect=0,0,6000,5000&w=800",
    samples: 5,
  },
];

const sourceLoaders: Record<string, () => Promise<Uint8Array>> = {
  "01.jpeg": () => read(join(photosDirectory, "01.jpeg")),
  "02.jpeg": () => read(join(photosDirectory, "02.jpeg")),
  "alpha.png": () => read(join(fixturesDirectory, "alpha.png")),
  "still.gif": () => read(join(fixturesDirectory, "still.gif")),
  "animated-small.gif": () => read(join(fixturesDirectory, "animated-small.gif")),
  "animated-small.webp": () => read(join(fixturesDirectory, "animated-small.webp")),
  "animated-large.gif": () => read(join(fixturesDirectory, "animated-large.gif")),
  "animated-large.webp": () => read(join(fixturesDirectory, "animated-large.webp")),
  "huge.jpeg": hugeJpeg,
  "alpha-large.png": largeAlphaPng,
  "animated-30f-2000.gif": async () => animatedGif({ width: 2000, height: 2000, count: 30 }),
  "blob-20mb.jpg": async () => randomBytes(20),
  "blob-100mb.jpg": async () => randomBytes(100),
};

if (options.idleMinutes != null) {
  await idleRun(Number(options.idleMinutes));
} else {
  await fullRun();
}

function c(id: string, group: string, source: string, query: string): Case {
  return { id, group, source, query, bust: "quality" };
}

async function fullRun(): Promise<void> {
  const stack = await resolveStack();
  const runId = Date.now().toString(36);
  const filters = options.only?.split(",") ?? [];
  const matches = (id: string): boolean =>
    filters.length === 0 || filters.some((filter) => id.includes(filter));
  const selected = cases.filter((entry) => matches(entry.id));
  const selectedFirstEver = options.burstOnly
    ? []
    : firstEverCases.filter((entry) => matches(entry.id));
  const prefix = `assets/measure/${runId}`;
  const intermediatesBefore = await listObjects(stack.intermediateBucket);
  const samples: Array<Sample> = [];
  const anomalies: Array<string> = [];
  console.log(`run ${runId} against ${stack.url}`);

  try {
    await upload({ stack, prefix, selected, selectedFirstEver });
    const baseline = await measureBaseline(stack.url);
    if (!options.noPrime) await prime({ stack, prefix, selected });
    samples.push(...(await burst({ stack, prefix, selected })));
    for (const entry of options.burstOnly ? [] : selected) {
      const measured = await measureCase({ stack, prefix, entry, anomalies });
      samples.push(...measured);
      console.log(`${entry.id}: ${summarize(measured)}`);
    }
    for (const entry of selectedFirstEver) {
      const measured = await measureFirstEver({ stack, prefix, entry, anomalies });
      samples.push(...measured);
      console.log(`${entry.id}: ${summarize(measured)}`);
    }
    const intermediatesAfter = await listObjects(stack.intermediateBucket);
    const created = intermediatesAfter.filter(
      (object) => !intermediatesBefore.some((before) => before.key === object.key),
    );
    const reports = await harvestReports({ stack, samples });
    const result = { runId, stack, baseline, samples, reports, created, anomalies };
    const directory = options.out ?? (await mkdtemp(join(tmpdir(), "image-optimizer-measure-")));
    await mkdir(directory, { recursive: true });
    const file = join(directory, `measure-${runId}.json`);
    await writeFile(file, JSON.stringify(result, null, 2));
    console.log(`raw results: ${file}`);
    printTables({ samples, reports, created, baseline, anomalies });
    if (!options.keep) await cleanup({ stack, prefix, created });
  } catch (error) {
    if (!options.keep) {
      const after = await listObjects(stack.intermediateBucket);
      const created = after.filter(
        (object) => !intermediatesBefore.some((before) => before.key === object.key),
      );
      await cleanup({ stack, prefix, created });
    }
    throw error;
  }
}

interface UploadProps {
  stack: StackOutputs;
  prefix: string;
  selected: Array<Case>;
  selectedFirstEver: Array<FirstEverCase>;
}

async function upload(props: UploadProps): Promise<void> {
  const { stack, prefix } = props;
  const neededSources = new Set([
    ...props.selected.map((entry) => entry.source),
    ...props.selectedFirstEver.map((entry) => entry.source),
  ]);
  const directory = await mkdtemp(join(tmpdir(), "image-optimizer-sources-"));
  for (const name of neededSources) {
    const load = sourceLoaders[name];
    if (load == null) throw new Error(`Unknown source ${name}`);
    const bytes = await load();
    const file = join(directory, name);
    await Bun.write(file, bytes);
    await aws([
      "s3",
      "cp",
      file,
      `s3://${stack.sourceBucket}/${prefix}/${name}`,
      "--only-show-errors",
    ]);
    console.log(`uploaded ${name} (${bytes.length} bytes)`);
  }
  const copies: Array<{ from: string; to: string }> = [];
  for (const entry of props.selected) {
    if (entry.bust !== "source") continue;
    const count = (entry.samples ?? samplesPerCase) + 1;
    for (let index = 0; index < count; index++) {
      copies.push({
        from: `${prefix}/${entry.source}`,
        to: `${prefix}/${entry.id}/${index}/${entry.source}`,
      });
    }
  }
  for (const entry of props.selectedFirstEver) {
    const count = entry.samples ?? samplesPerCase;
    for (let index = 0; index < count; index++) {
      copies.push({
        from: `${prefix}/${entry.source}`,
        to: `${prefix}/${entry.id}/${index}/${entry.source}`,
      });
    }
  }
  await runLimited(copies, 8, async (copy) => {
    await aws([
      "s3api",
      "copy-object",
      "--bucket",
      stack.sourceBucket,
      "--copy-source",
      `${stack.sourceBucket}/${copy.from}`,
      "--key",
      copy.to,
    ]);
  });
}

interface PhaseProps {
  stack: StackOutputs;
  prefix: string;
  selected: Array<Case>;
}

async function prime(props: PhaseProps): Promise<void> {
  for (const entry of props.selected) {
    if (entry.bust === "source") continue;
    const url = qualityUrl({ ...props, entry, quality: primeQuality });
    await timedFetch({ caseId: entry.id, kind: "miss", url });
  }
  console.log("primed intermediates");
}

async function burst(props: PhaseProps): Promise<Array<Sample>> {
  await Bun.sleep(gapMs);
  const results = await Promise.all(
    props.selected.map((entry) => {
      const url =
        entry.bust === "source"
          ? sourceUrl({ ...props, entry, index: entry.samples ?? samplesPerCase })
          : qualityUrl({ ...props, entry, quality: burstQuality });
      return timedFetch({ caseId: entry.id, kind: "burst", url });
    }),
  );
  console.log(`burst of ${results.length} concurrent requests done`);
  await Bun.sleep(gapMs * 3);
  return results;
}

interface UrlProps {
  stack: StackOutputs;
  prefix: string;
  entry: Case;
}

interface MeasureProps {
  stack: StackOutputs;
  prefix: string;
  entry: Case;
  anomalies: Array<string>;
}

async function measureCase(props: MeasureProps): Promise<Array<Sample>> {
  const { entry } = props;
  const count = entry.samples ?? samplesPerCase;
  const urls: Array<string> = [];
  for (let index = 0; index < count; index++) {
    urls.push(
      entry.bust === "source"
        ? sourceUrl({ ...props, index })
        : qualityUrl({ ...props, quality: (entry.qualityBase ?? missQualityBase) + index }),
    );
  }
  const misses: Array<Sample> = [];
  for (const url of urls) {
    const sample = await timedFetch({ caseId: entry.id, kind: "miss", url });
    checkSample({ sample, expectCache: "Miss", anomalies: props.anomalies });
    misses.push(sample);
    await Bun.sleep(gapMs);
  }
  const hits: Array<Sample> = [];
  for (const url of urls) {
    const sample = await timedFetch({ caseId: entry.id, kind: "hit", url });
    checkSample({ sample, expectCache: "Hit", anomalies: props.anomalies });
    hits.push(sample);
  }
  return [...misses, ...hits];
}

async function measureFirstEver(props: {
  stack: StackOutputs;
  prefix: string;
  entry: FirstEverCase;
  anomalies: Array<string>;
}): Promise<Array<Sample>> {
  const { entry, stack, prefix } = props;
  const results: Array<Sample> = [];
  for (let index = 0; index < (entry.samples ?? samplesPerCase); index++) {
    const key = `${prefix}/${entry.id}/${index}/${entry.source}`;
    const url = `${stack.url}/${key}?${entry.query}&q=${missQualityBase}`;
    const sample = await timedFetch({ caseId: entry.id, kind: "firstEver", url });
    checkSample({ sample, expectCache: "Miss", anomalies: props.anomalies });
    results.push(sample);
    await Bun.sleep(gapMs);
  }
  return results;
}

function qualityUrl(props: UrlProps & { quality: number }): string {
  const { entry } = props;
  return `${props.stack.url}/${props.prefix}/${entry.source}?${entry.query}&q=${props.quality}`;
}

function sourceUrl(props: UrlProps & { index: number }): string {
  const { entry } = props;
  return `${props.stack.url}/${props.prefix}/${entry.id}/${props.index}/${entry.source}?${entry.query}`;
}

interface TimedFetchProps {
  caseId: string;
  kind: Sample["kind"];
  url: string;
}

async function timedFetch(props: TimedFetchProps): Promise<Sample> {
  const startMs = Date.now();
  const started = performance.now();
  const response = await fetch(props.url, {
    headers: { Accept: imageAccept },
    signal: AbortSignal.timeout(90_000),
  });
  const ttfbMs = performance.now() - started;
  const body = await response.arrayBuffer();
  const ttlbMs = performance.now() - started;
  return {
    caseId: props.caseId,
    kind: props.kind,
    url: props.url,
    startMs,
    ttfbMs,
    ttlbMs,
    status: response.status,
    bytes: body.byteLength,
    cache: response.headers.get("x-cache") ?? "",
    outcome: response.headers.get("x-image-optimizer") ?? "",
    contentType: response.headers.get("content-type") ?? "",
    pop: response.headers.get("x-amz-cf-pop") ?? "",
    requestId: response.headers.get("x-amzn-requestid") ?? "",
  };
}

function checkSample(props: {
  sample: Sample;
  expectCache: "Miss" | "Hit";
  anomalies: Array<string>;
}): void {
  const { sample } = props;
  if (sample.status !== 200) {
    props.anomalies.push(`${sample.caseId} ${sample.kind}: status ${sample.status} ${sample.url}`);
  }
  if (!sample.cache.startsWith(props.expectCache)) {
    props.anomalies.push(`${sample.caseId} ${sample.kind}: x-cache "${sample.cache}"`);
  }
  if (sample.outcome === "") {
    props.anomalies.push(`${sample.caseId} ${sample.kind}: no X-Image-Optimizer header`);
  }
}

interface Baseline {
  url: string;
  pop: string;
  bytes: number;
  hitMedianMs: number;
  hitP90Ms: number;
  hits: number;
}

async function measureBaseline(baseUrl: string): Promise<Baseline> {
  const url = `${baseUrl}/assets/files/logo.svg`;
  await timedFetch({ caseId: "baseline", kind: "miss", url });
  await Bun.sleep(500);
  const hits: Array<Sample> = [];
  for (let index = 0; index < 30; index++) {
    hits.push(await timedFetch({ caseId: "baseline", kind: "hit", url }));
  }
  const timings = hits.filter((sample) => sample.cache.startsWith("Hit"));
  const last = hits[hits.length - 1];
  return {
    url,
    pop: last?.pop ?? "",
    bytes: last?.bytes ?? 0,
    hitMedianMs: median(timings.map((sample) => sample.ttlbMs)),
    hitP90Ms: percentile90(timings.map((sample) => sample.ttlbMs)),
    hits: timings.length,
  };
}

interface HarvestProps {
  stack: StackOutputs;
  samples: Array<Sample>;
}

async function harvestReports(props: HarvestProps): Promise<Record<string, Report>> {
  const wanted = new Set(props.samples.map((sample) => sample.requestId).filter((id) => id !== ""));
  const startMs = Math.min(...props.samples.map((sample) => sample.startMs)) - 60_000;
  const found: Record<string, Report> = {};
  const logGroup = (
    await aws([
      "lambda",
      "get-function-configuration",
      "--function-name",
      props.stack.functionName,
      "--query",
      "LoggingConfig.LogGroup",
      "--output",
      "text",
    ])
  ).trim();
  for (let attempt = 0; attempt < 8; attempt++) {
    await Bun.sleep(attempt === 0 ? 30_000 : 20_000);
    const output = await aws([
      "logs",
      "filter-log-events",
      "--log-group-name",
      logGroup,
      "--filter-pattern",
      '"REPORT RequestId"',
      "--start-time",
      String(startMs),
      "--output",
      "json",
    ]);
    const parsed: { events: Array<{ message: string }> } = JSON.parse(output);
    for (const event of parsed.events) {
      const report = parseReport(event.message);
      if (report != null && wanted.has(report.requestId)) found[report.requestId] = report.report;
    }
    if (Object.keys(found).length >= wanted.size) break;
  }
  return found;
}

function parseReport(message: string): { requestId: string; report: Report } | undefined {
  const match =
    /RequestId: (\S+)\s+Duration: ([\d.]+) ms\s+Billed Duration: (\d+) ms\s+Memory Size: (\d+) MB\s+Max Memory Used: (\d+) MB(?:\s+Init Duration: ([\d.]+) ms)?/.exec(
      message,
    );
  if (match == null) return undefined;
  const [, requestId, duration, billed, memorySize, maxMemory, init] = match;
  if (requestId == null) return undefined;
  return {
    requestId,
    report: {
      durationMs: Number(duration),
      billedMs: Number(billed),
      memorySizeMb: Number(memorySize),
      maxMemoryMb: Number(maxMemory),
      initMs: init == null ? undefined : Number(init),
    },
  };
}

async function idleRun(minutes: number): Promise<void> {
  const stack = await resolveStack();
  console.log(`idle for ${minutes} minutes before the first request`);
  await Bun.sleep(minutes * 60_000);
  const samples: Array<Sample> = [];
  for (let index = 0; index < 3; index++) {
    const width = 300 + Math.floor(Math.random() * 1000);
    const quality = 1 + Math.floor(Math.random() * 99);
    const url = `${stack.url}/assets/photos/01.jpeg?q=${quality}&w=${width}`;
    samples.push(await timedFetch({ caseId: "idle", kind: "idle", url }));
    await Bun.sleep(5000);
  }
  const reports = await harvestReports({ stack, samples });
  for (const sample of samples) {
    const report = reports[sample.requestId];
    console.log(
      `${sample.ttlbMs.toFixed(0)} ms ttlb, ${sample.cache}, init ${report?.initMs ?? "none"}, duration ${report?.durationMs}, max memory ${report?.maxMemoryMb}`,
    );
  }
  const directory = options.out ?? (await mkdtemp(join(tmpdir(), "image-optimizer-measure-")));
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, `idle-${Date.now()}.json`),
    JSON.stringify({ samples, reports }, null, 2),
  );
}

interface TablesProps {
  samples: Array<Sample>;
  reports: Record<string, Report>;
  created: Array<ObjectInfo>;
  baseline: Baseline;
  anomalies: Array<string>;
}

function printTables(props: TablesProps): void {
  const { samples, reports } = props;
  const pops = [...new Set(samples.map((sample) => sample.pop))].join(", ");
  console.log(
    `\nbaseline small object hit (logo.svg, ${props.baseline.bytes} bytes, ${props.baseline.pop}): median ${props.baseline.hitMedianMs.toFixed(0)} ms, p90 ${props.baseline.hitP90Ms.toFixed(0)} ms, n=${props.baseline.hits}`,
  );
  console.log(`pops seen: ${pops}`);

  console.log(
    "\n| case | n | miss median ms | miss p90 ms | hit median ms | hit p90 ms | bytes | lambda duration median ms | billed median ms |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const id of caseIds(samples, "miss")) {
    const misses = samples.filter((sample) => sample.caseId === id && sample.kind === "miss");
    const hits = samples.filter(
      (sample) => sample.caseId === id && sample.kind === "hit" && sample.cache.startsWith("Hit"),
    );
    const own = misses.flatMap((sample) => reports[sample.requestId] ?? []);
    console.log(
      `| ${id} | ${misses.length} | ${median(misses.map((sample) => sample.ttlbMs)).toFixed(0)} | ${percentile90(misses.map((sample) => sample.ttlbMs)).toFixed(0)} | ${hits.length === 0 ? "-" : median(hits.map((sample) => sample.ttlbMs)).toFixed(0)} | ${hits.length === 0 ? "-" : percentile90(hits.map((sample) => sample.ttlbMs)).toFixed(0)} | ${misses[0]?.bytes ?? 0} | ${own.length === 0 ? "-" : median(own.map((report) => report.durationMs)).toFixed(0)} | ${own.length === 0 ? "-" : median(own.map((report) => report.billedMs)).toFixed(0)} |`,
    );
  }

  console.log(
    "\n| first-ever case | n | ttlb median ms | ttlb p90 ms | lambda duration median ms | max memory MB |",
  );
  console.log("| --- | --- | --- | --- | --- | --- |");
  for (const id of caseIds(samples, "firstEver")) {
    const own = samples.filter((sample) => sample.caseId === id && sample.kind === "firstEver");
    const reported = own.flatMap((sample) => reports[sample.requestId] ?? []);
    console.log(
      `| ${id} | ${own.length} | ${median(own.map((sample) => sample.ttlbMs)).toFixed(0)} | ${percentile90(own.map((sample) => sample.ttlbMs)).toFixed(0)} | ${reported.length === 0 ? "-" : median(reported.map((report) => report.durationMs)).toFixed(0)} | ${reported.length === 0 ? "-" : Math.max(...reported.map((report) => report.maxMemoryMb))} |`,
    );
  }

  console.log(
    "\n| burst case (concurrent, fresh environment when init is set) | ttlb ms | init ms | duration ms | billed ms | max memory MB |",
  );
  console.log("| --- | --- | --- | --- | --- | --- |");
  for (const sample of samples.filter((entry) => entry.kind === "burst")) {
    const report = reports[sample.requestId];
    console.log(
      `| ${sample.caseId} | ${sample.ttlbMs.toFixed(0)} | ${report?.initMs?.toFixed(0) ?? "-"} | ${report?.durationMs.toFixed(0) ?? "-"} | ${report?.billedMs ?? "-"} | ${report?.maxMemoryMb ?? "-"} |`,
    );
  }

  console.log(`\nintermediates created: ${props.created.length}`);
  for (const object of props.created) console.log(`${object.key} ${object.size}`);
  console.log(`\nanomalies: ${props.anomalies.length}`);
  for (const anomaly of props.anomalies) console.log(anomaly);
}

function caseIds(samples: Array<Sample>, kind: Sample["kind"]): Array<string> {
  return [
    ...new Set(samples.filter((sample) => sample.kind === kind).map((sample) => sample.caseId)),
  ];
}

function summarize(samples: Array<Sample>): string {
  const first = samples[0];
  if (first == null) return "no samples";
  const timings = samples.filter((sample) => sample.kind !== "hit").map((sample) => sample.ttlbMs);
  return `${first.status} ${first.outcome} ${first.bytes} bytes, median ${median(timings).toFixed(0)} ms`;
}

function median(values: Array<number>): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? Number.NaN;
  const lower = sorted[middle - 1] ?? upper;
  return sorted.length % 2 === 0 ? (lower + upper) / 2 : upper;
}

function percentile90(values: Array<number>): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(sorted.length * 0.9) - 1] ?? Number.NaN;
}

interface ObjectInfo {
  key: string;
  size: number;
}

async function listObjects(bucket: string): Promise<Array<ObjectInfo>> {
  const output = await aws([
    "s3api",
    "list-objects-v2",
    "--bucket",
    bucket,
    "--query",
    "Contents[].{key:Key,size:Size}",
    "--output",
    "json",
  ]);
  const parsed: Array<ObjectInfo> | null = JSON.parse(output);
  return parsed ?? [];
}

async function cleanup(props: {
  stack: StackOutputs;
  prefix: string;
  created: Array<ObjectInfo>;
}): Promise<void> {
  await aws([
    "s3",
    "rm",
    `s3://${props.stack.sourceBucket}/${props.prefix}/`,
    "--recursive",
    "--only-show-errors",
  ]);
  await runLimited(props.created, 8, async (object) => {
    await aws([
      "s3api",
      "delete-object",
      "--bucket",
      props.stack.intermediateBucket,
      "--key",
      object.key,
    ]);
  });
  console.log(`cleaned up ${props.prefix} and ${props.created.length} intermediates`);
}

async function resolveStack(): Promise<StackOutputs> {
  const output = await aws([
    "cloudformation",
    "describe-stacks",
    "--stack-name",
    options.stack ?? "SamplesImageOptimizer",
    "--query",
    "Stacks[0].Outputs",
    "--output",
    "json",
  ]);
  const outputs: Array<{ OutputKey: string; OutputValue: string }> = JSON.parse(output);
  const pick = (key: string): string => {
    const found = outputs.find((entry) => entry.OutputKey === key);
    if (found == null) throw new Error(`Stack output ${key} not found`);
    return found.OutputValue;
  };
  return {
    url: (options.url ?? pick("ImageOptimizerUrl")).replace(/\/+$/, ""),
    sourceBucket: pick("SourceBucketName"),
    intermediateBucket: pick("IntermediateBucketName"),
    functionName: pick("FunctionName"),
  };
}

async function aws(args: Array<string>): Promise<string> {
  const subprocess = Bun.spawn(
    [
      "aws",
      ...args,
      "--profile",
      options.profile ?? "shared-dev",
      "--region",
      options.region ?? "eu-central-1",
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(subprocess.stdout).text(),
    new Response(subprocess.stderr).text(),
    subprocess.exited,
  ]);
  if (exitCode !== 0) throw new Error(`aws ${args.slice(0, 2).join(" ")} failed: ${stderr}`);
  return stdout;
}

async function runLimited<T>(
  items: Array<T>,
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: limit }, async () => {
    for (let item = queue.shift(); item != null; item = queue.shift()) {
      await work(item);
    }
  });
  await Promise.all(workers);
}

function randomBytes(megabytes: number): Uint8Array {
  const bytes = new Uint8Array(megabytes * 1024 * 1024);
  const chunk = 65536;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    crypto.getRandomValues(bytes.subarray(offset, offset + chunk));
  }
  return bytes;
}

async function read(path: string): Promise<Uint8Array> {
  return Bun.file(path).bytes();
}

async function hugeJpeg(): Promise<Uint8Array> {
  const photo = await read(join(photosDirectory, "01.jpeg"));
  return new Bun.Image(photo).resize(8000, 6000).jpeg({ quality: 85 }).bytes();
}

async function largeAlphaPng(): Promise<Uint8Array> {
  const size = { width: 4000, height: 3000 };
  return rgbaPng({ ...size, rgba: frame({ ...size, index: 5, count: 12 }) });
}
