import { createHash } from "node:crypto";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

import {
  chainCases,
  chainUrl,
  entropyPhotos,
  focalQueryCases,
  queryUrl,
  rectQueryCases,
} from "./featurePages.ts";
import type { ChainCase, QueryCase } from "./featurePages.ts";
import { fixturesDirectory } from "./fixtures.ts";
import { runLargeSourceChecks } from "./verifyLargeSources.ts";

const outputsFile = join(import.meta.dir, "..", "image-optimizer-outputs.json");
const baseUrl = (
  process.argv[2] ??
  process.env.IMAGE_OPTIMIZER_URL ??
  (await deployedUrl()) ??
  ""
).replace(/\/+$/, "");
if (baseUrl === "") {
  console.error(
    "Usage: bun imageOptimizer/verify.ts [https://<distribution>.cloudfront.net]\nWithout an argument the URL is read from image-optimizer-outputs.json (written by deploy:imageOptimizer).",
  );
  process.exit(1);
}

interface DeployedOutputs {
  ImageOptimizerUrl?: string;
  SourceBucketName?: string;
  IntermediateBucketName?: string;
}

async function deployedOutputs(): Promise<DeployedOutputs | undefined> {
  const file = Bun.file(outputsFile);
  if (!(await file.exists())) return undefined;
  const outputs: Record<string, DeployedOutputs> = await file.json();
  const stackName = process.env.IMAGE_OPTIMIZER_STACK_NAME ?? "SamplesImageOptimizer";
  return outputs[stackName];
}

async function deployedUrl(): Promise<string | undefined> {
  return (await deployedOutputs())?.ImageOptimizerUrl;
}

const focalBase = "crop=focalpoint&fit=crop&fm=png&h=300&w=300";
const imageAccept = "image/webp,image/avif,image/*,*/*;q=0.8";
const documentAccept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

interface Expectation {
  name: string;
  path: string;
  accept?: string;
  status: number;
  contentType?: string;
  outcome?: string | null;
  width?: number;
  height?: number;
  frames?: number;
  alpha?: boolean;
  bodyStartsWith?: string;
  edgeGenerated?: boolean;
}

const baseExpectations: Array<Expectation> = [
  {
    name: "WebP for images",
    path: "/assets/photos/01.jpeg?w=300",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    outcome: "optimized",
    width: 300,
    height: 225,
  },
  {
    name: "JPEG for documents",
    path: "/assets/photos/01.jpeg?w=300",
    accept: documentAccept,
    status: 200,
    contentType: "image/jpeg",
    width: 300,
    height: 225,
  },
  {
    name: "never enlarges",
    path: "/assets/photos/01.jpeg?fit=max&h=8000&w=8000",
    status: 200,
    width: 4032,
    height: 3024,
  },
  {
    name: "EXIF orientation",
    path: "/assets/photos/04.jpeg?w=300",
    accept: imageAccept,
    status: 200,
    width: 300,
    height: 400,
  },
  {
    name: "stretch",
    path: "/assets/photos/01.jpeg?fit=scale&h=200&w=800",
    accept: imageAccept,
    status: 200,
    width: 800,
    height: 200,
  },
  {
    name: "pixel ratio",
    path: "/assets/photos/01.jpeg?dpr=2&fit=max&w=300",
    accept: imageAccept,
    status: 200,
    width: 600,
    height: 450,
  },
  {
    name: "rotation",
    path: "/assets/photos/01.jpeg?fit=max&rot=90&w=400",
    accept: imageAccept,
    status: 200,
    width: 400,
    height: 533,
  },
  {
    name: "forced PNG",
    path: "/assets/photos/01.jpeg?fit=max&fm=png&w=200",
    accept: imageAccept,
    status: 200,
    contentType: "image/png",
    width: 200,
    height: 150,
  },
  {
    name: "placeholder",
    path: "/assets/photos/01.jpeg?fit=max&placeholder=1&w=400",
    status: 200,
    contentType: "text/plain; charset=utf-8",
    outcome: "placeholder",
    bodyStartsWith: "data:image/",
  },
  {
    name: "unsupported parameter",
    path: "/assets/photos/01.jpeg?blur=20",
    status: 400,
    edgeGenerated: true,
  },
  { name: "invalid value", path: "/assets/photos/01.jpeg?w=abc", status: 400, edgeGenerated: true },
  { name: "value above limit", path: "/assets/photos/01.jpeg?w=9000", status: 400, outcome: null },
  {
    name: "output above maxOutputPixels (w=7000 of a 4:3 photo) answers 400 naming the limit",
    path: "/assets/photos/01.jpeg?w=7000",
    status: 400,
    outcome: null,
    bodyStartsWith:
      "Output would have 36750000 pixels, more than the limit of 25000000 set by maxOutputPixels",
  },
  {
    name: "the same output through dpr is counted (w=4000&dpr=2)",
    path: "/assets/photos/01.jpeg?dpr=2&w=4000",
    status: 400,
    outcome: null,
    bodyStartsWith: "Output would have 48000000 pixels, more than the limit of 25000000",
  },
  {
    name: "animation above maxOutputPixels answers 400",
    path: "/assets/fixtures/animated-large.gif?w=8000",
    status: 400,
    outcome: null,
    bodyStartsWith: "Output would have 36000000 pixels, more than the limit of 25000000",
  },
  {
    name: "output exactly at maxOutputPixels (5000x5000) is served",
    path: "/assets/photos/01.jpeg?fit=scale&h=5000&q=60&w=5000",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    outcome: "optimized",
    width: 5000,
    height: 5000,
  },
  {
    name: "placeholder with a huge width is not limited",
    path: "/assets/photos/01.jpeg?placeholder=1&w=8000",
    status: 200,
    contentType: "text/plain; charset=utf-8",
    outcome: "placeholder",
    bodyStartsWith: "data:image/",
  },
  {
    name: "original=1 is not limited",
    path: "/assets/photos/01.jpeg?original=1",
    status: 200,
    contentType: "image/jpeg",
    outcome: "original",
  },
  { name: "traversal", path: "/assets/photos%2F..%2F01.jpeg", status: 400, edgeGenerated: true },
  { name: "missing image", path: "/assets/photos/missing.jpeg?w=100", status: 404, outcome: null },
  { name: "outside the prefix", path: "/secret.jpg", status: 404, edgeGenerated: true },
  {
    name: "mislabelled GIF is processed as a GIF",
    path: "/assets/files/mislabelled.jpg?w=10",
    status: 200,
    contentType: "image/gif",
    outcome: "optimized",
    width: 10,
    height: 10,
  },
  {
    name: "SVG passthrough",
    path: "/assets/files/logo.svg",
    status: 200,
    contentType: "image/svg+xml",
    outcome: null,
  },
  {
    name: "PDF from the bucket",
    path: "/assets/files/document.pdf",
    status: 200,
    contentType: "application/pdf",
    outcome: null,
  },
  {
    name: "animated WebP stays animated and is resized",
    path: "/assets/fixtures/animated-large.webp?fit=max&w=200",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    outcome: "optimized",
    width: 200,
    height: 113,
    frames: 24,
  },
  {
    name: "animated WebP, first frame as JPEG",
    path: "/assets/fixtures/animated-large.webp?fit=max&fm=jpg&w=200",
    accept: imageAccept,
    status: 200,
    contentType: "image/jpeg",
    outcome: "optimized",
    width: 200,
    height: 113,
  },
  {
    name: "animated GIF becomes an animated WebP",
    path: "/assets/fixtures/animated-large.gif?w=200",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    outcome: "optimized",
    width: 200,
    height: 113,
    frames: 24,
  },
  {
    name: "animated GIF stays a GIF without WebP support",
    path: "/assets/fixtures/animated-large.gif?w=200",
    accept: documentAccept,
    status: 200,
    contentType: "image/gif",
    outcome: "optimized",
    width: 200,
    height: 113,
    frames: 24,
  },
  {
    name: "animated GIF covers a box",
    path: "/assets/fixtures/animated-large.gif?crop=left&fit=crop&h=100&w=100",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    width: 100,
    height: 100,
  },
  {
    name: "animated GIF padded onto a canvas",
    path: "/assets/fixtures/animated-large.gif?bg=ff0000&fit=fill&h=300&w=300",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    width: 300,
    height: 300,
    frames: 24,
  },
  {
    name: "animated GIF placeholder",
    path: "/assets/fixtures/animated-large.gif?placeholder=1&w=200",
    status: 200,
    contentType: "text/plain",
    outcome: "placeholder",
    bodyStartsWith: "data:image/",
  },
  {
    name: "still GIF becomes a still WebP",
    path: "/assets/fixtures/still.gif?w=80",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    width: 80,
    height: 60,
    frames: 1,
  },
  {
    name: "cover a box",
    path: "/assets/photos/01.jpeg?fit=crop&h=300&w=300",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    outcome: "optimized",
    width: 300,
    height: 300,
  },
  {
    name: "cover a wide box at the top",
    path: "/assets/photos/01.jpeg?crop=top&fit=crop&h=100&w=400",
    status: 200,
    contentType: "image/jpeg",
    width: 400,
    height: 100,
  },
  {
    name: "pad a box with a colour",
    path: "/assets/photos/01.jpeg?bg=ff0000&fit=fill&fm=png&h=300&w=300",
    status: 200,
    contentType: "image/png",
    width: 300,
    height: 300,
  },
  {
    name: "pad to a box without enlarging",
    path: "/assets/fixtures/alpha.png?fit=fillmax&fm=png&h=500&w=800",
    status: 200,
    contentType: "image/png",
    width: 800,
    height: 500,
    alpha: true,
  },
  {
    name: "crop needs both dimensions",
    path: "/assets/photos/01.jpeg?fit=crop&w=100",
    status: 400,
    edgeGenerated: true,
  },
  {
    name: "unsupported crop mode",
    path: "/assets/photos/01.jpeg?crop=faces&fit=crop&h=100&w=100",
    status: 400,
    edgeGenerated: true,
  },
  {
    name: "JPEG from a transparent PNG is white",
    path: "/assets/fixtures/alpha.png?fit=max&fm=jpg&w=300",
    status: 200,
    contentType: "image/jpeg",
    width: 300,
    height: 169,
    alpha: false,
  },
  {
    name: "background replaces transparency",
    path: "/assets/fixtures/alpha.png?bg=ff0000&fit=max&fm=png&w=300",
    status: 200,
    contentType: "image/png",
    width: 300,
    height: 169,
  },
  {
    name: "PNG alpha kept as WebP",
    path: "/assets/fixtures/alpha.png?fit=max&w=300",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    width: 300,
    height: 169,
    alpha: true,
  },
  {
    name: "PNG alpha kept as PNG",
    path: "/assets/fixtures/alpha.png?fit=max&fm=png&w=300",
    accept: imageAccept,
    status: 200,
    contentType: "image/png",
    alpha: true,
  },
  {
    name: "WebP alpha kept",
    path: "/assets/fixtures/alpha.webp?fit=max&w=300",
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    alpha: true,
  },
  { name: "test page", path: "/assets/test/index.html", status: 200, contentType: "text/html" },
];

const expectations: Array<Expectation> = [...baseExpectations, ...featureExpectations()];
const failures: Array<string> = [];
for (const expectation of expectations) {
  const problems = await check(expectation);
  const label = `${expectation.name} (${expectation.path})`;
  if (problems.length === 0) {
    console.log(`ok   ${label}`);
  } else {
    console.log(`FAIL ${label}: ${problems.join("; ")}`);
    failures.push(label);
  }
}

const cacheKey = "/assets/photos/02.jpeg?h=200&w=100";
await fetch(`${baseUrl}${cacheKey}`, { headers: { accept: imageAccept } });
const reordered = await fetch(
  `${baseUrl}/assets/photos/02.jpeg?W=0100&H=200&utm_source=x&fit=clip`,
  {
    headers: { accept: imageAccept },
  },
);
const hit = reordered.headers.get("x-cache")?.startsWith("Hit") === true;
console.log(`${hit ? "ok  " : "FAIL"} canonical cache key (${reordered.headers.get("x-cache")})`);
if (!hit) failures.push("canonical cache key");

const customChecks: Array<CustomCheck> = [
  { name: "original=1 returns the stored JPEG byte for byte", run: checkOriginalPhoto },
  { name: "original=1 returns the stored PNG byte for byte", run: checkOriginalPng },
  { name: "original=1 returns an animated GIF byte for byte", run: checkOriginalGif },
  { name: "focal point at fp-x=0 and fp-x=1 differ", run: checkFocalPointMoves },
  { name: "fp-z=3 differs from fp-z=1", run: checkFocalZoom },
  { name: "focal point at the centre equals the centre crop", run: checkFocalCentre },
  { name: "entropy differs from the centre on at least one photo", run: checkEntropyMoves },
  { name: "rect region equals the same pixels cut from the full image", run: checkRectContent },
  { name: "rect keywords equal the same region in pixels", run: checkRectKeywordContent },
];
for (const customCheck of customChecks) {
  const problems = await customCheck.run().catch((error: unknown) => [String(error)]);
  if (problems.length === 0) {
    console.log(`ok   ${customCheck.name}`);
  } else {
    console.log(`FAIL ${customCheck.name}: ${problems.join("; ")}`);
    failures.push(customCheck.name);
  }
}

const largeSourceChecks = await largeSources();
for (const largeCheck of largeSourceChecks) {
  if (largeCheck.problems.length === 0) {
    console.log(`ok   ${largeCheck.name}`);
  } else {
    console.log(`FAIL ${largeCheck.name}: ${largeCheck.problems.join("; ")}`);
    failures.push(largeCheck.name);
  }
}

const total = expectations.length + 1 + customChecks.length + largeSourceChecks.length;
console.log(`\n${total - failures.length} passed, ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);

interface CustomCheck {
  name: string;
  run: () => Promise<Array<string>>;
}

/**
 * The large source checks upload their own originals, so they need the buckets from
 * image-optimizer-outputs.json and AWS credentials. `IMAGE_OPTIMIZER_SKIP_UPLOADS=1` skips them.
 */
async function largeSources(): ReturnType<typeof runLargeSourceChecks> {
  if (process.env.IMAGE_OPTIMIZER_SKIP_UPLOADS === "1") return [];
  const outputs = await deployedOutputs();
  if (outputs?.SourceBucketName == null || outputs.IntermediateBucketName == null) {
    console.log("skip large source checks: no bucket names in image-optimizer-outputs.json");
    return [];
  }
  return runLargeSourceChecks({
    baseUrl,
    sourceBucket: outputs.SourceBucketName,
    intermediateBucket: outputs.IntermediateBucketName,
  }).catch((error: unknown) => [{ name: "large source checks", problems: [String(error)] }]);
}

function featureExpectations(): Array<Expectation> {
  const fromQuery = (queryCase: QueryCase): Expectation => ({
    name: queryCase.name,
    path: queryUrl(queryCase),
    accept: imageAccept,
    status: 200,
    width: queryCase.size?.width,
    height: queryCase.size?.height,
  });
  const fromChain = (chainCase: ChainCase): Expectation => ({
    name: `chain: ${chainCase.name}`,
    path: chainUrl(chainCase),
    accept: imageAccept,
    status: 200,
    width: chainCase.size.width,
    height: chainCase.size.height,
  });
  const entropy = entropyPhotos.map((photo): Expectation => ({
    name: `entropy on ${photo}`,
    path: queryUrl({ photo, query: "crop=entropy&fit=crop&h=400&w=400" }),
    accept: imageAccept,
    status: 200,
    contentType: "image/webp",
    outcome: "optimized",
    width: 400,
    height: 400,
  }));
  const edgeRejected = (name: string, query: string): Expectation => ({
    name,
    path: queryUrl({ photo: "01.jpeg", query }),
    status: 400,
    edgeGenerated: true,
  });
  return [
    ...rectQueryCases.map(fromQuery),
    ...chainCases.map(fromChain),
    ...focalQueryCases.map(fromQuery),
    ...entropy,
    {
      name: "rect past the image is empty",
      path: queryUrl({ photo: "01.jpeg", query: "rect=4032,0,100,100" }),
      status: 400,
    },
    {
      name: "rect below the image is empty",
      path: queryUrl({ photo: "01.jpeg", query: "rect=0,3024,100,100" }),
      status: 400,
    },
    {
      name: "fraction rect past the image is empty",
      path: queryUrl({ photo: "01.jpeg", query: "rect=1.0,0,0.5,0.5" }),
      status: 400,
    },
    edgeRejected("rect with zero width", "rect=0,0,0,100"),
    edgeRejected("rect with zero fraction height", "rect=0,0,0.5,0.0"),
    edgeRejected("rect with three values", "rect=0,0,100"),
    edgeRejected("rect with a keyword on the wrong axis", "rect=top,0,100,100"),
    edgeRejected("rect with a keyword as size", "rect=0,0,center,100"),
    edgeRejected("rect with a slash fraction", "rect=0,0,1/2,1/2"),
    edgeRejected("rect with a negative value", "rect=-1,0,100,100"),
    {
      name: "rect on an animated GIF",
      path: "/assets/fixtures/animated-large.gif?rect=0,0,100,100",
      status: 400,
    },
    {
      name: "original=1 serves the stored bytes",
      path: queryUrl({ photo: "01.jpeg", query: "original=1" }),
      status: 200,
      contentType: "image/jpeg",
      outcome: "original",
    },
    edgeRejected("original=1 with w", "original=1&w=100"),
    edgeRejected("original=1 with fm", "fm=png&original=1"),
    edgeRejected("original=1 with rect", "original=1&rect=0,0,10,10"),
    {
      name: "original=0 is the plain URL",
      path: queryUrl({ photo: "01.jpeg", query: "original=0&w=300" }),
      accept: imageAccept,
      status: 200,
      outcome: "optimized",
      width: 300,
      height: 225,
    },
    edgeRejected("fp-x without crop=focalpoint", "fit=crop&fp-x=0.2&h=100&w=100"),
    edgeRejected("fp-z without crop=focalpoint", "fit=crop&fp-z=2&h=100&w=100"),
    edgeRejected("fp-x without any crop", "fp-x=0.2&h=100&w=100"),
    edgeRejected("crop=focalpoint without fit=crop", "crop=focalpoint&fp-x=0.2&w=100"),
    edgeRejected("fp-x out of range", "crop=focalpoint&fit=crop&fp-x=1.5&h=100&w=100"),
    edgeRejected("fp-z below 1", "crop=focalpoint&fit=crop&fp-z=0.5&h=100&w=100"),
    edgeRejected("crop=entropy with fp-x", "crop=entropy&fit=crop&fp-x=0.2&h=100&w=100"),
    edgeRejected("crop=entropy without fit=crop", "crop=entropy&w=100"),
    {
      name: "crop=entropy on an animated GIF",
      path: "/assets/fixtures/animated-large.gif?crop=entropy&fit=crop&h=100&w=100",
      status: 400,
    },
  ];
}

interface Pixels {
  width: number;
  height: number;
  data: Uint8Array;
}

async function fetchBytes(path: string): Promise<{ response: Response; bytes: Uint8Array }> {
  const response = await fetch(`${baseUrl}${path}`, { headers: { accept: imageAccept } });
  return { response, bytes: new Uint8Array(await response.arrayBuffer()) };
}

async function fetchPixels(path: string): Promise<Pixels> {
  const { response, bytes } = await fetchBytes(path);
  if (response.status !== 200) throw new Error(`${path} answered ${response.status}`);
  return decodePng(bytes);
}

function differingPixels(first: Pixels, second: Pixels): number {
  if (first.width !== second.width || first.height !== second.height) {
    throw new Error("images differ in size");
  }
  let count = 0;
  for (let offset = 0; offset < first.data.length; offset += 4) {
    if (
      first.data[offset] !== second.data[offset] ||
      first.data[offset + 1] !== second.data[offset + 1] ||
      first.data[offset + 2] !== second.data[offset + 2]
    ) {
      count++;
    }
  }
  return count;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function checkStoredBytes(props: {
  path: string;
  file: string;
  contentType: string;
}): Promise<Array<string>> {
  const stored = new Uint8Array(await Bun.file(props.file).arrayBuffer());
  const { response, bytes } = await fetchBytes(props.path);
  const problems: Array<string> = [];
  if (response.status !== 200) problems.push(`status ${response.status}`);
  if (response.headers.get("x-image-optimizer") !== "original") {
    problems.push(`x-image-optimizer ${response.headers.get("x-image-optimizer")}`);
  }
  if (response.headers.get("content-type") !== props.contentType) {
    problems.push(`content-type ${response.headers.get("content-type")}`);
  }
  if (bytes.length !== stored.length)
    problems.push(`${bytes.length} bytes, stored ${stored.length}`);
  if (sha256(bytes) !== sha256(stored)) problems.push("sha256 differs from the stored object");
  return problems;
}

function checkOriginalPhoto(): Promise<Array<string>> {
  return checkStoredBytes({
    path: queryUrl({ photo: "01.jpeg", query: "original=1" }),
    file: join(import.meta.dirname, "photos", "01.jpeg"),
    contentType: "image/jpeg",
  });
}

function checkOriginalPng(): Promise<Array<string>> {
  return checkStoredBytes({
    path: "/assets/fixtures/alpha.png?original=1",
    file: join(fixturesDirectory, "alpha.png"),
    contentType: "image/png",
  });
}

function checkOriginalGif(): Promise<Array<string>> {
  return checkStoredBytes({
    path: "/assets/fixtures/animated-large.gif?original=1",
    file: join(fixturesDirectory, "animated-large.gif"),
    contentType: "image/gif",
  });
}

async function checkFocalPointMoves(): Promise<Array<string>> {
  const left = await fetchPixels(
    queryUrl({ photo: "01.jpeg", query: `${focalBase}&fp-x=0&fp-y=0.5` }),
  );
  const right = await fetchPixels(
    queryUrl({ photo: "01.jpeg", query: `${focalBase}&fp-x=1&fp-y=0.5` }),
  );
  const different = differingPixels(left, right);
  const problems: Array<string> = [];
  if (left.width !== 300 || left.height !== 300) problems.push(`left ${left.width}x${left.height}`);
  if (right.width !== 300 || right.height !== 300)
    problems.push(`right ${right.width}x${right.height}`);
  if (sha256(left.data) === sha256(right.data)) problems.push("identical bytes");
  if (different < left.width * left.height * 0.5) problems.push(`only ${different} pixels differ`);
  console.log(`     fp-x=0 vs fp-x=1: ${different} of ${left.width * left.height} pixels differ`);
  return problems;
}

async function checkFocalZoom(): Promise<Array<string>> {
  const flat = await fetchPixels(
    queryUrl({ photo: "01.jpeg", query: `${focalBase}&fp-x=0.3&fp-y=0.4` }),
  );
  const zoomed = await fetchPixels(
    queryUrl({ photo: "01.jpeg", query: `${focalBase}&fp-x=0.3&fp-y=0.4&fp-z=3` }),
  );
  const different = differingPixels(flat, zoomed);
  console.log(`     fp-z=3 vs fp-z=1: ${different} of ${flat.width * flat.height} pixels differ`);
  return different > flat.width * flat.height * 0.5 ? [] : [`only ${different} pixels differ`];
}

async function checkFocalCentre(): Promise<Array<string>> {
  const centred = await fetchPixels(
    queryUrl({ photo: "01.jpeg", query: `${focalBase}&fp-x=0.5&fp-y=0.5` }),
  );
  const plain = await fetchPixels(
    queryUrl({ photo: "01.jpeg", query: "fit=crop&fm=png&h=300&w=300" }),
  );
  const different = differingPixels(centred, plain);
  return different === 0 ? [] : [`${different} pixels differ`];
}

async function checkEntropyMoves(): Promise<Array<string>> {
  const moved: Array<string> = [];
  for (const photo of entropyPhotos) {
    const entropy = await fetchPixels(
      queryUrl({ photo, query: "crop=entropy&fit=crop&fm=png&h=400&w=400" }),
    );
    const centre = await fetchPixels(queryUrl({ photo, query: "fit=crop&fm=png&h=400&w=400" }));
    const different = differingPixels(entropy, centre);
    console.log(
      `     ${photo}: ${different} of ${entropy.width * entropy.height} pixels differ from the centre crop`,
    );
    if (different > 0) moved.push(photo);
  }
  return moved.length > 0 ? [] : ["entropy equals the centre crop on every photo"];
}

async function checkRectContent(): Promise<Array<string>> {
  const region = await fetchPixels(
    queryUrl({ photo: "01.jpeg", query: "fm=png&rect=1000,500,400,300" }),
  );
  const whole = await fetchPixels(
    queryUrl({ photo: "01.jpeg", query: "fm=png&rect=0,0,2000,1500" }),
  );
  if (region.width !== 400 || region.height !== 300) return [`${region.width}x${region.height}`];
  let different = 0;
  for (let row = 0; row < region.height; row++) {
    for (let column = 0; column < region.width; column++) {
      const regionOffset = (row * region.width + column) * 4;
      const wholeOffset = ((row + 500) * whole.width + column + 1000) * 4;
      if (
        region.data[regionOffset] !== whole.data[wholeOffset] ||
        region.data[regionOffset + 1] !== whole.data[wholeOffset + 1] ||
        region.data[regionOffset + 2] !== whole.data[wholeOffset + 2]
      ) {
        different++;
      }
    }
  }
  return different === 0 ? [] : [`${different} pixels differ from the same area of a larger rect`];
}

async function checkRectKeywordContent(): Promise<Array<string>> {
  const pairs = [
    ["center,middle,400,300", "1816,1362,400,300"],
    ["right,bottom,400,300", "3632,2724,400,300"],
    ["left,top,0.5,0.25", "0,0,0.5,0.25"],
  ];
  const problems: Array<string> = [];
  for (const [keywords, pixels] of pairs) {
    const left = await fetchPixels(
      queryUrl({ photo: "01.jpeg", query: `fm=png&rect=${keywords}` }),
    );
    const right = await fetchPixels(queryUrl({ photo: "01.jpeg", query: `fm=png&rect=${pixels}` }));
    const same =
      left.width === right.width &&
      left.height === right.height &&
      left.data.every((value, index) => value === right.data[index]);
    if (!same) problems.push(`rect=${keywords} differs from rect=${pixels}`);
  }
  return problems;
}

function decodePng(bytes: Uint8Array): Pixels {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const bitDepth = bytes[24] ?? 0;
  const colorType = bytes[25] ?? 0;
  const interlace = bytes[28] ?? 0;
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (bitDepth !== 8 || channels === 0 || interlace !== 0) {
    throw new Error(`unsupported PNG (depth ${bitDepth}, colour type ${colorType})`);
  }
  const chunks: Array<Uint8Array> = [];
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (type === "IDAT") chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const rows = new Uint8Array(height * stride);
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)] ?? 0;
    for (let index = 0; index < stride; index++) {
      const value = raw[row * (stride + 1) + 1 + index] ?? 0;
      const left = index >= channels ? (rows[row * stride + index - channels] ?? 0) : 0;
      const up = row > 0 ? (rows[(row - 1) * stride + index] ?? 0) : 0;
      const upLeft =
        row > 0 && index >= channels ? (rows[(row - 1) * stride + index - channels] ?? 0) : 0;
      rows[row * stride + index] = (value + predictor({ filter, left, up, upLeft })) & 0xff;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    data[pixel * 4] = rows[pixel * channels] ?? 0;
    data[pixel * 4 + 1] = rows[pixel * channels + 1] ?? 0;
    data[pixel * 4 + 2] = rows[pixel * channels + 2] ?? 0;
    data[pixel * 4 + 3] = channels === 4 ? (rows[pixel * channels + 3] ?? 255) : 255;
  }
  return { width, height, data };
}

function predictor(props: { filter: number; left: number; up: number; upLeft: number }): number {
  if (props.filter === 0) return 0;
  if (props.filter === 1) return props.left;
  if (props.filter === 2) return props.up;
  if (props.filter === 3) return (props.left + props.up) >> 1;
  if (props.filter === 4) {
    const estimate = props.left + props.up - props.upLeft;
    const distanceLeft = Math.abs(estimate - props.left);
    const distanceUp = Math.abs(estimate - props.up);
    const distanceUpLeft = Math.abs(estimate - props.upLeft);
    if (distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft) return props.left;
    return distanceUp <= distanceUpLeft ? props.up : props.upLeft;
  }
  throw new Error(`unknown PNG filter ${props.filter}`);
}

async function check(expectation: Expectation): Promise<Array<string>> {
  const response = await fetch(`${baseUrl}${expectation.path}`, {
    headers: expectation.accept == null ? {} : { accept: expectation.accept },
  });
  const body = new Uint8Array(await response.arrayBuffer());
  const problems: Array<string> = [];
  if (response.status !== expectation.status) problems.push(`status ${response.status}`);
  const contentType = response.headers.get("content-type") ?? "";
  if (expectation.contentType != null && !contentType.startsWith(expectation.contentType)) {
    problems.push(`content-type ${contentType}`);
  }
  const outcome = response.headers.get("x-image-optimizer");
  if (expectation.outcome !== undefined && outcome !== expectation.outcome) {
    problems.push(`x-image-optimizer ${outcome}`);
  }
  if (
    expectation.edgeGenerated === true &&
    response.headers.get("x-cache") !== "FunctionGeneratedResponse from cloudfront"
  ) {
    problems.push(`not answered at the edge (${response.headers.get("x-cache")})`);
  }
  if (
    expectation.bodyStartsWith != null &&
    !new TextDecoder()
      .decode(body.subarray(0, Math.max(32, expectation.bodyStartsWith.length)))
      .startsWith(expectation.bodyStartsWith)
  ) {
    problems.push("unexpected body");
  }
  const info = describe(body);
  if (expectation.width != null && info.width !== expectation.width)
    problems.push(`width ${info.width}`);
  if (expectation.height != null && info.height !== expectation.height)
    problems.push(`height ${info.height}`);
  if (expectation.frames != null && info.frames !== expectation.frames)
    problems.push(`frames ${info.frames}`);
  if (expectation.alpha != null && info.alpha !== expectation.alpha)
    problems.push(`alpha ${info.alpha}`);
  return problems;
}

interface ImageInfo {
  width?: number;
  height?: number;
  frames?: number;
  alpha?: boolean;
}

function describe(bytes: Uint8Array): ImageInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (bytes.length > 30 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP")
    return describeWebp(bytes);
  if (bytes.length > 10 && ascii(0, 3) === "GIF") {
    let frames = 0;
    for (let index = 0; index < bytes.length - 2; index++) {
      if (bytes[index] === 0x21 && bytes[index + 1] === 0xf9 && bytes[index + 2] === 0x04) frames++;
    }
    return { width: view.getUint16(6, true), height: view.getUint16(8, true), frames };
  }
  if (bytes.length > 26 && bytes[0] === 0x89 && ascii(1, 4) === "PNG") {
    const colorType = bytes[25] ?? 0;
    return {
      width: view.getUint32(16),
      height: view.getUint32(20),
      frames: 1,
      alpha: colorType === 4 || colorType === 6,
    };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset < bytes.length - 9) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = bytes[offset + 1] ?? 0;
      if (marker >= 0xc0 && marker <= 0xc2) {
        return {
          height: view.getUint16(offset + 5),
          width: view.getUint16(offset + 7),
          frames: 1,
          alpha: false,
        };
      }
      offset += 2 + view.getUint16(offset + 2);
    }
  }
  return {};
}

function describeWebp(bytes: Uint8Array): ImageInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  const uint24 = (offset: number) =>
    (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
  const chunk = ascii(12, 16);
  if (chunk === "VP8X") {
    let frames = 0;
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      if (ascii(offset, offset + 4) === "ANMF") frames++;
      const size = view.getUint32(offset + 4, true);
      offset += 8 + size + (size % 2);
    }
    const flags = bytes[20] ?? 0;
    return {
      width: uint24(24) + 1,
      height: uint24(27) + 1,
      frames: Math.max(1, frames),
      alpha: (flags & 0x10) !== 0,
    };
  }
  if (chunk === "VP8L") {
    const bits = view.getUint32(21, true);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
      frames: 1,
      alpha: ((bits >> 28) & 1) === 1,
    };
  }
  return {
    width: view.getUint16(26, true) & 0x3fff,
    height: view.getUint16(28, true) & 0x3fff,
    frames: 1,
    alpha: false,
  };
}
