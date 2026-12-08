import { defineChannel } from "@beesolve/realtime-core";
import * as v from "valibot";

/**
 * Published when a background job (IP backfill or DNS refresh) finishes or fails.
 * The payload is empty so a broadcast does not reveal other tenants' domains.
 * Subscribers re-read the job status through an access-checked query.
 */
export const jobRunChanged = defineChannel({
  name: "dmarc/job-run-changed",
  schema: v.object({}),
});
