/* oxlint-disable typescript/await-thenable, typescript/no-unsafe-type-assertion -- bun:test rejects matchers are awaitable; browser globals are replaced by minimal stubs */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { uploadFile, uploadFileMultipart } from "../client";
import type { CreateMultipartUploadResult, MultipartPart } from "../client";

interface XhrCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Blob;
}

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;

let xhrCalls: Array<XhrCall> = [];
let xhrHandler: (xhr: FakeXhr, call: XhrCall) => void = (xhr) => xhr.respond(200, {});
let fetchCalls: Array<{ url: string; init: RequestInit }> = [];
let fetchHandler: (url: string, init: RequestInit) => Response = () => new Response(null);

class FakeXhr {
  upload: { onprogress?: (event: unknown) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  status = 0;
  responseText = "";
  private responseHeaders: Record<string, string> = {};
  private call: XhrCall = { method: "", url: "", headers: {}, body: new Blob() };

  open(method: string, url: string): void {
    this.call.method = method;
    this.call.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    this.call.headers[name] = value;
  }

  getResponseHeader(name: string): string | null {
    return this.responseHeaders[name.toLowerCase()] ?? null;
  }

  send(body: Blob): void {
    this.call.body = body;
    xhrCalls.push(this.call);
    queueMicrotask(() => xhrHandler(this, this.call));
  }

  abort(): void {
    this.onabort?.();
  }

  progress(loaded: number): void {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total: this.call.body.size });
  }

  respond(status: number, headers: Record<string, string>, text = ""): void {
    this.status = status;
    this.responseText = text;
    this.responseHeaders = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
    );
    this.onload?.();
  }
}

beforeEach(() => {
  xhrCalls = [];
  fetchCalls = [];
  xhrHandler = (xhr) => xhr.respond(200, { ETag: '"etag"' });
  fetchHandler = () => new Response(null, { status: 200, headers: { ETag: '"etag"' } });
  globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
  globalThis.fetch = ((url: string, init: RequestInit) => {
    fetchCalls.push({ url, init });
    return Promise.resolve(fetchHandler(url, init));
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
});

describe("uploadFile", () => {
  const uploadRequest = {
    url: "https://bucket.example/key",
    httpMethod: "PUT" as const,
    headers: { "Content-Type": "image/png", "Content-Disposition": 'inline; filename="a.png"' },
  };

  it("sends exactly the given headers with fetch when no progress callback is given", async () => {
    await uploadFile({ file: new Blob(["abc"]), uploadRequest });

    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]?.url).toBe(uploadRequest.url);
    expect(fetchCalls[0]?.init.method).toBe("PUT");
    expect(fetchCalls[0]?.init.headers).toEqual(uploadRequest.headers);
  });

  it("uses XMLHttpRequest and reports progress when onProgress is given", async () => {
    const progress: Array<{ loaded: number; total: number }> = [];
    xhrHandler = (xhr) => {
      xhr.progress(1);
      xhr.progress(3);
      xhr.respond(200, {});
    };

    await uploadFile({
      file: new Blob(["abc"]),
      uploadRequest,
      onProgress: (value) => progress.push(value),
    });

    expect(fetchCalls).toHaveLength(0);
    expect(xhrCalls[0]?.headers).toEqual(uploadRequest.headers);
    expect(xhrCalls[0]?.method).toBe("PUT");
    expect(progress).toEqual([
      { loaded: 1, total: 3 },
      { loaded: 3, total: 3 },
    ]);
  });

  it("throws with status and body on a non-2xx fetch response", async () => {
    fetchHandler = () => new Response("<Error>AccessDenied</Error>", { status: 403 });

    await expect(uploadFile({ file: new Blob(["abc"]), uploadRequest })).rejects.toThrow(
      "Upload failed with status 403: <Error>AccessDenied</Error>",
    );
  });

  it("throws with status and body on a non-2xx XHR response", async () => {
    xhrHandler = (xhr) => xhr.respond(400, {}, "bad");

    await expect(
      uploadFile({ file: new Blob(["abc"]), uploadRequest, onProgress: () => {} }),
    ).rejects.toThrow("Upload failed with status 400: bad");
  });

  it("rejects when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      uploadFile({ file: new Blob(["abc"]), uploadRequest, signal: controller.signal }),
    ).rejects.toThrow("Upload aborted");
    expect(fetchCalls).toHaveLength(0);
  });

  it("aborts an XHR upload through the signal", async () => {
    const controller = new AbortController();
    xhrHandler = () => controller.abort();

    await expect(
      uploadFile({
        file: new Blob(["abc"]),
        uploadRequest,
        onProgress: () => {},
        signal: controller.signal,
      }),
    ).rejects.toThrow("Upload aborted");
  });
});

describe("uploadFileMultipart", () => {
  const partSize = 4;
  const file = new Blob(["aaaabbbbccccdd"]);
  const partCount = 4;
  let signCalls: Array<Array<number>> = [];
  let issued = 0;

  beforeEach(() => {
    signCalls = [];
    issued = 0;
  });

  function part(partNumber: number): MultipartPart {
    issued += 1;
    return {
      partNumber,
      url: `https://bucket.example/part-${partNumber}?v=${issued}`,
      start: (partNumber - 1) * partSize,
      end: Math.min(partNumber * partSize, file.size),
    };
  }

  function signParts(partNumbers: Array<number>): Promise<Array<MultipartPart>> {
    signCalls.push(partNumbers);
    return Promise.resolve(partNumbers.map((partNumber) => part(partNumber)));
  }

  function createdUpload(initialParts = 2): CreateMultipartUploadResult {
    return {
      identifier: "id",
      uploadId: "up",
      partSizeBytes: partSize,
      partCount,
      parts: Array.from({ length: initialParts }, (_, index) => part(index + 1)),
    };
  }

  function partNumberOf(url: string): number {
    return Number(/part-(\d+)/.exec(url)?.[1]);
  }

  it("uploads all parts, slices by range, signs missing parts and sorts the result", async () => {
    xhrHandler = (xhr, call) => xhr.respond(200, { ETag: `"e${partNumberOf(call.url)}"` });

    const result = await uploadFileMultipart({
      file,
      upload: createdUpload(),
      signParts,
      concurrency: 1,
      onProgress: () => {},
    });

    expect(result).toEqual([
      { partNumber: 1, etag: '"e1"' },
      { partNumber: 2, etag: '"e2"' },
      { partNumber: 3, etag: '"e3"' },
      { partNumber: 4, etag: '"e4"' },
    ]);
    expect(signCalls).toEqual([[3, 4]]);
    const bodies = await Promise.all(xhrCalls.map((call) => call.body.text()));
    expect(bodies).toEqual(["aaaa", "bbbb", "cccc", "dd"]);
    expect(xhrCalls.every((call) => Object.keys(call.headers).length === 0)).toBe(true);
  });

  it("returns parts in order even when they finish out of order", async () => {
    xhrHandler = (xhr, call) => {
      const partNumber = partNumberOf(call.url);
      setTimeout(() => xhr.respond(200, { ETag: `"e${partNumber}"` }), (5 - partNumber) * 5);
    };

    const result = await uploadFileMultipart({
      file,
      upload: createdUpload(4),
      signParts,
      concurrency: 4,
      onProgress: () => {},
    });

    expect(result.map((entry) => entry.partNumber)).toEqual([1, 2, 3, 4]);
  });

  it("uses fetch for parts without a progress callback", async () => {
    const result = await uploadFileMultipart({ file, upload: createdUpload(), signParts });

    expect(result.map((entry) => entry.partNumber)).toEqual([1, 2, 3, 4]);
    expect(fetchCalls).toHaveLength(4);
  });

  it("requests URLs in batches of concurrency * 2 just before they are needed", async () => {
    await uploadFileMultipart({ file, upload: createdUpload(0), signParts, concurrency: 1 });

    expect(signCalls).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("aggregates progress over parts", async () => {
    const progress: Array<number> = [];
    xhrHandler = (xhr) => {
      xhr.progress(2);
      xhr.respond(200, { ETag: '"e"' });
    };

    await uploadFileMultipart({
      file,
      upload: createdUpload(),
      signParts,
      concurrency: 1,
      onProgress: (value) => {
        expect(value.total).toBe(file.size);
        progress.push(value.loaded);
      },
    });

    expect(progress).toEqual([2, 4, 6, 8, 10, 12, 14, 14]);
  });

  it("retries a failed part with a fresh URL and succeeds", async () => {
    let failedOnce = false;
    xhrHandler = (xhr, call) => {
      if (partNumberOf(call.url) === 1 && !failedOnce) {
        failedOnce = true;
        xhr.respond(500, {}, "boom");
        return;
      }
      xhr.respond(200, { ETag: '"e"' });
    };

    const result = await uploadFileMultipart({
      file,
      upload: createdUpload(),
      signParts,
      concurrency: 1,
      onProgress: () => {},
    });

    expect(result).toHaveLength(4);
    expect(signCalls[0]).toEqual([1]);
    expect(xhrCalls[0]?.url).not.toBe(xhrCalls[1]?.url);
  });

  it("fails after 3 attempts", async () => {
    xhrHandler = (xhr) => xhr.respond(500, {}, "boom");

    await expect(
      uploadFileMultipart({
        file,
        upload: createdUpload(),
        signParts,
        concurrency: 1,
        onProgress: () => {},
      }),
    ).rejects.toThrow("Part 1 failed after 3 attempts: Upload failed with status 500: boom");
    expect(xhrCalls).toHaveLength(3);
  });

  it("rejects with a CORS hint when the ETag is not readable and does not retry", async () => {
    xhrHandler = (xhr) => xhr.respond(200, {});

    await expect(
      uploadFileMultipart({
        file,
        upload: createdUpload(),
        signParts,
        concurrency: 1,
        onProgress: () => {},
      }),
    ).rejects.toThrow("ExposeHeaders");
    expect(xhrCalls).toHaveLength(1);
  });

  it("aborts all parts when the signal fires", async () => {
    const controller = new AbortController();
    xhrHandler = () => controller.abort();

    await expect(
      uploadFileMultipart({
        file,
        upload: createdUpload(),
        signParts,
        concurrency: 2,
        onProgress: () => {},
        signal: controller.signal,
      }),
    ).rejects.toThrow("Upload aborted");
    expect(xhrCalls.length).toBeLessThanOrEqual(2);
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      uploadFileMultipart({ file, upload: createdUpload(), signParts, signal: controller.signal }),
    ).rejects.toThrow("Upload aborted");
    expect(xhrCalls).toHaveLength(0);
  });
});

describe("client bundle", () => {
  it("contains no AWS SDK or node: imports", async () => {
    const result = await Bun.build({
      entrypoints: [new URL("../client.ts", import.meta.url).pathname],
      target: "browser",
    });

    expect(result.success).toBe(true);
    const output = (await Promise.all(result.outputs.map((artifact) => artifact.text()))).join(
      "\n",
    );
    expect(output).not.toContain("@aws-sdk");
    expect(output).not.toContain("node:");
  });
});
