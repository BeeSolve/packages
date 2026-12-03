import type {
  CreateMultipartUploadResult,
  MultipartPart,
  UploadRequest,
} from "@beesolve/file-storage/client";

export type Access = "public" | "private";

export interface FileSummary {
  identifier: string;
  access: Access;
  filename: string;
  contentType: string;
  size: number;
  status: "pending" | "uploaded";
  createdAt: string;
  width?: number;
  height?: number;
  optimizable: boolean;
}

export type CreatedUpload =
  | { mode: "single"; identifier: string; uploadRequest: UploadRequest }
  | { mode: "multipart"; identifier: string; upload: CreateMultipartUploadResult };

export interface FileUrl {
  url: string;
  expiresAt: string | null;
}

export class UnauthorizedError extends Error {}

export function createUpload(props: {
  filename: string;
  contentType: string;
  size: number;
  access: Access;
}): Promise<CreatedUpload> {
  return call("/api/uploads", { method: "POST", body: props });
}

export async function signParts(props: {
  identifier: string;
  partNumbers: Array<number>;
}): Promise<Array<MultipartPart>> {
  const result = await call<{ parts: Array<MultipartPart> }>(
    `/api/uploads/${props.identifier}/parts`,
    { method: "POST", body: { partNumbers: props.partNumbers } },
  );
  return result.parts;
}

export async function completeUpload(props: {
  identifier: string;
  parts: Array<{ partNumber: number; etag: string }>;
}): Promise<void> {
  await call(`/api/uploads/${props.identifier}/complete`, {
    method: "POST",
    body: { parts: props.parts },
  });
}

export async function listFiles(): Promise<Array<FileSummary>> {
  const result = await call<{ files: Array<FileSummary> }>("/api/files");
  return result.files;
}

export function getFileUrl(props: {
  identifier: string;
  width?: number;
  crop?: { x: number; y: number; width: number; height: number };
}): Promise<FileUrl> {
  const query = new URLSearchParams();
  if (props.width != null) query.set("w", String(props.width));
  if (props.crop != null) {
    const { x, y, width, height } = props.crop;
    query.set("crop", `${x},${y},${width},${height}`);
  }
  const suffix = query.size === 0 ? "" : `?${query.toString()}`;
  return call(`/api/files/${props.identifier}${suffix}`);
}

export async function getDownloadUrl(identifier: string): Promise<string> {
  const result = await call<{ url: string }>(`/api/files/${identifier}/download`);
  return result.url;
}

export async function getStatus(identifier: string): Promise<FileSummary["status"]> {
  const result = await call<{ status: FileSummary["status"] }>(`/api/files/${identifier}/status`);
  return result.status;
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(path, {
    method: init.method ?? "GET",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: init.body == null ? undefined : JSON.stringify(init.body),
    credentials: "include",
  });
  if (response.status === 401 || response.status === 403) throw new UnauthorizedError();
  if (!response.ok) throw new Error(`${path} failed with ${response.status}`);
  return (await response.json()) as T;
}
