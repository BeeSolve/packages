import { describe, expect, it } from "bun:test";

import { S3Client } from "@aws-sdk/client-s3";

import { createFileStorage } from "../index";

const s3 = new S3Client({
  region: "eu-central-1",
  credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret" },
});

function storage(overrides: Partial<Parameters<typeof createFileStorage>[0]> = {}) {
  return createFileStorage({
    s3,
    bucketName: "bucket",
    baseUrl: "https://example.cloudfront.net",
    ...overrides,
  });
}

describe("createUpload", () => {
  it("defaults to public access, signs content type and disposition, derives expiry", async () => {
    const { identifier, uploadRequest } = await storage().createUpload({
      filename: "cat.png",
      contentType: "image/png",
    });
    const url = new URL(uploadRequest.url);
    expect(url.pathname).toBe(`/public/${identifier}`);
    expect(url.hostname).toBe("bucket.s3.eu-central-1.amazonaws.com");
    expect(uploadRequest.httpMethod).toBe("PUT");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual([
      "content-disposition",
      "content-type",
      "host",
    ]);
    expect(uploadRequest.headers).toEqual({
      "Content-Type": "image/png",
      "Content-Disposition": "inline; filename=\"cat.png\"; filename*=UTF-8''cat.png",
    });
  });

  it("uses the private prefix", async () => {
    const { identifier, uploadRequest } = await storage().createUpload({
      filename: "a.pdf",
      contentType: "application/pdf",
      access: "private",
    });
    expect(new URL(uploadRequest.url).pathname).toBe(`/private/${identifier}`);
  });

  it("uses custom prefixes", async () => {
    const { identifier, uploadRequest } = await storage({
      prefixes: { public: "pub", private: "priv" },
    }).createUpload({ filename: "a.png", contentType: "image/png" });
    expect(new URL(uploadRequest.url).pathname).toBe(`/pub/${identifier}`);
  });

  it("signs content-length and uses a 60 second expiry for a small known size", async () => {
    const { uploadRequest } = await storage().createUpload({
      filename: "a.png",
      contentType: "image/png",
      size: 1234,
    });
    const url = new URL(uploadRequest.url);
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual([
      "content-disposition",
      "content-length",
      "content-type",
      "host",
    ]);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("60");
  });

  it("derives the expiry from a large size and honors an explicit value", async () => {
    const large = await storage().createUpload({
      filename: "a.mp4",
      contentType: "video/mp4",
      size: 1000 * 1024 * 1024,
    });
    expect(new URL(large.uploadRequest.url).searchParams.get("X-Amz-Expires")).toBe("1000");
    const explicit = await storage().createUpload({
      filename: "a.mp4",
      contentType: "video/mp4",
      size: 1000 * 1024 * 1024,
      expiresInSeconds: 5000,
    });
    expect(new URL(explicit.uploadRequest.url).searchParams.get("X-Amz-Expires")).toBe("5000");
  });

  it("stores html and svg as attachment and png as inline", async () => {
    const html = await storage().createUpload({ filename: "a.html", contentType: "text/html" });
    const svg = await storage().createUpload({ filename: "a.svg", contentType: "image/svg+xml" });
    const png = await storage().createUpload({ filename: "a.png", contentType: "image/png" });
    expect(html.uploadRequest.headers["Content-Disposition"]).toStartWith("attachment;");
    expect(svg.uploadRequest.headers["Content-Disposition"]).toStartWith("attachment;");
    expect(png.uploadRequest.headers["Content-Disposition"]).toStartWith("inline;");
  });

  it("honors a custom inline list", async () => {
    const result = await storage({ inlineContentTypes: ["text/*"] }).createUpload({
      filename: "a.txt",
      contentType: "text/plain",
    });
    expect(result.uploadRequest.headers["Content-Disposition"]).toStartWith("inline;");
  });

  it("neutralizes hostile filenames in the header", async () => {
    const { uploadRequest } = await storage().createUpload({
      filename: 'a"\r\n../b\\ü.png',
      contentType: "image/png",
    });
    const disposition = uploadRequest.headers["Content-Disposition"];
    expect(disposition).toMatch(/^[\x20-\x7e]+$/);
    expect(disposition).not.toContain("/");
    expect(disposition?.match(/"/g)).toHaveLength(2);
  });

  it("normalizes the content type", async () => {
    const { identifier, uploadRequest } = await storage().createUpload({
      filename: "a",
      contentType: "IMAGE/PNG; charset=binary",
    });
    expect(uploadRequest.headers["Content-Type"]).toBe("image/png");
    expect(identifier).toEndWith(".png");
  });

  it("rejects content types outside allowedContentTypes", async () => {
    const message = await rejection(
      storage({ allowedContentTypes: ["image/*"] }).createUpload({
        filename: "a.pdf",
        contentType: "application/pdf",
      }),
    );
    expect(message).toBe("Content type not allowed: application/pdf");
  });

  it("rejects invalid input", async () => {
    const base = { filename: "a.png", contentType: "image/png" };
    expect(await rejection(storage().createUpload({ ...base, expiresInSeconds: 0 }))).toContain("");
    expect(
      await rejection(storage().createUpload({ ...base, expiresInSeconds: 604801 })),
    ).toContain("");
    expect(await rejection(storage().createUpload({ ...base, expiresInSeconds: 1.5 }))).toContain(
      "",
    );
    expect(await rejection(storage().createUpload({ ...base, size: 0 }))).toContain("");
    expect(
      await rejection(
        storage().createUpload(
          JSON.parse('{"filename":"a.png","contentType":"image/png","access":"other"}'),
        ),
      ),
    ).toContain("");
    expect(
      await rejection(storage().createUpload({ filename: "a", contentType: "not a type" })),
    ).toContain("Invalid content type");
  });

  it("creates unique identifiers", async () => {
    const first = await storage().createUpload({ filename: "a.png", contentType: "image/png" });
    const second = await storage().createUpload({ filename: "a.png", contentType: "image/png" });
    expect(first.identifier).not.toBe(second.identifier);
  });
});

describe("createUpload with malwareScan", () => {
  it("signs the quarantine key of the access level", async () => {
    const scanning = storage({ malwareScan: true });
    const publicUpload = await scanning.createUpload({
      filename: "a.png",
      contentType: "image/png",
    });
    const privateUpload = await scanning.createUpload({
      filename: "a.pdf",
      contentType: "application/pdf",
      access: "private",
    });
    expect(new URL(publicUpload.uploadRequest.url).pathname).toBe(
      `/quarantine/public/${publicUpload.identifier}`,
    );
    expect(new URL(privateUpload.uploadRequest.url).pathname).toBe(
      `/quarantine/private/${privateUpload.identifier}`,
    );
  });

  it("ignores custom prefixes for the quarantine key and keeps the signed headers", async () => {
    const { identifier, uploadRequest } = await storage({
      malwareScan: true,
      prefixes: { public: "pub", private: "priv" },
    }).createUpload({ filename: "a.png", contentType: "image/png" });
    const url = new URL(uploadRequest.url);
    expect(url.pathname).toBe(`/quarantine/public/${identifier}`);
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual([
      "content-disposition",
      "content-type",
      "host",
    ]);
  });

  it("keeps the final prefix when the flag is false or absent", async () => {
    const { identifier, uploadRequest } = await storage({ malwareScan: false }).createUpload({
      filename: "a.png",
      contentType: "image/png",
    });
    expect(new URL(uploadRequest.url).pathname).toBe(`/public/${identifier}`);
  });

  it("does not change the URLs of files", () => {
    const scanning = storage({ malwareScan: true });
    expect(scanning.publicUrl({ identifier: `${"a".repeat(43)}.png` })).toBe(
      `https://example.cloudfront.net/public/${"a".repeat(43)}.png`,
    );
  });
});

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("Expected the promise to reject");
}
