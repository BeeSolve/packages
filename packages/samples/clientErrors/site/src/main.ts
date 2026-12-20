import { reportClientErrors } from "@beesolve/client-errors";

reportClientErrors({ release: "sample" });

const app = document.getElementById("app");
if (app == null) throw new Error("Missing #app element");

if (document.cookie.includes("aSID=1")) {
  renderThrowButton(app);
} else {
  renderSignIn(app);
}

function renderThrowButton(root: HTMLElement): void {
  root.innerHTML = `<h1>Client errors</h1><button type="button">Throw an error</button>`;
  root.querySelector("button")?.addEventListener("click", () => {
    throw new Error(`Sample error ${new Date().toISOString()}`);
  });
}

function renderSignIn(root: HTMLElement): void {
  root.innerHTML = `<h1>Sign in</h1>
    <form><input name="email" type="email" required placeholder="Email" /><button>Send code</button></form>`;
  const form = root.querySelector("form");
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void requestCode(root, String(new FormData(form).get("email")));
  });
}

async function requestCode(root: HTMLElement, emailAddress: string): Promise<void> {
  const { token } = await postAuth("/auth/signInRequest", { emailAddress });
  root.innerHTML = `<h1>Enter code</h1><p>The code is in the CloudWatch logs of the sample's Consumer Lambda.</p>
    <form><input name="code" required /><button>Sign in</button></form>`;
  const form = root.querySelector("form");
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void completeSignIn({ token, code: String(new FormData(form).get("code")) });
  });
}

async function completeSignIn(body: { token: string; code: string }): Promise<void> {
  const { redirectTo } = await postAuth("/auth/signInComplete", body);
  window.location.href = redirectTo;
}

async function postAuth(path: string, body: unknown): Promise<Record<string, string>> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
  });
  if (!response.ok) throw new Error(`${path} failed with ${response.status}`);
  return response.json();
}
