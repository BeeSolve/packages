import {
  CLIENT_ERRORS_TABLE_NAME,
  CLIENT_ERRORS_TTL_DAYS,
  CLIENT_ERRORS_USERS_REVERSE_INDEX,
  CLIENT_ERRORS_USERS_TABLE,
} from "$app/env/private";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { AuthClient } from "@beesolve/auth-service/sdk";
import { createSessionHandle, type SessionContext } from "@beesolve/auth-service/sveltekit";
import { Setup } from "@beesolve/dashboard-kit/server/setup.ts";
import { Users } from "@beesolve/dashboard-kit/server/users.ts";
import { Email } from "@beesolve/email-service/sdk";
import { redirect } from "@sveltejs/kit";
import { sequence, type Handle } from "@sveltejs/kit/hooks";

import { ClientErrorTable } from "./model.ts";

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient(), {
  marshallOptions: {
    removeUndefinedValues: true,
    convertEmptyValues: false,
  },
});

const errors = new ClientErrorTable({
  dynamo,
  tableName: CLIENT_ERRORS_TABLE_NAME,
  ttlDays: Number(CLIENT_ERRORS_TTL_DAYS),
});
const users = new Users({
  dynamo,
  tableName: CLIENT_ERRORS_USERS_TABLE,
  reverseIndexName: CLIENT_ERRORS_USERS_REVERSE_INDEX,
});
const setup = new Setup({ dynamo, tableName: CLIENT_ERRORS_USERS_TABLE });
const authClient = new AuthClient();
const email = new Email();

const publicPaths = new Set(["/sign-in", "/sign-in/verify", "/setup"]);

const authGuard: Handle = async ({ event, resolve }) => {
  event.locals.brand = "Client Errors";
  event.locals.services = { errors, users, setup, authClient, email };

  const isPublic = publicPaths.has(event.url.pathname);

  if (event.locals.session.type !== "valid" && !isPublic) {
    redirect(303, "/sign-in");
  }

  if (event.locals.session.type === "valid" && !isPublic) {
    try {
      const user = await users.getByEmail({ email: event.locals.session.validSession.userId });
      event.locals.user = { email: user.email, type: user.type, domains: user.domains };
    } catch {
      event.locals.user = null;
    }
  } else {
    event.locals.user = null;
  }

  return resolve(event);
};

// In local dev the auth service applies `fallbackSession` automatically (there
// is no Lambda authorizer). Point it at a real user's email via DEV_USER_EMAIL
// so the downstream `users.getByEmail` lookup resolves against the real table.
// Ignored entirely when running in Lambda.
const devUserEmail = process.env.DEV_USER_EMAIL;
const fallbackSession =
  import.meta.env.DEV && devUserEmail != null
    ? ({
        type: "valid" as const,
        validSession: {
          userId: devUserEmail,
          sessionId: "dev-session",
          expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
          impersonating: false,
        },
        setCookiesParams: [],
      } satisfies SessionContext)
    : undefined;

export const handle = sequence(createSessionHandle({ fallbackSession }), authGuard);
