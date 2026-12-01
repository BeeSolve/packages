import type { UploadRequest } from "../types";
import type { Progress } from "./putBlob";
import { putBlob } from "./putBlob";

export interface UploadFileProps {
  file: Blob;
  uploadRequest: UploadRequest;
  onProgress?: (progress: Progress) => void;
  signal?: AbortSignal;
}

/**
 * Uploads a blob with the single presigned PUT request from `createUpload`.
 * Sends exactly `uploadRequest.headers`. Uses `XMLHttpRequest` when `onProgress` is given, `fetch` otherwise.
 */
export async function uploadFile(props: UploadFileProps): Promise<void> {
  await putBlob({
    url: props.uploadRequest.url,
    headers: props.uploadRequest.headers,
    body: props.file,
    onProgress: props.onProgress,
    signal: props.signal,
  });
}
