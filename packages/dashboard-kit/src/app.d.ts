import type { DashboardLocals } from "./server/access.ts";

declare global {
  namespace App {
    // oxlint-disable-next-line typescript/no-empty-object-type
    interface Locals extends DashboardLocals {}
  }
}

export {};
