import type { DashboardLocals } from "@beesolve/dashboard-kit/server/access.ts";

import type { ClientErrorTable } from "./model.ts";

declare global {
  namespace App {
    interface Locals extends DashboardLocals {
      services: DashboardLocals["services"] & {
        errors: ClientErrorTable;
      };
    }
  }
}

export {};
