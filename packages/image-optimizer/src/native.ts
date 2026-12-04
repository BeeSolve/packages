import { existsSync } from "node:fs";
import { join } from "node:path";

import * as v from "valibot";

export interface NativeInfo {
  format: "gif" | "webp";
  width: number;
  height: number;
  frames: number;
  animated: boolean;
  durationMs: number;
  loopCount: number;
}

export interface NativeCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativePad {
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
}

export interface NativeSteps {
  rotate?: number;
  flip?: string;
  resizeWidth?: number;
  resizeHeight?: number;
  crop?: NativeCrop;
  /** Moves the `crop` window to the detail centre of the image the crop is cut from. */
  entropy?: boolean;
  pad?: NativePad;
  background?: number;
}

export const nativeOutputs = ["gif", "webp", "still"] as const;
export type NativeOutput = (typeof nativeOutputs)[number];

export interface NativeAnimationProps {
  input: Uint8Array;
  output: NativeOutput;
  quality: number;
  steps: NativeSteps;
  frameIndex?: number;
  maxFrames: number;
  maxSourcePixels: number;
}

export interface NativeComposeProps {
  input: Uint8Array;
  steps: NativeSteps;
}

export interface NativeEncodeWebpProps {
  /** A still image as PNG. */
  input: Uint8Array;
  quality: number;
  /** libwebp `partition_limit`, 0 to 100 (0 is libwebp's default and `Bun.Image`'s behavior). */
  partitionLimit: number;
}

/** Image operations that `Bun.Image` lacks, implemented by the Rust module. */
export interface Native {
  inspect(input: Uint8Array): NativeInfo;
  transformAnimation(props: NativeAnimationProps): Uint8Array;
  compose(props: NativeComposeProps): Uint8Array;
  encodeWebp(props: NativeEncodeWebpProps): Uint8Array;
}

export interface LoadNativeProps {
  /** Path of the module. Defaults to `native.node` next to the running bundle. */
  path?: string;
}

/**
 * Loads the native module. Returns `undefined` when the binary is missing or cannot be loaded
 * (another platform, a broken package), so callers fall back to the behavior without it.
 */
export function loadNative(props: LoadNativeProps = {}): Native | undefined {
  const path = props.path ?? join(import.meta.dir, "native.node");
  if (!existsSync(path)) return undefined;
  try {
    const loaded: { exports: unknown } = { exports: {} };
    process.dlopen(loaded, path);
    return wrap(loaded.exports);
  } catch (error) {
    console.error(`Could not load the native image module ${path}`, error);
    return undefined;
  }
}

export const nativeErrorKinds = [
  "limit",
  "invalid",
  "decode",
  "encode",
  "format",
  "internal",
] as const;
export type NativeErrorKind = (typeof nativeErrorKinds)[number];

/** Maps the `ERR_*` prefix of an error thrown by the native module to its kind. */
export function nativeErrorKind(error: unknown): NativeErrorKind | undefined {
  if (!(error instanceof Error)) return undefined;
  const match = /ERR_([A-Z]+):/.exec(error.message);
  const name = match?.[1]?.toLowerCase();
  return nativeErrorKinds.find((kind) => kind === name);
}

/** Strips the `ERR_*:` prefix for use in a response body. */
export function nativeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^.*?ERR_[A-Z]+:\s*/, "");
}

const moduleSchema = v.object({
  inspect: v.function(),
  transformAnimation: v.function(),
  compose: v.function(),
  encodeWebp: v.function(),
});

const infoSchema = v.object({
  format: v.picklist(["gif", "webp"]),
  width: v.number(),
  height: v.number(),
  frames: v.number(),
  animated: v.boolean(),
  durationMs: v.number(),
  loopCount: v.number(),
});

const bytesSchema = v.instance(Uint8Array);

function wrap(exports: unknown): Native {
  const native = v.parse(moduleSchema, exports);
  return {
    inspect: (input) => v.parse(infoSchema, native.inspect(toBuffer(input))),
    transformAnimation: (props) =>
      v.parse(
        bytesSchema,
        native.transformAnimation(toBuffer(props.input), {
          output: props.output,
          quality: props.quality,
          steps: props.steps,
          frameIndex: props.frameIndex,
          maxFrames: props.maxFrames,
          maxSourcePixels: props.maxSourcePixels,
        }),
      ),
    compose: (props) => v.parse(bytesSchema, native.compose(toBuffer(props.input), props.steps)),
    encodeWebp: (props) =>
      v.parse(
        bytesSchema,
        native.encodeWebp(toBuffer(props.input), {
          quality: props.quality,
          partitionLimit: props.partitionLimit,
        }),
      ),
  };
}

function toBuffer(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
