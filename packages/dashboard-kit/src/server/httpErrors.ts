import { error, isHttpError, isRedirect, redirect } from "@sveltejs/kit";
import * as v from "valibot";

import type { DashboardUser } from "./access.ts";
import { UserAlreadyExistsError, UserNotFoundError } from "./users.ts";

/**
 * Maps internal domain errors to SvelteKit `error(...)`/`redirect(...)`.
 * This function never returns (its return type is `never`): it always throws
 * via SvelteKit's `error`/`redirect`. Call it directly from within a `catch` in
 * a remote function - do NOT `throw` its result, since a `throw toRemoteError(e)`
 * form trips the `only-throw-error` lint rule:
 *
 *   try { ... } catch (error) { toRemoteError(error); }
 *
 * @param redirectOnUnauthorized when true (queries/forms), a `UserNotFoundError`
 *   becomes `redirect(303, "/sign-in")` instead of `error(404)`.
 */
export function toRemoteError(
  error_: unknown,
  { redirectOnUnauthorized = false }: { redirectOnUnauthorized?: boolean } = {},
): never {
  if (isRedirect(error_)) redirect(error_.status, error_.location);
  if (isHttpError(error_)) error(error_.status, error_.body.message);

  if (error_ instanceof UserAlreadyExistsError) error(400, error_.message);
  if (error_ instanceof UserNotFoundError) {
    if (redirectOnUnauthorized) redirect(303, "/sign-in");
    error(404, error_.message);
  }

  console.error(error_);

  error(500);
}

/**
 * Ensures a user is present on the request. Returns the non-null user record or
 * throws `error(401)`.
 */
export function requireUser<User extends DashboardUser>(user: User | null): User {
  if (user == null) error(401);

  return user;
}

/**
 * Ensures the request user is an admin. Throws `error(401)` when there is no user
 * and `error(403)` when the user is not an admin.
 */
export function requireAdmin(user: DashboardUser | null): DashboardUser {
  const admin = requireUser(user);
  if (admin.type !== "admin") error(403, "Access denied");

  return admin;
}

/**
 * A same-origin path: a single leading `/` not followed by `/` or `\`, and no
 * backslashes or control characters (browsers strip tab and newline from URLs).
 */
export const returnToSchema = v.pipe(v.string(), v.regex(/^\/(?![/\\])[^\\\p{Cc}]*$/u));
