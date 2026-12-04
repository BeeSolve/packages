import { rm } from "node:fs/promises";
import { join } from "node:path";

const photosDirectory = join(import.meta.dirname, "photos");
const imageAccept = "image/webp,image/avif,image/*,*/*;q=0.8";
const timeoutBudgetMs = 25_000;

export interface LargeSourceStack {
  baseUrl: string;
  sourceBucket: string;
  intermediateBucket: string;
}

export interface LargeSourceCheck {
  name: string;
  problems: Array<string>;
}

/**
 * Uploads a synthetic 48 megapixel JPEG and a 51 megapixel JPEG under `assets/verify/<run>/`,
 * checks `rect` on them, and removes the sources and the intermediates they created. Needs the
 * AWS CLI with access to the stack (credentials in the environment, `AWS_PROFILE`, or the `shared-dev` profile).
 */
export async function runLargeSourceChecks(
  stack: LargeSourceStack,
): Promise<Array<LargeSourceCheck>> {
  const prefix = `assets/verify/${Date.now().toString(36)}`;
  const hugeKey = `${prefix}/huge.jpeg`;
  const overKey = `${prefix}/over-limit.jpeg`;
  const photo = await Bun.file(join(photosDirectory, "01.jpeg")).bytes();
  await upload({
    stack,
    key: hugeKey,
    bytes: await syntheticJpeg({ photo, width: 8000, height: 6000 }),
  });
  await upload({
    stack,
    key: overKey,
    bytes: await syntheticJpeg({ photo, width: 8250, height: 6200 }),
  });

  try {
    const results: Array<LargeSourceCheck> = [];
    const quality = 40 + Math.floor(Math.random() * 50);
    results.push({
      name: "rect over the whole 48 MP original with an output of 18.75 MP answers well inside the timeout",
      problems: await expectImage({
        stack,
        path: `/${hugeKey}?q=${quality}&rect=0,0,8000,6000&w=5000`,
        width: 5000,
        height: 3750,
        maxMs: timeoutBudgetMs,
      }),
    });
    results.push({
      name: "rect over the whole 48 MP original at full size answers 400 naming maxOutputPixels",
      problems: await expectRejected({
        stack,
        path: `/${hugeKey}?q=${quality}&rect=0,0,8000,6000`,
        status: 400,
        body: "Output would have 48000000 pixels, more than the limit of 25000000 set by maxOutputPixels",
      }),
    });
    results.push({
      name: "rect at original density on the 48 MP original",
      problems: await expectImage({
        stack,
        path: `/${hugeKey}?q=${quality}&rect=4000,3000,800,600`,
        width: 800,
        height: 600,
        maxMs: timeoutBudgetMs,
      }),
    });

    const smallOutput = await expectImage({
      stack,
      path: `/${hugeKey}?q=${quality}&rect=0,0,6000,5000&w=800`,
      width: 800,
      height: 667,
      maxMs: timeoutBudgetMs,
    });
    const afterFirst = await intermediatesOf({ stack, key: hugeKey });
    if (!afterFirst.some((key) => key.endsWith("/1500"))) {
      smallOutput.push(`no 1500 intermediate, found ${JSON.stringify(afterFirst)}`);
    }
    results.push({
      name: "rect with a small output of the 48 MP original creates the 1500 intermediate",
      problems: smallOutput,
    });

    const secondRegion = await expectImage({
      stack,
      path: `/${hugeKey}?q=${quality}&rect=2000,1000,6000,5000&w=800`,
      width: 800,
      height: 667,
      maxMs: timeoutBudgetMs,
    });
    const afterSecond = await intermediatesOf({ stack, key: hugeKey });
    if (afterSecond.length !== afterFirst.length) {
      secondRegion.push(`intermediates changed from ${afterFirst.length} to ${afterSecond.length}`);
    }
    results.push({
      name: "a second rect on the same bucket reuses the intermediate",
      problems: secondRegion,
    });

    results.push({
      name: "a 51 MP original answers 422 naming maxPixels",
      problems: await expectRejected({
        stack,
        path: `/${overKey}?rect=0,0,800,600`,
        status: 422,
        body: "Image has more than 50000000 pixels, the limit set by maxPixels",
      }),
    });
    return results;
  } finally {
    await cleanup({ stack, prefix });
  }
}

interface SyntheticJpegProps {
  photo: Uint8Array;
  width: number;
  height: number;
}

function syntheticJpeg(props: SyntheticJpegProps): Promise<Uint8Array> {
  return new Bun.Image(props.photo)
    .resize(props.width, props.height, { fit: "fill" })
    .jpeg({ quality: 85 })
    .bytes();
}

interface ExpectImageProps {
  stack: LargeSourceStack;
  path: string;
  width: number;
  height: number;
  maxMs: number;
}

async function expectImage(props: ExpectImageProps): Promise<Array<string>> {
  const start = performance.now();
  const response = await fetch(`${props.stack.baseUrl}${props.path}`, {
    headers: { accept: imageAccept },
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const elapsedMs = Math.round(performance.now() - start);
  const problems: Array<string> = [];
  if (response.status !== 200) problems.push(`status ${response.status}`);
  if (response.headers.get("x-image-optimizer") !== "optimized") {
    problems.push(`outcome ${response.headers.get("x-image-optimizer")}`);
  }
  if (elapsedMs > props.maxMs) problems.push(`took ${elapsedMs} ms`);
  if (problems.length > 0) return problems;
  const metadata = await new Bun.Image(bytes).metadata();
  if (metadata.width !== props.width || metadata.height !== props.height) {
    problems.push(`size ${metadata.width}x${metadata.height}`);
  }
  console.log(`     ${props.path} took ${elapsedMs} ms`);
  return problems;
}

interface ExpectRejectedProps {
  stack: LargeSourceStack;
  path: string;
  status: number;
  body: string;
}

async function expectRejected(props: ExpectRejectedProps): Promise<Array<string>> {
  const response = await fetch(`${props.stack.baseUrl}${props.path}`, {
    headers: { accept: imageAccept },
  });
  const body = await response.text();
  const problems: Array<string> = [];
  if (response.status !== props.status) problems.push(`status ${response.status}`);
  if (body !== props.body) problems.push(`body ${JSON.stringify(body)}`);
  return problems;
}

interface UploadProps {
  stack: LargeSourceStack;
  key: string;
  bytes: Uint8Array;
}

async function upload(props: UploadProps): Promise<void> {
  const file = join(process.env.TMPDIR ?? "/tmp", `verify-${props.key.replaceAll("/", "-")}`);
  await Bun.write(file, props.bytes);
  try {
    await aws([
      "s3",
      "cp",
      file,
      `s3://${props.stack.sourceBucket}/${props.key}`,
      "--only-show-errors",
    ]);
  } finally {
    await rm(file, { force: true });
  }
}

interface IntermediatesOfProps {
  stack: LargeSourceStack;
  key: string;
}

async function intermediatesOf(props: IntermediatesOfProps): Promise<Array<string>> {
  const output = await aws([
    "s3api",
    "list-objects-v2",
    "--bucket",
    props.stack.intermediateBucket,
    "--prefix",
    `v1/${props.key}/`,
    "--query",
    "Contents[].Key",
    "--output",
    "json",
  ]);
  const keys: Array<string> | null = JSON.parse(output);
  return keys ?? [];
}

interface CleanupProps {
  stack: LargeSourceStack;
  prefix: string;
}

async function cleanup(props: CleanupProps): Promise<void> {
  await aws([
    "s3",
    "rm",
    `s3://${props.stack.sourceBucket}/${props.prefix}/`,
    "--recursive",
    "--only-show-errors",
  ]);
  await aws([
    "s3",
    "rm",
    `s3://${props.stack.intermediateBucket}/v1/${props.prefix}/`,
    "--recursive",
    "--only-show-errors",
  ]);
}

async function aws(args: Array<string>): Promise<string> {
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "eu-central-1";
  const subprocess = Bun.spawn(["aws", ...args, ...profileArguments(), "--region", region], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(subprocess.stdout).text(),
    new Response(subprocess.stderr).text(),
    subprocess.exited,
  ]);
  if (exitCode !== 0) throw new Error(`aws ${args.slice(0, 2).join(" ")} failed: ${stderr}`);
  return stdout;
}

/** CI passes credentials in the environment, a workstation uses the `shared-dev` profile. */
function profileArguments(): Array<string> {
  if (process.env.AWS_PROFILE != null) return ["--profile", process.env.AWS_PROFILE];
  if (process.env.AWS_ACCESS_KEY_ID != null) return [];
  return ["--profile", "shared-dev"];
}
