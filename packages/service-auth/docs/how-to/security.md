# Security Notes

Behaviors that are design choices, and options that harden a deployment.

## The authorizer allows invalid sessions

The API Gateway authorizer (`AuthGateway`) always returns an IAM `Allow` policy, even when the session is missing, invalid or expired. The result is passed to the backend in `context.session` so the app can redirect to sign-in. Consequences:

- Every backend behind the authorizer MUST check `context.session.type === "valid"` before doing anything. A handler that skips the check is open to anyone.
- With `authorizerCache` set, the authorizer result (including `valid`) is reused for the cache TTL. A session revoked by sign-out, `deleteAllSessions` or rotation keeps working until the cached entry expires.
- For sensitive APIs use `authorizerCache: "disabled"` or a short `Duration`. `"relaxed"` (1h) is not appropriate for them.

The policy resource is limited to `<stage>/*` of the same API.

## Sign-in code strength

Email sign-in uses a 6-digit code (`otpExpiry`, 10 minutes by default). Each code token allows 3 attempts. Requests are throttled per email address (`resendCooldown`), not per client, so an attacker can keep a victim's address in the cooldown window.

- The attacker must request the token themselves, so the chance of guessing one code is about 3 in 1,000,000.
- Add a per-IP limit in front of `/auth/*` with the `waf` prop (default 100 requests per 5 minutes per IP, see [WAF](./waf.md)). Lower it for high-risk apps.

## Passkey user verification

`passkeyAuthOptions` requests `userVerification: "preferred"` and `passkeyAuthComplete` checks the user-present flag only. The user-verified (UV) flag is not enforced at sign-in, so an authenticator that skips PIN/biometric still signs the user in. Registration requires UV.

## `redirectTo` handling

`redirectTo` on `signInComplete`, `passkeyAuthComplete`, `signOut` and `endImpersonation` must be a same-origin path. It is not URL-decoded before the check. Values that start with `//`, contain a backslash, a tab, newline or any other control character, or do not start with `/` are rejected with `400`. The accepted value is used verbatim as the `Location` header.

## Hashing session ids at rest

By default the raw session id (the `__Host-SID` cookie value) is the DynamoDB partition key, so anyone who can read the sessions table can use live sessions. Set `hashSessionIds: true` to store `sha256(sessionId)` (base64url) instead. The cookie keeps the raw id.

```ts
new AuthGateway(this, "Auth", {
  stage: "prod",
  frontendUri: "https://app.example.com",
  allowSignUp: false,
  hashSessionIds: true,
});
```

- The flag is wired to every Lambda that touches the sessions table, including those granted through `grantSessionAccess`, `grantSessionVerifyAccess` and `createRealtimeAuthorizer`.
- Changing it invalidates all existing sessions (users sign in again).
- The SDK `sessionList` result then contains hashed ids. `deleteAllSessions` `exceptSessionId` accepts either the raw id or an id from that list.
- When using `Sessions` directly, pass `hashIds: true`.

## Request origin

State-changing endpoints are POST-only and the session cookie is `SameSite=Strict`. By default the package does not check the `Origin` header, because the deployment can legitimately be reached from several origins (for example locale domains, see `requestOrigin` in [Consuming Events](./consuming-events.md)).

Set `allowedOrigins` to opt in to a check. A POST whose `Origin` header is present and not in the list is rejected with `403`. Requests without an `Origin` header are not affected.

```ts
new AuthGateway(this, "Auth", {
  stage: "prod",
  frontendUri: "https://app.example.com",
  allowSignUp: false,
  allowedOrigins: ["https://app.example.com", "https://fr.example.com"],
});
```

The list is passed to the auth Lambda as the comma-separated `ALLOWED_ORIGINS` environment variable. Each entry must match the browser's `Origin` exactly (scheme, host, port, no trailing slash).
