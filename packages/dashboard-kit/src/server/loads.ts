import { redirect } from "@sveltejs/kit";

import type { DashboardLocals } from "./access.ts";

/** Load for the `sign-in` layout: signed-in users go to the dashboard. */
export function signInLayoutLoad(event: { readonly locals: DashboardLocals }): void {
  if (event.locals.session.type === "valid") redirect(303, "/");
}

/** Load for the setup page: a finished setup goes to sign-in. */
export async function setupPageLoad(event: { readonly locals: DashboardLocals }): Promise<void> {
  const isComplete = await event.locals.services.setup.isComplete();
  if (isComplete) redirect(303, "/sign-in");
}

/** Universal load for `sign-in/verify`. */
export function signInVerifyLoad(event: { readonly url: URL }): {
  readonly token: string;
  readonly referenceCode: string | undefined;
  readonly expiresAt: string | undefined;
} {
  const { searchParams } = event.url;
  const token = searchParams.get("token");
  if (!token) redirect(303, "/sign-in");

  return {
    token,
    referenceCode: searchParams.get("ref") ?? undefined,
    expiresAt: searchParams.get("expires") ?? undefined,
  };
}
