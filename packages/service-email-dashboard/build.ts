import { rm } from "node:fs/promises";

import { esmBuild } from "@beesolve/cdk-constructs";

const authConsumerOutDir = "./dist/authConsumer";

await rm(authConsumerOutDir, { force: true, recursive: true });
await esmBuild({
  entryPoints: ["@beesolve/dashboard-kit/authConsumer"],
  outDir: authConsumerOutDir,
  target: "node26",
});

const eventConsumerOutDir = "./dist/eventConsumer";

await rm(eventConsumerOutDir, { force: true, recursive: true });
await esmBuild({
  entryPoints: ["./src/eventConsumer.ts"],
  outDir: eventConsumerOutDir,
  target: "node26",
});
