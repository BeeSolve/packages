import { join } from "node:path";

import { loadNative } from "../src/native";

const hostBuild = join(
  import.meta.dir,
  "../native/target/release",
  process.platform === "darwin" ? "libimage_native.dylib" : "libimage_native.so",
);

/**
 * The native module for tests: `IMAGE_OPTIMIZER_NATIVE_PATH`, or the host build of
 * `cargo build --release` in `native/`. Undefined when neither exists, tests then skip.
 */
export const native = loadNative({ path: process.env.IMAGE_OPTIMIZER_NATIVE_PATH ?? hostBuild });
