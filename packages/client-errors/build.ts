import { rm } from "node:fs/promises";

import { esmBuild } from "@beesolve/cdk-constructs";

const bundles = [
  { entryPoint: "./src/report.ts", outDir: "./dist/report" },
  { entryPoint: "@beesolve/dashboard-kit/authConsumer", outDir: "./dist/authConsumer" },
];

for (const { entryPoint, outDir } of bundles) {
  await rm(outDir, { force: true, recursive: true });
  await esmBuild({ entryPoints: [entryPoint], outDir, target: "node26" });
}
