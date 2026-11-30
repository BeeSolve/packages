import { createRealtimeAuthorizerHandler } from "@beesolve/realtime-server/authorizer";

import { SessionAuthorizer } from "./sessionAuthorizer.ts";

const sessionAuthorizer = new SessionAuthorizer();

export const handler = createRealtimeAuthorizerHandler(async (request) => {
  const result = await sessionAuthorizer.verify({ cookieHeader: request.headers.get("cookie") });

  if (result.type === "invalid") return { type: "deny", reason: result.error };
  if (result.type === "expired") return { type: "deny", reason: "Session expired." };

  return {
    type: "allow",
    userId: result.validSession.userId,
    expiresAt: new Date(result.validSession.expiresAt),
  };
});
