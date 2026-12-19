/**
 * Appends `Set-Cookie` headers for the session.
 *
 * Sets two cookies per session entry:
 * - `__Host-SID` — the actual session token. `HttpOnly` so JavaScript cannot read it.
 * - `aSID` — a JavaScript-readable companion cookie (`1` = active, `0` = cleared).
 *   SPAs use this to detect auth state client-side without exposing the session token.
 *   It is a UI hint only — actual session enforcement happens server-side.
 *
 * When `deviceId` is given, also sets `__Host-DID`, the long-lived device recognition
 * cookie used for new device login detection.
 */
export function addSetCookies(props: {
  headers: Headers;
  cookies: Array<{
    sid: string;
    maxAge: number;
  }>;
  deviceId?: { token: string; maxAge: number } | undefined;
}): Headers {
  for (const { sid, maxAge } of props.cookies) {
    [
      `__Host-SID=${sid}; HttpOnly; Max-Age=${maxAge}; SameSite=Strict; Secure; Path=/`,
      `aSID=${maxAge > 0 ? 1 : 0}; Max-Age=${maxAge}; SameSite=Strict; Secure; Path=/`,
    ].forEach((value) => props.headers.append("Set-Cookie", value));
  }

  if (props.deviceId != null) {
    props.headers.append(
      "Set-Cookie",
      `__Host-DID=${props.deviceId.token}; HttpOnly; Max-Age=${props.deviceId.maxAge}; SameSite=Lax; Secure; Path=/`,
    );
  }

  return props.headers;
}

export function parseDeviceId(cookieHeader: string | null | undefined): string | null {
  return parseCookie(cookieHeader, "__Host-DID");
}

export function parseSid(cookieHeader: string | null | undefined): string | null {
  return parseCookie(cookieHeader, "__Host-SID");
}

const cookieName = "__Host-DataToken";
// oxlint-disable-next-line beesolve/prefer-props-object
export function toDataTokenCookie(token: string, maxAge: number = 900) {
  return `${cookieName}=${token}; HttpOnly; Max-Age=${maxAge}; SameSite=Strict; Secure; Path=/`;
}

export function parseDataTokenCookie(cookieHeader: string | null | undefined): string | null {
  return parseCookie(cookieHeader, cookieName);
}

function parseCookie(cookieHeader: string | null | undefined, name: string): string | null {
  if (cookieHeader == null) return null;

  for (const item of cookieHeader.split(";")) {
    const separator = item.indexOf("=");
    if (separator === -1) continue;
    if (item.slice(0, separator).trim() === name) return item.slice(separator + 1).trim();
  }

  return null;
}
