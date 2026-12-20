import "@beesolve/dashboard-kit/graffiti";
import { UnauthorizedError } from "./api.ts";
import { isAuthenticated, signInComplete, signInRequest, signOut } from "./auth.ts";
import { element } from "./dom.ts";
import { createGallery } from "./gallery.ts";
import { createUploader } from "./uploader.ts";

const root = document.getElementById("app");
if (root == null) throw new Error("Missing #app element");

if (isAuthenticated()) {
  showApp(root);
} else {
  showSignIn(root);
}

function showSignIn(container: HTMLElement): void {
  const email = element("input", {
    type: "email",
    id: "email",
    required: "",
    autocomplete: "email",
  });
  const code = element("input", {
    type: "text",
    id: "code",
    inputmode: "numeric",
    required: "",
    maxlength: "6",
  });
  const message = element("p", { id: "message", class: "text-muted" });
  const codeStep = element(
    "form",
    { class: "stack", hidden: "" },
    element(
      "label",
      {},
      "Verification code (read it from the DevCodes table or the AuthCodes log group)",
      code,
    ),
    element("button", { type: "submit" }, "Verify"),
  );
  const emailStep = element(
    "form",
    { class: "stack" },
    element("label", {}, "Email address", email),
    element("button", { type: "submit" }, "Send code"),
  );
  let token = "";

  const requestCode = async (): Promise<void> => {
    try {
      token = await signInRequest(email.value);
    } catch {
      message.textContent = "Something went wrong. Please try again.";
      return;
    }
    emailStep.hidden = true;
    codeStep.hidden = false;
  };
  emailStep.addEventListener("submit", (event) => {
    event.preventDefault();
    void requestCode();
  });
  codeStep.addEventListener("submit", (event) => {
    event.preventDefault();
    void signInComplete({ token, code: code.value }).catch(() => {
      message.textContent = "Invalid code. Please try again.";
    });
  });

  container.replaceChildren(element("h1", {}, "File storage"), emailStep, codeStep, message);
}

function showApp(container: HTMLElement): void {
  const gallery = createGallery();
  const uploader = createUploader({ onConfirmed: () => void refresh() });
  const signOutButton = element("button", { type: "button", class: "ghost" }, "Sign out");
  signOutButton.addEventListener("click", () => void signOut());

  container.replaceChildren(
    element("h1", {}, "File storage"),
    signOutButton,
    uploader,
    gallery.element,
  );
  void refresh();

  async function refresh(): Promise<void> {
    try {
      await gallery.refresh();
    } catch (error) {
      if (error instanceof UnauthorizedError) showSignIn(container);
    }
  }
}
