import { rm } from "node:fs/promises";

import { esmBuild } from "@beesolve/cdk-constructs";

const handlers = [
  { entry: "./src/keyPair.ts", outDir: "./dist/keyPair" },
  { entry: "./src/promoter.ts", outDir: "./dist/promoter" },
];

for (const handler of handlers) {
  await rm(handler.outDir, { force: true, recursive: true });
  await esmBuild({
    entryPoints: [handler.entry],
    outDir: handler.outDir,
    target: "node26",
  });
}
