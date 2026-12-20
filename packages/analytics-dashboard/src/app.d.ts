import type {
  AppliedMarkers,
  Breakdowns,
  Config,
  Totals,
  UrlDirectory,
  WatchStats,
} from "@beesolve/analytics-processor";
import type { AnalyticsClient } from "@beesolve/analytics-processor/sdk";
import type { DashboardLocals } from "@beesolve/dashboard-kit/server/access.ts";

declare global {
  namespace App {
    interface Locals extends DashboardLocals {
      services: DashboardLocals["services"] & {
        totals: Totals;
        breakdowns: Breakdowns;
        config: Config;
        watchStats: WatchStats;
        urls: UrlDirectory;
        markers: AppliedMarkers;
        analyticsClient: AnalyticsClient;
      };
    }
  }
}

export {};
