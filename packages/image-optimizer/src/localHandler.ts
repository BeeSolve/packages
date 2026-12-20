import { IoTDataPlaneClient, PublishCommand } from "@aws-sdk/client-iot-data-plane";
import { asResponseStreamHandler } from "@beesolve/lambda-fetch-api";
import { keptActiveStreaming } from "@beesolve/lambda-keep-active/runtime";
import type { APIGatewayProxyEventV2, StreamifyHandler } from "aws-lambda";

import { parseConfig, parseLocalConfig } from "./config";
import { handleLocalRequest } from "./handleLocalRequest";
import { createBunIntermediateStore } from "./intermediates";
import { loadNative } from "./native";
import { createBunImageSource, createLocalImageSource } from "./source";

Bun.Image.backend = "bun";

const config = parseConfig(process.env);
const local = parseLocalConfig(process.env);
const source = createBunImageSource({ bucket: config.sourceBucket });
const store = createBunIntermediateStore({ bucket: config.intermediateBucket });
const native = loadNative();
const iot = new IoTDataPlaneClient({ endpoint: `https://${local.iotEndpoint}` });

export const handler: StreamifyHandler<APIGatewayProxyEventV2, void> = keptActiveStreaming(
  asResponseStreamHandler((request) =>
    handleLocalRequest({
      request,
      config,
      source,
      store,
      native,
      createLocalSource: (session) =>
        createLocalImageSource({
          session,
          scope: local.scope,
          bucket: local.stagingBucket,
          requestTimeoutMs: local.requestTimeoutSeconds * 1000,
          maxSourceBytes: config.maxSourceBytes,
          publish: async ({ topic, payload }) => {
            await iot.send(new PublishCommand({ topic, qos: 1, payload: Buffer.from(payload) }));
          },
        }),
    }),
  ),
);
