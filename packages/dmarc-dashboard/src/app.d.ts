import type { DashboardLocals } from "@beesolve/dashboard-kit/server/access.ts";
import type { Domains } from "@beesolve/dmarc-consumer/domain";
import type { ProcessingStats } from "@beesolve/dmarc-consumer/processing-stats";
import type { Reports } from "@beesolve/dmarc-consumer/report";
import type { AdminSdk } from "@beesolve/dmarc-consumer/sdk";
import type { IpInfoCache } from "@beesolve/ip-info";

declare global {
  namespace App {
    interface Locals extends Omit<DashboardLocals, "user" | "services"> {
      user: {
        email: string;
        type: "admin" | "user";
        domains: Array<string>;
      } | null;
      services: Omit<DashboardLocals["services"], "domains"> & {
        domains: Domains;
        reports: Reports;
        stats: ProcessingStats;
        ipInfoCache: IpInfoCache;
        adminSdk: AdminSdk;
      };
    }
  }
}

export {};
