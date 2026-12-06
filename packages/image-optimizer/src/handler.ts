import { asResponseStreamHandler } from "@beesolve/lambda-fetch-api";
import { keptActiveStreaming } from "@beesolve/lambda-keep-active/runtime";
import type { APIGatewayProxyEventV2, StreamifyHandler } from "aws-lambda";

import { parseConfig } from "./config";
import { handleRequest } from "./handleRequest";
import { createBunIntermediateStore } from "./intermediates";
import { loadNative } from "./native";
import { createBunImageSource } from "./source";

Bun.Image.backend = "bun";

const config = parseConfig(process.env);
const source = createBunImageSource({ bucket: config.sourceBucket });
const store = createBunIntermediateStore({ bucket: config.intermediateBucket });
const native = loadNative();

export const handler: StreamifyHandler<APIGatewayProxyEventV2, void> = keptActiveStreaming(
  asResponseStreamHandler((request) => handleRequest({ request, config, source, store, native })),
);
