# How to: Write a Custom Authorizer

`createRealtimeAuthorizerHandler` owns everything IoT-specific: policy building (chunked into up to 10 documents of 2048 characters), id validation and clamping of refresh and disconnect times. Your function only answers who the caller is, which extra groups they get and until when.

## Steps

### 1. Write the handler

This example verifies a JWT from a cookie with the `jose` package.

```ts
import { createRealtimeAuthorizerHandler } from "@beesolve/realtime-server/authorizer";
import { jwtVerify } from "jose";

const secret = new TextEncoder().encode(process.env.JWT_SECRET);

export const handler = createRealtimeAuthorizerHandler(async ({ headers }) => {
  const token = readCookie(headers.get("cookie"), "token");
  if (token == null) return { type: "deny", reason: "no token" };
  try {
    const { payload } = await jwtVerify(token, secret);
    if (payload.sub == null) return { type: "deny", reason: "no subject" };
    return {
      type: "allow",
      userId: payload.sub,
      groups: Array.isArray(payload.teams) ? payload.teams.map(String) : [],
      expiresAt: payload.exp == null ? undefined : new Date(payload.exp * 1000),
    };
  } catch {
    return { type: "deny", reason: "invalid token" };
  }
});

function readCookie(header: string | null, name: string): string | undefined {
  return header
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)?.[1];
}
```

The request has `headers` (a `Headers`), `query` (a `URLSearchParams`) and `clientId`. The cookie arrives in the `cookie` header because the construct forwards the cookies you list.

### 2. Wire it to the construct

```ts
const authorizerFunction = new NodejsFunction(this, "RealtimeAuthorizer", {
  entry: "authorizer.ts",
  environment: { JWT_SECRET: secret },
});

const realtime = new Realtime(this, "Realtime", {
  scope: "myapp-dev",
  authorizer: { handler: authorizerFunction, cookies: ["token"] },
});
```

## Behavior

- `userId` and every group must match `[A-Za-z0-9_-]{1,128}`. Otherwise the connection is denied.
- The connection receives the user's own group (`userId`), the broadcast group and your extra groups.
- The connection closes at the earlier of `expiresAt` and the construct's `maxConnectionDuration`, clamped to 5 minutes to 24 hours.
- A thrown error, a deny result, or too many groups for the policy limit denies the connection. Denies are logged as `realtime-authorizer-deny`.
- The handler reads `BEESOLVE_REALTIME_SCOPE`, `BEESOLVE_REALTIME_REFRESH_SECONDS` and `BEESOLVE_REALTIME_MAX_CONNECTION_SECONDS` when it is created. `Realtime` sets them.
- Do not rotate or write sessions here. IoT refreshes re-run the authorizer with the original handshake headers and cannot deliver `Set-Cookie`.

## See Also

- [Getting Started](./getting-started.md)
- [Limits](./limits.md)
