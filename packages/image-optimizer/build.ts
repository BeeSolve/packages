import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { $ } from "bun";
import { build } from "esbuild";

export const cloudFrontFunctionMaxBytes = 10 * 1024;

const packageRoot = import.meta.dir;

const cloudFrontFunctionSyntax = {
  arrow: true,
  "const-and-let": true,
  "template-literal": true,
  "rest-argument": true,
  "exponent-operator": true,
  destructuring: false,
  "for-of": false,
  "array-spread": false,
  "object-rest-spread": false,
  "object-extensions": false,
  "default-argument": false,
  "optional-catch-binding": false,
  "nullish-coalescing": false,
  "optional-chain": false,
  "logical-assignment": false,
  class: false,
  generator: false,
  "async-generator": false,
  "for-await": false,
  bigint: false,
  "top-level-await": false,
  "dynamic-import": false,
  "import-meta": false,
  "new-target": false,
};

if (import.meta.main) {
  await buildAll();
}

/**
 * Bundles the viewer-request function into one script without imports and exports.
 * CloudFront Functions (JavaScript runtime 2.0) have no module system and support only ES5.1
 * plus a few ES6+ features, so esbuild lowers everything else (destructuring, `for...of`,
 * spread, shorthand properties, optional catch binding, `?.`, `??`, default parameters).
 * esbuild fails the build for syntax it cannot lower. The bundle is fully minified (ADR-021),
 * identifier mangling renames the exported handler, so a `handler` wrapper keeps the name
 * that CloudFront calls.
 */
export async function buildEdgeFunction(): Promise<string> {
  const result = await build({
    entryPoints: [join(packageRoot, "src/edge.ts")],
    bundle: true,
    write: false,
    platform: "neutral",
    format: "esm",
    target: "es2022",
    supported: cloudFrontFunctionSyntax,
    legalComments: "none",
    minify: true,
    charset: "ascii",
  });
  const [output] = result.outputFiles;
  if (output == null) throw new Error("Edge function bundle has no output");

  const exported = /export\s*\{\s*(\w+)\s+as\s+handler\s*\};?/.exec(output.text);
  if (exported == null) throw new Error("Edge function bundle does not export handler");
  const body = output.text.replace(exported[0], "").trim();
  return `${body}function handler(e){return ${exported[1]}(e)}\n`;
}

export type NativeBuildResult = "built" | "copied" | "skipped";

/**
 * Puts the native module at `dist/handler/native.node`. Order: a prebuilt binary from
 * `IMAGE_OPTIMIZER_NATIVE_BINARY` (CI), then a Docker build for linux/arm64 on Amazon Linux 2023
 * (the Lambda runtime, so the glibc version matches), otherwise the module is left out and
 * animated images are passed through. `IMAGE_OPTIMIZER_NATIVE=skip` never builds it,
 * `IMAGE_OPTIMIZER_NATIVE=require` fails the build when it cannot be produced (publishing).
 */
export async function buildNative(props: { outFile: string }): Promise<NativeBuildResult> {
  const mode = process.env.IMAGE_OPTIMIZER_NATIVE;
  const prebuilt = process.env.IMAGE_OPTIMIZER_NATIVE_BINARY;
  if (prebuilt != null && prebuilt !== "") {
    await copyFile(prebuilt, props.outFile);
    return "copied";
  }
  if (mode === "skip") return "skipped";

  const docker = await $`docker info`.quiet().nothrow();
  if (docker.exitCode !== 0) {
    if (mode === "require") {
      throw new Error("The native module needs Docker or IMAGE_OPTIMIZER_NATIVE_BINARY");
    }
    console.warn("Docker is not available, building without the native module");
    return "skipped";
  }
  const output = await mkdtemp(join(tmpdir(), "image-optimizer-native-"));
  try {
    await $`docker build --platform linux/arm64 --output type=local,dest=${output} ${join(packageRoot, "native")}`;
    await copyFile(join(output, "native.node"), props.outFile);
  } finally {
    await rm(output, { force: true, recursive: true });
  }
  return "built";
}

export async function buildAll(): Promise<void> {
  const edgeDir = join(packageRoot, "dist/edge");
  await rm(edgeDir, { force: true, recursive: true });
  await mkdir(edgeDir, { recursive: true });
  const edge = await buildEdgeFunction();
  if (edge.length > cloudFrontFunctionMaxBytes) {
    throw new Error(
      `Edge function is ${edge.length} bytes, CloudFront allows ${cloudFrontFunctionMaxBytes}`,
    );
  }
  await Bun.write(join(edgeDir, "function.js"), edge);
  console.log(`dist/edge/function.js ${edge.length} bytes`);

  const handlerDir = join(packageRoot, "dist/handler");
  await rm(handlerDir, { force: true, recursive: true });
  const handler = await Bun.build({
    entrypoints: [join(packageRoot, "src/handler.ts")],
    outdir: handlerDir,
    target: "bun",
    format: "esm",
    minify: true,
  });
  if (!handler.success)
    throw new Error(`Handler bundle failed: ${handler.logs.map((log) => log.message).join("\n")}`);
  console.log(`dist/handler/handler.js ${handler.outputs[0]?.size ?? 0} bytes`);

  const native = await buildNative({ outFile: join(handlerDir, "native.node") });
  console.log(`dist/handler/native.node ${native}`);

  // The dev variant lives in its own directory because the Lambda asset is the directory of the
  // entrypoint, so the production Lambda never contains the IoT client.
  const localHandlerDir = join(packageRoot, "dist/localHandler");
  await rm(localHandlerDir, { force: true, recursive: true });
  const localHandler = await Bun.build({
    entrypoints: [join(packageRoot, "src/localHandler.ts")],
    outdir: localHandlerDir,
    target: "bun",
    format: "esm",
    minify: true,
  });
  if (!localHandler.success) {
    throw new Error(
      `Local handler bundle failed: ${localHandler.logs.map((log) => log.message).join("\n")}`,
    );
  }
  console.log(`dist/localHandler/localHandler.js ${localHandler.outputs[0]?.size ?? 0} bytes`);
  if (native !== "skipped") {
    await copyFile(join(handlerDir, "native.node"), join(localHandlerDir, "native.node"));
  }
}
