import {
  DASHBOARD_REQUESTS_BUCKET,
  DASHBOARD_REVERSE_INDEX,
  DASHBOARD_TABLE_NAME,
} from "$app/env/private";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { AuthClient } from "@beesolve/auth-service/sdk";
import { createSessionHandle, type SessionContext } from "@beesolve/auth-service/sveltekit";
import { Setup } from "@beesolve/dashboard-kit/server/setup.ts";
import { Users } from "@beesolve/dashboard-kit/server/users.ts";
import { Email } from "@beesolve/email-service/sdk";
import { redirect } from "@sveltejs/kit";
import { sequence, type Handle } from "@sveltejs/kit/hooks";

import { Messages } from "#lib/server/messages.js";
import { Recipients } from "#lib/server/recipients.js";
import { Requests } from "#lib/server/requests.js";
import { GlobalStats } from "#lib/server/stats.js";

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient(), {
  marshallOptions: {
    removeUndefinedValues: true,
    convertEmptyValues: false,
  },
});

const messages = new Messages({
  dynamo,
  tableName: DASHBOARD_TABLE_NAME,
  reverseIndexName: DASHBOARD_REVERSE_INDEX,
});
const globalStats = new GlobalStats({ dynamo, tableName: DASHBOARD_TABLE_NAME });
const recipients = new Recipients({
  dynamo,
  tableName: DASHBOARD_TABLE_NAME,
  reverseIndexName: DASHBOARD_REVERSE_INDEX,
});
const users = new Users({
  dynamo,
  tableName: DASHBOARD_TABLE_NAME,
  reverseIndexName: DASHBOARD_REVERSE_INDEX,
});
const setup = new Setup({ dynamo, tableName: DASHBOARD_TABLE_NAME });
const authClient = new AuthClient();
const email = new Email();
const requests = new Requests({
  s3: new S3Client(),
  bucketName: DASHBOARD_REQUESTS_BUCKET,
});

const publicPaths = new Set(["/sign-in", "/sign-in/verify", "/setup"]);

const authGuard: Handle = async ({ event, resolve }) => {
  event.locals.brand = "Email Dashboard";
  event.locals.services = {
    messages,
    globalStats,
    recipients,
    users,
    setup,
    authClient,
    email,
    requests,
  };

  const isPublic = publicPaths.has(event.url.pathname);

  if (event.locals.session.type !== "valid" && !isPublic) {
    redirect(303, "/sign-in");
  }

  if (event.locals.session.type === "valid" && !isPublic) {
    try {
      const user = await users.getByEmail({ email: event.locals.session.validSession.userId });
      event.locals.user = { email: user.email, type: user.type };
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
// so the downstream `users.getByEmail` lookup resolves against the real table
// and you get that user's role. Ignored entirely when running in Lambda.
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
