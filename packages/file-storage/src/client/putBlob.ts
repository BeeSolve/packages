export interface Progress {
  loaded: number;
  total: number;
}

export interface PutBlobProps {
  url: string;
  headers: Record<string, string>;
  body: Blob;
  onProgress?: (progress: Progress) => void;
  signal?: AbortSignal;
}

export interface PutBlobResult {
  etag: string | undefined;
}

export function abortError(): Error {
  return new Error("Upload aborted");
}

export function putBlob(props: PutBlobProps): Promise<PutBlobResult> {
  if (props.signal?.aborted === true) return Promise.reject(abortError());
  if (props.onProgress != null) return putWithXhr(props);
  return putWithFetch(props);
}

async function putWithFetch(props: PutBlobProps): Promise<PutBlobResult> {
  let response: Response;
  try {
    response = await fetch(props.url, {
      method: "PUT",
      headers: props.headers,
      body: props.body,
      signal: props.signal,
    });
  } catch (error) {
    if (props.signal?.aborted === true) throw abortError();
    throw error;
  }
  if (!response.ok) throw failure(response.status, await response.text());
  return { etag: response.headers.get("ETag") ?? undefined };
}

function putWithXhr(props: PutBlobProps): Promise<PutBlobResult> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const total = props.body.size;
    const onAbortSignal = (): void => request.abort();

    const finish = (): void => props.signal?.removeEventListener("abort", onAbortSignal);

    request.open("PUT", props.url);
    for (const [name, value] of Object.entries(props.headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event): void => {
      props.onProgress?.({
        loaded: event.loaded,
        total: event.lengthComputable ? event.total : total,
      });
    };
    request.onload = (): void => {
      finish();
      if (request.status >= 200 && request.status < 300) {
        resolve({ etag: request.getResponseHeader("ETag") ?? undefined });
        return;
      }
      reject(failure(request.status, request.responseText));
    };
    request.onerror = (): void => {
      finish();
      reject(new Error("Upload failed: network error"));
    };
    request.onabort = (): void => {
      finish();
      reject(abortError());
    };
    props.signal?.addEventListener("abort", onAbortSignal, { once: true });
    request.send(props.body);
  });
}

function failure(status: number, body: string): Error {
  return new Error(`Upload failed with status ${status}: ${body}`);
}
