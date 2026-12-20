import type { DashboardLocals } from "@beesolve/dashboard-kit/server/access.ts";

import type { Messages } from "#lib/server/messages.js";
import type { Recipients } from "#lib/server/recipients.js";
import type { Requests } from "#lib/server/requests.js";
import type { GlobalStats } from "#lib/server/stats.js";

declare global {
  namespace App {
    interface Locals extends DashboardLocals {
      services: DashboardLocals["services"] & {
        messages: Messages;
        globalStats: GlobalStats;
        recipients: Recipients;
        requests: Requests;
      };
    }
  }
}

export {};
