import { S3Client } from "@aws-sdk/client-s3";
import type { SQSBatchResponse, SQSEvent } from "aws-lambda";
import * as v from "valibot";

import { handleScanResultMessages } from "./handleScanResult";
import { rejectedFileActions, scanUnavailableActions } from "./types";

const envSchema = v.object({
  BUCKET_NAME: v.string(),
  PUBLIC_PREFIX: v.string(),
  PRIVATE_PREFIX: v.string(),
  ON_SCAN_UNAVAILABLE: v.picklist(scanUnavailableActions),
  REJECTED_FILES: v.picklist(rejectedFileActions),
});

const env = v.parse(envSchema, process.env);

const s3 = new S3Client({});

export async function handler(event: SQSEvent): Promise<SQSBatchResponse> {
  return handleScanResultMessages({
    s3,
    event,
    settings: {
      bucketName: env.BUCKET_NAME,
      prefixes: { public: env.PUBLIC_PREFIX, private: env.PRIVATE_PREFIX },
      onScanUnavailable: env.ON_SCAN_UNAVAILABLE,
      rejectedFiles: env.REJECTED_FILES,
    },
  });
}
