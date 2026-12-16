import { randomBytes } from "node:crypto";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

import { CloudFormationClient, DescribeStacksCommand } from "@aws-sdk/client-cloudformation";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { scopePattern, sessionPattern } from "@beesolve/image-optimizer/local";
import * as v from "valibot";

import { serve } from "./serve.ts";

const usage = `Serve images from a local folder through a deployed @beesolve/image-optimizer dev stack.

Usage:
  image-optimizer-local serve --stack <name> --folder <dir> [options]

Options:
  --stack <name>        CloudFormation stack with the ImageOptimizer "localImages" prop (required)
  --folder <dir>        Folder that plays the role of the bucket root (required)
  --profile <name>      AWS profile
  --region <name>       AWS region of the stack
  --concurrency <n>     Files staged at the same time (default 4)
  --rotate              Create a new session id, the old URLs stop working
  --force               Start although another client seems to serve the session
  -h, --help            Show this help
`;

const outputDescription = "Settings of the image optimizer local client";
const outputKeySuffix = "LocalImages";

const settingsSchema = v.object({
  scope: v.pipe(v.string(), v.regex(scopePattern)),
  region: v.string(),
  iotEndpoint: v.string(),
  bucket: v.string(),
  baseUrl: v.string(),
});

export interface CliOptions {
  stack: string;
  folder: string;
  profile: string | undefined;
  region: string | undefined;
  concurrency: number;
  rotate: boolean;
  force: boolean;
}

export type ParsedArgs =
  | { command: "help" }
  | { command: "serve"; options: CliOptions }
  | { command: "error"; message: string };

export function parseCliArgs(argv: ReadonlyArray<string>): ParsedArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        stack: { type: "string" },
        folder: { type: "string" },
        profile: { type: "string" },
        region: { type: "string" },
        concurrency: { type: "string" },
        rotate: { type: "boolean" },
        force: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    return { command: "error", message: error instanceof Error ? error.message : String(error) };
  }

  const { values, positionals } = parsed;
  if (values.help === true || positionals.length === 0) return { command: "help" };
  if (positionals.length !== 1 || positionals[0] !== "serve") {
    return { command: "error", message: `Unknown command: ${positionals.join(" ")}` };
  }
  if (values.stack == null) return { command: "error", message: "--stack is required" };
  if (values.folder == null) return { command: "error", message: "--folder is required" };

  const concurrency = values.concurrency == null ? 4 : Number(values.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    return { command: "error", message: "--concurrency must be a whole number, at least 1" };
  }
  return {
    command: "serve",
    options: {
      stack: values.stack,
      folder: values.folder,
      profile: values.profile,
      region: values.region,
      concurrency,
      rotate: values.rotate === true,
      force: values.force === true,
    },
  };
}

export interface RunCliProps {
  argv: ReadonlyArray<string>;
}

export async function runCli(props: RunCliProps): Promise<number> {
  const args = parseCliArgs(props.argv);
  if (args.command === "help") {
    console.log(usage);
    return 0;
  }
  if (args.command === "error") {
    console.error(`${args.message}\n\n${usage}`);
    return 2;
  }

  try {
    await run(args.options);
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

async function run(options: CliOptions): Promise<void> {
  const folder = await realpath(options.folder).catch(() => undefined);
  if (folder == null || !(await stat(folder)).isDirectory()) {
    throw new Error(`--folder is not a directory: ${options.folder}`);
  }

  const credentials = fromNodeProviderChain({ profile: options.profile });
  const settings = await loadSettings({
    stack: options.stack,
    region: options.region,
    credentials,
  });
  const session = await loadSession({ stack: options.stack, rotate: options.rotate });
  const baseUrl = `${settings.baseUrl}/${session}`;

  const server = await serve({
    session,
    folder,
    settings,
    credentials,
    concurrency: options.concurrency,
    force: options.force,
    log: (line) => console.log(line),
  });

  console.log(`Image optimizer local session
  Folder:    ${folder}
  Base URL:  ${baseUrl}
  Use it:    generateUrl({ baseUrl: "${baseUrl}", assetsPathPrefix: "assets", path: "photos/cat.jpg", mutations: [...] })
Connected. Waiting for requests. Ctrl+C to stop.`);

  await new Promise<void>((resolve) => {
    const stop = (): void => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      resolve();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });
  await server.stop();
}

interface LoadSettingsProps {
  stack: string;
  region: string | undefined;
  credentials: ReturnType<typeof fromNodeProviderChain>;
}

async function loadSettings(
  props: LoadSettingsProps,
): Promise<v.InferOutput<typeof settingsSchema>> {
  const client = new CloudFormationClient({
    region: props.region,
    credentials: props.credentials,
  });
  const result = await client.send(new DescribeStacksCommand({ StackName: props.stack }));
  const output = result.Stacks?.[0]?.Outputs?.find(
    (item) =>
      item.Description === outputDescription || item.OutputKey?.endsWith(outputKeySuffix) === true,
  );
  if (output?.OutputValue == null) {
    throw new Error(
      `Stack ${props.stack} has no local images output. Set the "localImages" prop on its ImageOptimizer and deploy it.`,
    );
  }
  const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), settingsSchema), output.OutputValue);
  if (!parsed.success) {
    throw new Error(`The local images output of stack ${props.stack} is not valid`);
  }
  return parsed.output;
}

const base32Alphabet = "abcdefghijklmnopqrstuvwxyz234567";

function generateSession(): string {
  let bits = "";
  for (const byte of randomBytes(16)) bits += byte.toString(2).padStart(8, "0");
  let session = "";
  for (let index = 0; index < 26; index++) {
    session +=
      base32Alphabet[Number.parseInt(bits.slice(index * 5, index * 5 + 5).padEnd(5, "0"), 2)];
  }
  return session;
}

interface LoadSessionProps {
  stack: string;
  rotate: boolean;
}

async function loadSession(props: LoadSessionProps): Promise<string> {
  const file = join(homedir(), ".config", "beesolve", "image-optimizer-local.json");
  const sessions = await readSessions(file);
  const existing = sessions[props.stack];
  if (existing != null && !props.rotate) return existing;

  const session = generateSession();
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, JSON.stringify({ ...sessions, [props.stack]: session }, null, 2), {
    mode: 0o600,
  });
  return session;
}

async function readSessions(file: string): Promise<Record<string, string>> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return {};
    throw error;
  }
  const parsed = v.safeParse(
    v.pipe(
      v.string(),
      v.parseJson(),
      v.record(v.string(), v.pipe(v.string(), v.regex(sessionPattern))),
    ),
    text,
  );
  return parsed.success ? parsed.output : {};
}
