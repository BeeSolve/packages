import type { CreateMultipartUploadResult, MultipartPart } from "../types";
import type { Progress } from "./putBlob";
import { abortError, putBlob } from "./putBlob";

export interface UploadFileMultipartProps {
  file: Blob;
  upload: CreateMultipartUploadResult;
  signParts: (partNumbers: Array<number>) => Promise<Array<MultipartPart>>;
  /** @default 4 */
  concurrency?: number;
  onProgress?: (progress: Progress) => void;
  signal?: AbortSignal;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

const maxAttempts = 3;

/**
 * Uploads a blob in parts to the presigned URLs of `createMultipartUpload`.
 * URLs for parts beyond `upload.parts` are requested through `signParts` in batches of
 * `concurrency * 2`, and a retry requests a fresh URL. Returns the parts sorted by part number,
 * ready for `completeMultipartUpload`.
 */
export async function uploadFileMultipart(
  props: UploadFileMultipartProps,
): Promise<Array<UploadedPart>> {
  const concurrency = Math.max(1, props.concurrency ?? 4);
  const batchSize = concurrency * 2;
  const controller = new AbortController();
  const onExternalAbort = (): void => controller.abort();
  if (props.signal?.aborted === true) throw abortError();
  props.signal?.addEventListener("abort", onExternalAbort, { once: true });

  const urls: Record<number, MultipartPart> = {};
  for (const part of props.upload.parts) urls[part.partNumber] = part;

  const loadedByPart: Record<number, number> = {};
  const results: Array<UploadedPart> = [];
  let nextPartNumber = 1;
  let signing: Promise<void> | undefined;

  const reportProgress = (): void => {
    if (props.onProgress == null) return;
    const loaded = Object.values(loadedByPart).reduce((sum, value) => sum + value, 0);
    props.onProgress({ loaded, total: props.file.size });
  };

  const requestUrls = async (partNumbers: Array<number>): Promise<void> => {
    const signed = await props.signParts(partNumbers);
    for (const part of signed) urls[part.partNumber] = part;
  };

  const ensureUrl = async (partNumber: number, fresh: boolean): Promise<MultipartPart> => {
    if (fresh) delete urls[partNumber];
    while (urls[partNumber] == null) {
      if (controller.signal.aborted) throw abortError();
      if (signing != null) {
        await signing;
        continue;
      }
      const batch: Array<number> = [partNumber];
      for (
        let candidate = partNumber + 1;
        !fresh && candidate <= props.upload.partCount && batch.length < batchSize;
        candidate++
      ) {
        if (urls[candidate] == null) batch.push(candidate);
      }
      const request = requestUrls(batch);
      signing = request.finally(() => {
        signing = undefined;
      });
      await signing;
      if (urls[partNumber] == null) {
        throw new Error(`signParts did not return a URL for part ${partNumber}`);
      }
    }
    return urls[partNumber];
  };

  const uploadPart = async (partNumber: number): Promise<UploadedPart> => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const part = await ensureUrl(partNumber, attempt > 1);
      loadedByPart[partNumber] = 0;
      let etag: string | undefined;
      try {
        const result = await putBlob({
          url: part.url,
          headers: {},
          body: props.file.slice(part.start, part.end),
          onProgress:
            props.onProgress == null
              ? undefined
              : (progress) => {
                  loadedByPart[partNumber] = progress.loaded;
                  reportProgress();
                },
          signal: controller.signal,
        });
        etag = result.etag;
      } catch (error) {
        if (controller.signal.aborted) throw abortError();
        lastError = error;
        loadedByPart[partNumber] = 0;
        reportProgress();
        continue;
      }
      if (etag == null) {
        throw new Error(
          `The response for part ${partNumber} has no readable ETag header. Add "ETag" to the ExposeHeaders of the bucket CORS configuration.`,
        );
      }
      loadedByPart[partNumber] = part.end - part.start;
      reportProgress();
      return { partNumber, etag };
    }
    const reason = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`Part ${partNumber} failed after ${maxAttempts} attempts: ${reason}`);
  };

  const worker = async (): Promise<void> => {
    while (nextPartNumber <= props.upload.partCount) {
      if (controller.signal.aborted) throw abortError();
      const partNumber = nextPartNumber++;
      results.push(await uploadPart(partNumber));
    }
  };

  try {
    const workers = Array.from({ length: Math.min(concurrency, props.upload.partCount) }, () =>
      worker().catch((error: unknown) => {
        controller.abort();
        throw error;
      }),
    );
    const settled = await Promise.allSettled(workers);
    const abortMessage = abortError().message;
    const failures: Array<unknown> = [];
    for (const outcome of settled) {
      if (outcome.status === "rejected") failures.push(outcome.reason);
    }
    const first =
      failures.find((failure) => !(failure instanceof Error) || failure.message !== abortMessage) ??
      failures[0];
    if (first != null)
      throw first instanceof Error ? first : new Error("Upload failed", { cause: first });
  } finally {
    props.signal?.removeEventListener("abort", onExternalAbort);
  }

  return results.sort((left, right) => left.partNumber - right.partNumber);
}
