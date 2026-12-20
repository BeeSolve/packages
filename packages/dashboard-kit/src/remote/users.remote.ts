import { form, getRequestEvent, query } from "$app/server";
import { error, invalid, redirect } from "@sveltejs/kit";
import * as v from "valibot";

import { usesDomains, type DashboardLocals, type DashboardUser } from "../server/access.ts";
import {
  requireAdmin as requireAdminUser,
  returnToSchema,
  toRemoteError,
} from "../server/httpErrors.ts";
import { userTypes } from "../server/users.ts";

export const listUsers = query(async () => {
  const { locals } = requireAdmin();
  try {
    const allUsers = await locals.services.users.listAll();
    return {
      users: allUsers.map((record) => ({
        email: record.email,
        type: record.type,
        domains: record.domains,
        createdAt: record.createdAt,
      })),
      currentUserEmail: locals.user?.email,
      withDomains: usesDomains(locals.services),
    };
  } catch (thrown) {
    toRemoteError(thrown, { redirectOnUnauthorized: true });
  }
});

export const listAvailableDomains = query(async () => {
  const { locals } = requireAdmin();
  try {
    const allDomains = (await locals.services.domains?.list()) ?? [];
    return {
      withDomains: usesDomains(locals.services),
      availableDomains: allDomains.map((domain) => domain.domain),
    };
  } catch (thrown) {
    toRemoteError(thrown, { redirectOnUnauthorized: true });
  }
});

const getEditUserSchema = v.object({ email: v.string() });

export const getEditUser = query(getEditUserSchema, async ({ email }) => {
  const { locals } = requireAdmin();
  try {
    const targetUser = await locals.services.users.getByEmail({ email });
    const allDomains = (await locals.services.domains?.list()) ?? [];
    return {
      targetUser: {
        email: targetUser.email,
        type: targetUser.type,
        domains: targetUser.domains,
      },
      withDomains: usesDomains(locals.services),
      availableDomains: allDomains.map((domain) => domain.domain),
      userTypes,
    };
  } catch (thrown) {
    toRemoteError(thrown, { redirectOnUnauthorized: true });
  }
});

const deleteUserSchema = v.object({
  email: v.pipe(v.string(), v.email("Invalid email address.")),
});

export const deleteUser = form(deleteUserSchema, async ({ email }) => {
  const { locals, user } = requireAdmin();
  if (email === user.email) {
    invalid("You cannot delete your own account.");
  }

  try {
    await locals.services.authClient.invoke({
      type: "deleteAllSessions",
      request: { accountId: email },
    });

    await locals.services.users.delete({ email });
  } catch (thrown) {
    toRemoteError(thrown);
  }

  await listUsers().refresh();

  return { ok: true };
});

const inviteUserSchema = v.object({
  email: v.pipe(v.string(), v.email("Please enter a valid email address.")),
  domains: v.optional(v.array(v.string()), []),
  /** Path to redirect to after inviting. Without it the users list is refreshed and `{ ok: true }` returned. */
  returnTo: v.optional(returnToSchema),
});

export const inviteUser = form(inviteUserSchema, async ({ email, domains, returnTo }) => {
  const { locals } = requireAdmin();
  const withDomains = usesDomains(locals.services);

  if (withDomains && domains.length === 0) invalid("Please select at least one domain.");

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
    await locals.services.users.create({
      email,
      type: "user",
      ...(withDomains ? { domains } : {}),
    });
  } catch (thrown) {
    toRemoteError(thrown);
  }

  const { brand } = locals;
  const intro = `You've been invited to the ${brand}. You can sign in at any time using your email address - a one-time code will be sent to verify your identity.`;

  await locals.services.email.sendEmail({
    recipients: [email],
    subject: `You've been invited to ${brand}`,
    html: `<p>Hi,</p>
<p>${escapeHtml(intro)}</p>${withDomains ? `\n<p>Your assigned domains: <strong>${domains.map(escapeHtml).join(", ")}</strong></p>` : ""}
<p>- ${escapeHtml(brand)}</p>`,
    text: `Hi,\n\n${intro}\n\n${withDomains ? `Your assigned domains: ${domains.join(", ")}\n\n` : ""}- ${brand}`,
  });

  if (returnTo != null) redirect(303, returnTo);

  await listUsers().refresh();

  return { ok: true };
});

const updateUserSchema = v.object({
  email: v.string(),
  type: v.picklist(userTypes),
  domains: v.optional(v.array(v.string()), []),
  /** Path to redirect to after saving. */
  returnTo: returnToSchema,
});

export const updateUser = form(updateUserSchema, async ({ email, type, domains, returnTo }) => {
  const { locals, user } = requireAdmin();
  if (email === user.email) {
    invalid("You cannot change your own role.");
  }

  try {
    await Promise.all([
      usesDomains(locals.services)
        ? locals.services.users.updateDomains({ email, domains })
        : undefined,
      locals.services.users.updateType({ email, type }),
    ]);
  } catch (thrown) {
    toRemoteError(thrown);
  }

  redirect(303, returnTo);
});

function requireAdmin(): { readonly locals: DashboardLocals; readonly user: DashboardUser } {
  const locals: DashboardLocals = getRequestEvent().locals;
  return { locals, user: requireAdminUser(locals.user) };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
