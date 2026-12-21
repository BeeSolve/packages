import { SQSClient } from "@aws-sdk/client-sqs";
import { IpInfoCache } from "@beesolve/ip-info";
import { createRealtimePublisher } from "@beesolve/realtime-server/publish";
import { createSqsHandlers } from "@beesolve/sqs-handler";
import * as v from "valibot";

import { Domains } from "../domain.ts";
import { JobRuns } from "../jobRuns.ts";
import { jobRunChanged } from "../realtime.ts";
import { Reports } from "../report.ts";
import { toDynamoClient } from "./dynamo.ts";
import { runBackfill } from "./runBackfill.ts";
import { runDnsRefresh } from "./runDnsRefresh.ts";

const env = v.parse(
  v.object({
    TABLE_NAME: v.string(),
    REVERSE_INDEX_NAME: v.string(),
    IPINFO_API_KEY: v.optional(v.string()),
    BEESOLVE_TASKS_MAIN_QUEUE_URL: v.string(),
    BEESOLVE_REALTIME_ENDPOINT: v.optional(v.string()),
  }),
  process.env,
);

const dynamo = toDynamoClient();

const reports = new Reports({ dynamo, tableName: env.TABLE_NAME });
const domains = new Domains({
  dynamo,
  tableName: env.TABLE_NAME,
  reverseIndexName: env.REVERSE_INDEX_NAME,
});
const ipInfoCache = new IpInfoCache({
  dynamo,
  tableName: env.TABLE_NAME,
  apiKey: env.IPINFO_API_KEY,
});
const ipBackfill = new JobRuns({ dynamo, tableName: env.TABLE_NAME, kind: "ipBackfill" });
const dnsRefresh = new JobRuns({ dynamo, tableName: env.TABLE_NAME, kind: "dnsRefresh" });
const publisher = env.BEESOLVE_REALTIME_ENDPOINT != null ? createRealtimePublisher() : undefined;

async function notifyJobRunChanged(): Promise<void> {
  try {
    await publisher?.publish({ channel: jobRunChanged, to: { broadcast: true }, payload: {} });
  } catch (error) {
    console.error("Failed to publish job run change", error);
  }
}

export const [handler, tasks] = createSqsHandlers({
  fifo: false,
  sqsClient: new SQSClient(),
  queueUrls: { main: env.BEESOLVE_TASKS_MAIN_QUEUE_URL },
  functions: {
    backfillDomain: async ({ domain, runId }: { domain: string; runId: string }) => {
      try {
        await runBackfill({ reports, domains, ipInfoCache, backfill: ipBackfill, domain, runId });
      } finally {
        await notifyJobRunChanged();
      }
    },
    refreshDomainDns: async ({ domain, runId }: { domain: string; runId: string }) => {
      try {
        await runDnsRefresh({ domains, jobs: dnsRefresh, domain, runId });
      } finally {
        await notifyJobRunChanged();
      }
    },
  },
});
