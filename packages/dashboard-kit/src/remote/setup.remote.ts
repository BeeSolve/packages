import { dev } from "$app/env";
import { form, getRequestEvent } from "$app/server";
import { error, redirect } from "@sveltejs/kit";
import * as v from "valibot";

import type { DashboardLocals } from "../server/access.ts";
import { UserAlreadyExistsError } from "../server/users.ts";

const setupCookieName = dev ? "SETUP" : "__Host-SETUP";

const completeSetupSchema = v.object({
  email: v.pipe(v.string(), v.email("Please enter a valid email address.")),
});

export const completeSetup = form(completeSetupSchema, async ({ email }) => {
  const event = getRequestEvent();
  const { cookies } = event;
  const locals: DashboardLocals = event.locals;

  const isComplete = await locals.services.setup.isComplete();
  if (isComplete) redirect(303, "/sign-in");

  const presented = cookies.get(setupCookieName);
  const holdsClaim =
    presented != null && (await locals.services.setup.isClaimedBy({ token: presented }));
  const token = holdsClaim ? presented : await locals.services.setup.claim();
  if (token == null) {
    error(403, "Setup was already started from another browser.");
  }
  if (!holdsClaim) {
    cookies.set(setupCookieName, token, {
      path: "/",
      httpOnly: true,
      secure: !dev,
      sameSite: "strict",
      maxAge: 7 * 24 * 3600,
    });
  }

  try {
    await locals.services.authClient.invoke({
      type: "newEmailAccount",
      request: { emailAddress: email, accountId: email },
    });
  } catch (thrown) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    if (!message.includes("already exists") && !message.includes("AlreadyExists")) {
      error(500, "Failed to create auth account. Please try again.");
    }
  }

  try {
    await locals.services.users.create({ email, type: "admin" });
  } catch (thrown) {
    if (!(thrown instanceof UserAlreadyExistsError)) {
      error(500, "Failed to create user record. Please try again.");
    }
  }

  try {
    await locals.services.setup.markComplete({ adminEmail: email });
  } catch {
    error(500, "Failed to complete setup. Please try again.");
  }

  cookies.delete(setupCookieName, { path: "/" });
  redirect(303, "/sign-in");
});
