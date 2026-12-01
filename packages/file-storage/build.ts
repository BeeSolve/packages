import { cp, rm } from "node:fs/promises";
import { join } from "node:path";

const packageRoot = import.meta.dir;

if (import.meta.main) {
  await buildKeyPairHandler();
}

/** Copies the key pair custom resource handler next to `dist/cdk.js`. It needs no bundling. */
export async function buildKeyPairHandler(): Promise<string> {
  const target = join(packageRoot, "dist/keyPair");
  await rm(target, { recursive: true, force: true });
  await cp(join(packageRoot, "src/keyPair"), target, { recursive: true });
  return target;
}
