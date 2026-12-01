import { uploadFile, uploadFileMultipart } from "@beesolve/file-storage/client";
import type { Progress } from "@beesolve/file-storage/client";

import { completeUpload, createUpload, getStatus, signParts } from "./api.ts";
import type { Access } from "./api.ts";
import { element } from "./dom.ts";

const statusPollIntervalMs = 1000;
const statusPollAttempts = 30;

export function createUploader(props: { onConfirmed: () => void }): HTMLElement {
  const fileInput = element("input", { type: "file", id: "file", required: "" });
  const accessSelect = element(
    "select",
    { id: "access" },
    element("option", { value: "public" }, "public"),
    element("option", { value: "private" }, "private"),
  );
  const submit = element("button", { type: "submit", id: "upload" }, "Upload");
  const uploads = element("div", { id: "uploads", class: "stack" });
  const form = element(
    "form",
    { class: "stack" },
    element("label", {}, "File", fileInput),
    element("label", {}, "Access", accessSelect),
    submit,
  );

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const file = fileInput.files?.[0];
    if (file == null) return;
    const access = accessSelect.value === "private" ? "private" : "public";
    void runUpload({ file, access, uploads, onConfirmed: props.onConfirmed });
  });

  return element("section", { class: "stack" }, element("h2", {}, "Upload"), form, uploads);
}

interface RunUploadProps {
  file: File;
  access: Access;
  uploads: HTMLElement;
  onConfirmed: () => void;
}

async function runUpload(props: RunUploadProps): Promise<void> {
  const progress = element("progress", { max: "100", value: "0" });
  const state = element("span", { class: "state" }, "starting");
  const row = element(
    "div",
    { class: "card upload", "data-filename": props.file.name },
    element("strong", {}, props.file.name),
    element("span", { class: "tag" }, props.access),
    progress,
    state,
  );
  props.uploads.prepend(row);

  const onProgress = (value: Progress): void => {
    progress.value = Math.round((value.loaded / value.total) * 100);
    state.textContent = `uploading ${progress.value}%`;
  };

  try {
    const identifier = await transfer({ file: props.file, access: props.access, onProgress });
    row.setAttribute("data-identifier", identifier);
    progress.value = 100;
    state.textContent = "uploaded, waiting for confirmation";
    const confirmed = await waitForConfirmation(identifier);
    state.textContent = confirmed ? "uploaded and confirmed" : "uploaded, not confirmed yet";
    if (confirmed) props.onConfirmed();
  } catch (error) {
    state.textContent = `failed: ${error instanceof Error ? error.message : String(error)}`;
  }
}

async function transfer(props: {
  file: File;
  access: Access;
  onProgress: (progress: Progress) => void;
}): Promise<string> {
  const created = await createUpload({
    filename: props.file.name,
    contentType: props.file.type === "" ? "application/octet-stream" : props.file.type,
    size: props.file.size,
    access: props.access,
  });

  if (created.mode === "single") {
    await uploadFile({
      file: props.file,
      uploadRequest: created.uploadRequest,
      onProgress: props.onProgress,
    });
    return created.identifier;
  }

  const parts = await uploadFileMultipart({
    file: props.file,
    upload: created.upload,
    signParts: (partNumbers) => signParts({ identifier: created.identifier, partNumbers }),
    onProgress: props.onProgress,
  });
  await completeUpload({ identifier: created.identifier, parts });
  return created.identifier;
}

async function waitForConfirmation(identifier: string): Promise<boolean> {
  for (let attempt = 0; attempt < statusPollAttempts; attempt++) {
    if ((await getStatus(identifier)) === "uploaded") return true;
    await new Promise((resolve) => setTimeout(resolve, statusPollIntervalMs));
  }
  return false;
}
