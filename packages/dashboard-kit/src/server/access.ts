import type { AuthClient } from "@beesolve/auth-service/sdk";
import type { SessionContext } from "@beesolve/auth-service/sveltekit";
import type { Email } from "@beesolve/email-service/sdk";

import type { Setup } from "./setup.ts";
import type { Users } from "./users.ts";

/**
 * What the kit expects from `App.Locals`. Each dashboard's `App.Locals` must be assignable to it.
 */
export interface DashboardLocals {
  /** Display name used in invitation e-mails. */
  brand: string;
  session: SessionContext;
  user: {
    readonly email: string;
    readonly type: "admin" | "user";
    readonly domains?: Array<string>;
  } | null;
  services: {
    readonly users: Users;
    readonly setup: Setup;
    readonly authClient: AuthClient;
    readonly email: Email;
    /** Present only in dashboards where users are scoped to domains. */
    readonly domains?: {
      readonly list: () => Promise<Array<{ readonly domain: string }>>;
    };
  };
}

export type DashboardUser = NonNullable<DashboardLocals["user"]>;

/**
 * True when the dashboard scopes users to domains, i.e. `services.domains` is set. The server is
 * the only source of this decision; the users components read it from the remote results.
 */
export function usesDomains(services: Pick<DashboardLocals["services"], "domains">): boolean {
  return services.domains != null;
}
