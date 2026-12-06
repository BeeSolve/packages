import { type BuildOptions, type BuildResult, build, buildSync, type Message } from "esbuild";

import { writeDependencyManifest } from "./dependencyManifest";

export type EsbuildTarget = "node24" | "node26";

interface BuildProps {
  readonly entryPoints: Array<string>;
  readonly outDir: string;
  /**
   * @default "node24"
   */
  readonly target?: EsbuildTarget;
}

export async function esmBuild(props: BuildProps): Promise<void> {
  const buildResult = await build(toBuildConfig(props));
  finishBuild({ buildResult, outDir: props.outDir });
}

export function esmBuildSync(props: BuildProps): void {
  const buildResult = buildSync(toBuildConfig(props));
  finishBuild({ buildResult, outDir: props.outDir });
}

function finishBuild(props: { readonly buildResult: BuildResult; readonly outDir: string }): void {
  if (props.buildResult.errors.length !== 0) {
    throw new BuildError(props.buildResult.errors);
  }
  if (props.buildResult.metafile == null) {
    throw new Error("esbuild did not return a metafile.");
  }
  writeDependencyManifest({ metafile: props.buildResult.metafile, outDir: props.outDir });
}

function toBuildConfig(props: BuildProps): BuildOptions {
  return {
    entryPoints: props.entryPoints,
    banner: {
      js: `/* CommonJS polyfills */import { fileURLToPath } from 'node:url';import { createRequire } from 'node:module';const __filename = fileURLToPath(import.meta.url);const __dirname = fileURLToPath(new URL('.', import.meta.url));const require = createRequire(import.meta.url);/* end of CommonJS polyfills */`,
    },
    charset: "utf8",
    bundle: true,
    metafile: true,
    external: [],
    format: "esm",
    keepNames: true,
    mainFields: ["module", "main"],
    minify: true,
    sourcemap: "external",
    target: props.target ?? "node24",
    platform: "node",
    resolveExtensions: [".ts", ".js", ".mjs", ".json"],
    legalComments: "none",
    splitting: true,
    treeShaking: true,
    outdir: props.outDir,
    outExtension: {
      ".js": ".mjs",
    },
  };
}

export class BuildError extends Error {
  constructor(messages: Array<Message>) {
    super(`Couldn't build the code.\n\n${messages.map((message) => message.text).join("\n")}`);
  }
}
