import { rm } from "node:fs/promises";

import { esmBuild } from "./src/esbuildBuild";

const root = new URL(".", import.meta.url).pathname;
const outDir = `${root}dist/bucket-deployment-handler`;

await rm(outDir, { force: true, recursive: true });
await esmBuild({
  entryPoints: [`${root}lambda/bucketDeployment.ts`],
  outDir,
  target: "node26",
});
