import { describe, expect, it } from "bun:test";

import { S3Client } from "@aws-sdk/client-s3";

import { createFileStorage } from "../index";

const mib = 1024 * 1024;
const gib = 1024 * mib;

interface Recorded {
  name: string;
  input: Record<string, unknown>;
}

function setup(overrides: Partial<Parameters<typeof createFileStorage>[0]> = {}) {
  const sent: Array<Recorded> = [];
  const s3 = new S3Client({
    region: "eu-central-1",
    credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret" },
  });
  Object.assign(s3, {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      return { UploadId: "upload-1" };
    },
  });
  const storage = createFileStorage({
    s3,
    bucketName: "bucket",
    baseUrl: "https://example.cloudfront.net",
    ...overrides,
  });
  return { sent, storage };
}

async function fails(promise: Promise<unknown>, message?: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    if (message != null) expect(String(error)).toContain(message);
    return;
  }
  throw new Error("Expected the promise to reject");
}

const base = { filename: "movie.mp4", contentType: "video/mp4" };

describe("createMultipartUpload", () => {
  it("creates the upload with content type and disposition and signs parts", async () => {
    const { sent, storage } = setup();
    const result = await storage.createMultipartUpload({ ...base, size: 20 * mib });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.name).toBe("CreateMultipartUploadCommand");
    expect(sent[0]?.input).toMatchObject({
      Bucket: "bucket",
      Key: `public/${result.identifier}`,
      ContentType: "video/mp4",
      ContentDisposition: "inline; filename=\"movie.mp4\"; filename*=UTF-8''movie.mp4",
    });
    expect(result.uploadId).toBe("upload-1");
    expect(result.partSizeBytes).toBe(8 * mib);
    expect(result.partCount).toBe(3);
    expect(result.parts.map((part) => [part.partNumber, part.start, part.end])).toEqual([
      [1, 0, 8 * mib],
      [2, 8 * mib, 16 * mib],
      [3, 16 * mib, 20 * mib],
    ]);
    const url = new URL(result.parts[1]?.url ?? "");
    expect(url.pathname).toBe(`/public/${result.identifier}`);
    expect(url.searchParams.get("partNumber")).toBe("2");
    expect(url.searchParams.get("uploadId")).toBe("upload-1");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
  });

  it("handles 1 byte and exactly one part", async () => {
    const { storage } = setup();
    const tiny = await storage.createMultipartUpload({ ...base, size: 1 });
    expect(tiny.partCount).toBe(1);
    expect(tiny.parts.map((part) => [part.start, part.end])).toEqual([[0, 1]]);
    const exact = await storage.createMultipartUpload({ ...base, size: 8 * mib });
    expect(exact.partCount).toBe(1);
    expect(exact.parts[0]?.end).toBe(8 * mib);
  });

  it("splits 5 MiB + 1 with a 5 MiB part size into two parts", async () => {
    const { storage } = setup();
    const result = await storage.createMultipartUpload({
      ...base,
      size: 5 * mib + 1,
      partSizeBytes: 5 * mib,
    });
    expect(result.partCount).toBe(2);
    expect(result.parts.map((part) => [part.start, part.end])).toEqual([
      [0, 5 * mib],
      [5 * mib, 5 * mib + 1],
    ]);
  });

  it("raises the part size so a 100 GiB file has at most 10000 parts", async () => {
    const { storage } = setup();
    const size = 100 * gib;
    const result = await storage.createMultipartUpload({ ...base, size, initialParts: 3 });
    expect(result.partSizeBytes).toBe(Math.ceil(size / 10000));
    expect(result.partCount).toBeLessThanOrEqual(10000);
    expect(result.parts).toHaveLength(3);
    const last = await storage.signUploadParts({
      identifier: result.identifier,
      access: "public",
      uploadId: result.uploadId,
      size,
      partSizeBytes: result.partSizeBytes,
      partNumbers: [result.partCount],
    });
    expect(last[0]?.end).toBe(size);
    expect(last[0]?.start).toBeLessThan(size);
    expect((last[0]?.end ?? 0) - (last[0]?.start ?? 0)).toBeLessThanOrEqual(result.partSizeBytes);
  });

  it("limits the returned URLs to initialParts and the part count", async () => {
    const { storage } = setup();
    const limited = await storage.createMultipartUpload({
      ...base,
      size: 100 * mib,
      initialParts: 2,
    });
    expect(limited.partCount).toBe(13);
    expect(limited.parts).toHaveLength(2);
    const small = await storage.createMultipartUpload({ ...base, size: 9 * mib });
    expect(small.parts).toHaveLength(2);
  });

  it("honors expiresInSeconds and the private prefix", async () => {
    const { storage } = setup();
    const result = await storage.createMultipartUpload({
      ...base,
      size: 6 * mib,
      access: "private",
      expiresInSeconds: 900,
    });
    const url = new URL(result.parts[0]?.url ?? "");
    expect(url.pathname).toBe(`/private/${result.identifier}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
  });

  it("rejects invalid input", async () => {
    const { storage } = setup();
    await fails(storage.createMultipartUpload({ ...base, size: 0 }));
    await fails(storage.createMultipartUpload({ ...base, size: 1.5 }));
    await fails(storage.createMultipartUpload({ ...base, size: 10 * mib, partSizeBytes: mib }));
    await fails(
      storage.createMultipartUpload({ ...base, size: 10 * mib, expiresInSeconds: 604801 }),
    );
    await fails(storage.createMultipartUpload({ ...base, size: 10 * mib, initialParts: 0 }));
  });

  it("enforces allowedContentTypes", async () => {
    const s3 = new S3Client({
      region: "eu-central-1",
      credentials: { accessKeyId: "a", secretAccessKey: "b" },
    });
    const storage = createFileStorage({
      s3,
      bucketName: "bucket",
      baseUrl: "https://example.cloudfront.net",
      allowedContentTypes: ["image/*"],
    });
    await fails(storage.createMultipartUpload({ ...base, size: mib }), "Content type not allowed");
  });
});

describe("signUploadParts", () => {
  it("returns the same ranges as creation for a subset", async () => {
    const { storage } = setup();
    const created = await storage.createMultipartUpload({ ...base, size: 20 * mib });
    const signed = await storage.signUploadParts({
      identifier: created.identifier,
      access: "public",
      uploadId: created.uploadId,
      size: 20 * mib,
      partSizeBytes: created.partSizeBytes,
      partNumbers: [3, 1],
      expiresInSeconds: 120,
    });
    expect(signed.map((part) => [part.partNumber, part.start, part.end])).toEqual([
      [3, 16 * mib, 20 * mib],
      [1, 0, 8 * mib],
    ]);
    expect(created.parts.map((part) => [part.start, part.end])).toEqual([
      [0, 8 * mib],
      [8 * mib, 16 * mib],
      [16 * mib, 20 * mib],
    ]);
    expect(new URL(signed[0]?.url ?? "").searchParams.get("X-Amz-Expires")).toBe("120");
  });

  it("rejects invalid part numbers, sizes and identifiers", async () => {
    const { storage } = setup();
    const created = await storage.createMultipartUpload({ ...base, size: 20 * mib });
    const valid = {
      identifier: created.identifier,
      access: "public" as const,
      uploadId: created.uploadId,
      size: 20 * mib,
      partSizeBytes: created.partSizeBytes,
      partNumbers: [1],
    };
    await fails(storage.signUploadParts({ ...valid, partNumbers: [0] }));
    await fails(storage.signUploadParts({ ...valid, partNumbers: [-1] }));
    await fails(storage.signUploadParts({ ...valid, partNumbers: [1.5] }));
    await fails(storage.signUploadParts({ ...valid, partNumbers: [4] }), "exceeds the part count");
    await fails(storage.signUploadParts({ ...valid, partNumbers: [1, 1] }));
    await fails(storage.signUploadParts({ ...valid, partNumbers: [] }));
    await fails(storage.signUploadParts({ ...valid, size: 0 }));
    await fails(storage.signUploadParts({ ...valid, partSizeBytes: mib }));
    await fails(
      storage.signUploadParts({ ...valid, size: 100 * gib, partSizeBytes: 5 * mib }),
      "exceeds the maximum",
    );
    await fails(storage.signUploadParts({ ...valid, identifier: "../x" }));
  });
});

describe("completeMultipartUpload", () => {
  it("sends sorted parts", async () => {
    const { sent, storage } = setup();
    const identifier = `${"a".repeat(43)}.mp4`;
    await storage.completeMultipartUpload({
      identifier,
      access: "private",
      uploadId: "upload-1",
      parts: [
        { partNumber: 3, etag: '"c"' },
        { partNumber: 1, etag: '"a"' },
        { partNumber: 2, etag: '"b"' },
      ],
    });
    expect(sent).toEqual([
      {
        name: "CompleteMultipartUploadCommand",
        input: {
          Bucket: "bucket",
          Key: `private/${identifier}`,
          UploadId: "upload-1",
          MultipartUpload: {
            Parts: [
              { PartNumber: 1, ETag: '"a"' },
              { PartNumber: 2, ETag: '"b"' },
              { PartNumber: 3, ETag: '"c"' },
            ],
          },
        },
      },
    ]);
  });

  it("rejects duplicate, non-positive and empty parts and bad identifiers", async () => {
    const { sent, storage } = setup();
    const identifier = `${"a".repeat(43)}.mp4`;
    const valid = { identifier, access: "public" as const, uploadId: "u" };
    await fails(
      storage.completeMultipartUpload({
        ...valid,
        parts: [
          { partNumber: 1, etag: "a" },
          { partNumber: 1, etag: "b" },
        ],
      }),
      "Duplicate part numbers",
    );
    await fails(
      storage.completeMultipartUpload({ ...valid, parts: [{ partNumber: 0, etag: "a" }] }),
    );
    await fails(storage.completeMultipartUpload({ ...valid, parts: [] }));
    await fails(
      storage.completeMultipartUpload({
        ...valid,
        identifier: "../x",
        parts: [{ partNumber: 1, etag: "a" }],
      }),
      "Invalid identifier",
    );
    expect(sent).toHaveLength(0);
  });
});

describe("abortMultipartUpload", () => {
  it("sends AbortMultipartUpload for the key", async () => {
    const { sent, storage } = setup();
    const identifier = `${"a".repeat(43)}.mp4`;
    await storage.abortMultipartUpload({ identifier, access: "public", uploadId: "upload-1" });
    expect(sent).toEqual([
      {
        name: "AbortMultipartUploadCommand",
        input: { Bucket: "bucket", Key: `public/${identifier}`, UploadId: "upload-1" },
      },
    ]);
  });

  it("rejects a bad identifier", async () => {
    const { storage } = setup();
    await fails(
      storage.abortMultipartUpload({ identifier: "../x", access: "public", uploadId: "u" }),
      "Invalid identifier",
    );
  });
});

describe("multipart upload with malwareScan", () => {
  it("creates, signs, completes and aborts on the quarantine key", async () => {
    const { sent, storage } = setup({ malwareScan: true });
    const created = await storage.createMultipartUpload({
      ...base,
      access: "private",
      size: 20 * mib,
    });
    const key = `quarantine/private/${created.identifier}`;
    expect(sent[0]?.input).toMatchObject({ Bucket: "bucket", Key: key });
    expect(new URL(created.parts[0]?.url ?? "").pathname).toBe(`/${key}`);

    const later = await storage.signUploadParts({
      identifier: created.identifier,
      access: "private",
      uploadId: created.uploadId,
      size: 20 * mib,
      partSizeBytes: created.partSizeBytes,
      partNumbers: [3],
    });
    expect(new URL(later[0]?.url ?? "").pathname).toBe(`/${key}`);

    await storage.completeMultipartUpload({
      identifier: created.identifier,
      access: "private",
      uploadId: created.uploadId,
      parts: [{ partNumber: 1, etag: '"a"' }],
    });
    await storage.abortMultipartUpload({
      identifier: created.identifier,
      access: "private",
      uploadId: created.uploadId,
    });
    expect(sent.slice(1).map((command) => [command.name, command.input.Key])).toEqual([
      ["CompleteMultipartUploadCommand", key],
      ["AbortMultipartUploadCommand", key],
    ]);
  });
});
