import { toRemoteError as kitToRemoteError } from "@beesolve/dashboard-kit/server/httpErrors.ts";
import { ReportNotFoundError } from "@beesolve/dmarc-consumer/report";
import { error } from "@sveltejs/kit";

/**
 * The kit's `toRemoteError` plus the DMARC `ReportNotFoundError` mapped to `error(404)`.
 */
export function toRemoteError(
  error_: unknown,
  options: { redirectOnUnauthorized?: boolean } = {},
): never {
  if (error_ instanceof ReportNotFoundError) error(404, error_.message);

  kitToRemoteError(error_, options);
}
