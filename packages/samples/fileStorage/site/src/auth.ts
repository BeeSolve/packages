import * as v from "valibot";

const signInRequestSchema = v.object({ token: v.string() });
const signInCompleteSchema = v.object({ redirectTo: v.string() });

export function isAuthenticated(): boolean {
  return document.cookie.includes("aSID=1");
}

export async function signInRequest(emailAddress: string): Promise<string> {
  const data = await postAuth({ path: "/auth/signInRequest", body: { emailAddress } });
  return v.parse(signInRequestSchema, data).token;
}

export async function signInComplete(props: { token: string; code: string }): Promise<void> {
  const data = await postAuth({ path: "/auth/signInComplete", body: props });
  window.location.href = v.parse(signInCompleteSchema, data).redirectTo;
}

export async function signOut(): Promise<void> {
  await postAuth({ path: "/auth/signOut", body: {} });
  window.location.href = "/";
}

async function postAuth(props: { path: string; body: unknown }): Promise<unknown> {
  const response = await fetch(props.path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(props.body),
    credentials: "include",
  });
  if (!response.ok) throw new Error(`${props.path} failed with ${response.status}`);
  return response.json();
}
