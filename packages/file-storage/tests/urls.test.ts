import { describe, expect, it } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";

import { S3Client } from "@aws-sdk/client-s3";

import { createFileStorage } from "../index";

const s3 = new S3Client({
  region: "eu-central-1",
  credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret" },
});
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const baseUrl = "https://example.cloudfront.net";
const jpg = `${"a".repeat(43)}.jpg`;
const pdf = `${"b".repeat(43)}.pdf`;

function storage(withKey = true) {
  return createFileStorage({
    s3,
    bucketName: "bucket",
    baseUrl,
    ...(withKey ? { cloudFront: { keyPairId: "KABC", privateKey } } : {}),
  });
}

function fromCloudFrontBase64(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "=").replace(/~/g, "/"), "base64");
}

interface DecodedPolicy {
  Statement: Array<{
    Resource: string;
    Condition: { DateLessThan: { "AWS:EpochTime": number } };
  }>;
}

function decodePolicy(url: URL): DecodedPolicy {
  return JSON.parse(fromCloudFrontBase64(url.searchParams.get("Policy") ?? "").toString("utf8"));
}

describe("publicUrl", () => {
  it("builds an unsigned URL under the public prefix", () => {
    expect(storage().publicUrl({ identifier: pdf })).toBe(`${baseUrl}/public/${pdf}`);
  });

  it("adds mutations for images", () => {
    const url = storage().publicUrl({
      identifier: jpg,
      mutations: [{ type: "fitWidth", width: 400, enlarge: true }],
    });
    expect(url).toBe(`${baseUrl}/public/${jpg}?w=400`);
  });

  it("uses a custom prefix", () => {
    const custom = createFileStorage({
      s3,
      bucketName: "bucket",
      baseUrl,
      prefixes: { public: "pub", private: "priv" },
    });
    expect(custom.publicUrl({ identifier: jpg })).toBe(`${baseUrl}/pub/${jpg}`);
  });

  it("throws for mutations on a non-image identifier", () => {
    expect(() =>
      storage().publicUrl({
        identifier: pdf,
        mutations: [{ type: "fitWidth", width: 400, enlarge: true }],
      }),
    ).toThrow("Mutations are only supported");
  });

  it("rejects a malformed identifier", () => {
    expect(() => storage().publicUrl({ identifier: "../secret.jpg" })).toThrow(
      "Invalid identifier",
    );
  });
});

describe("signPrivateUrl", () => {
  it("signs the returned URL with a canned policy", () => {
    const before = Math.floor(Date.now() / 1000);
    const url = new URL(storage().signPrivateUrl({ identifier: jpg, expiresInSeconds: 600 }));
    expect(url.pathname).toBe(`/private/${jpg}`);
    expect(url.searchParams.get("Key-Pair-Id")).toBe("KABC");
    expect(url.searchParams.get("Signature")).not.toBeNull();
    const expires = Number(url.searchParams.get("Expires"));
    expect(expires).toBeGreaterThanOrEqual(before + 600);
    expect(expires).toBeLessThanOrEqual(before + 602);
  });

  it("defaults the expiry to one hour", () => {
    const url = new URL(storage().signPrivateUrl({ identifier: jpg }));
    const remaining = Number(url.searchParams.get("Expires")) - Date.now() / 1000;
    expect(remaining).toBeGreaterThan(3590);
    expect(remaining).toBeLessThanOrEqual(3601);
  });

  it("keeps mutations in the signed URL", () => {
    const url = new URL(
      storage().signPrivateUrl({
        identifier: jpg,
        mutations: [{ type: "fitWidth", width: 400, enlarge: true }],
      }),
    );
    expect(url.searchParams.get("w")).toBe("400");
    expect(url.searchParams.get("Signature")).not.toBeNull();
  });

  it("covers the mutation query in the signed resource", () => {
    const signed = new URL(
      storage().signPrivateUrl({
        identifier: jpg,
        mutations: [{ type: "fitWidth", width: 400, enlarge: true }],
      }),
    );
    const expires = Number(signed.searchParams.get("Expires"));
    const resource = `${baseUrl}/private/${jpg}?w=400`;
    const policy = JSON.stringify({
      Statement: [
        { Resource: resource, Condition: { DateLessThan: { "AWS:EpochTime": expires } } },
      ],
    });
    const signature = fromCloudFrontBase64(signed.searchParams.get("Signature") ?? "");
    expect(createVerify("RSA-SHA1").update(policy).verify(publicKey, signature)).toBe(true);
    const otherPolicy = policy.replace("w=400", "w=200");
    expect(createVerify("RSA-SHA1").update(otherPolicy).verify(publicKey, signature)).toBe(false);
  });

  it("signs a wildcard policy with allowAnyMutation", () => {
    const before = Math.floor(Date.now() / 1000);
    const url = new URL(
      storage().signPrivateUrl({
        identifier: jpg,
        allowAnyMutation: true,
        expiresInSeconds: 600,
      }),
    );
    expect(url.searchParams.get("Signature")).not.toBeNull();
    expect(url.searchParams.get("Key-Pair-Id")).toBe("KABC");
    expect(url.searchParams.get("Expires")).toBeNull();
    const policy = decodePolicy(url);
    expect(policy.Statement).toHaveLength(1);
    expect(policy.Statement[0]?.Resource).toBe(`${baseUrl}/private/${jpg}*`);
    const epoch = policy.Statement[0]?.Condition.DateLessThan["AWS:EpochTime"] ?? 0;
    expect(epoch).toBeGreaterThanOrEqual(before + 600);
    expect(epoch).toBeLessThanOrEqual(before + 602);
  });

  it("throws for mutations on a non-image identifier", () => {
    expect(() =>
      storage().signPrivateUrl({
        identifier: pdf,
        mutations: [{ type: "rotate", degrees: 90 }],
      }),
    ).toThrow("Mutations are only supported");
  });

  it("throws without cloudFront settings", () => {
    expect(() => storage(false).signPrivateUrl({ identifier: jpg })).toThrow(
      '"cloudFront" settings',
    );
  });

  it("rejects an expiry out of range", () => {
    expect(() => storage().signPrivateUrl({ identifier: jpg, expiresInSeconds: 0 })).toThrow();
    expect(() => storage().signPrivateUrl({ identifier: jpg, expiresInSeconds: 604801 })).toThrow();
  });
});

const resizeThenCut = [
  { type: "fitBox", width: 500, height: 500, enlarge: true },
  { type: "rect", x: 0, y: 100, width: 500, height: 300 },
  { type: "fitBox", width: 250, height: 150, enlarge: false },
] as const;

describe("source forwarding", () => {
  it("needs source for a rect after a resize", () => {
    expect(() => storage().publicUrl({ identifier: jpg, mutations: resizeThenCut })).toThrow();
  });

  it("collapses the chain into one public URL with source", () => {
    const url = new URL(
      storage().publicUrl({
        identifier: jpg,
        mutations: resizeThenCut,
        source: { width: 1000, height: 1000 },
      }),
    );
    expect(url.searchParams.get("rect")).toBe("0,200,1000,600");
    expect(url.searchParams.get("w")).toBe("250");
    expect(url.searchParams.get("h")).toBe("150");
  });

  it("signs the collapsed private URL", () => {
    const url = new URL(
      storage().signPrivateUrl({
        identifier: jpg,
        mutations: resizeThenCut,
        source: { width: 1000, height: 1000 },
      }),
    );
    expect(url.searchParams.get("rect")).toBe("0,200,1000,600");
    expect(url.searchParams.get("Signature")).not.toBeNull();
  });

  it("rejects an invalid source for private URLs", () => {
    expect(() =>
      storage().signPrivateUrl({
        identifier: jpg,
        mutations: resizeThenCut,
        source: { width: 0, height: 1000 },
      }),
    ).toThrow();
  });
});

describe("signDownloadUrl", () => {
  it("presigns a GET with an attachment disposition", async () => {
    const url = new URL(
      await storage().signDownloadUrl({
        identifier: pdf,
        access: "private",
        filename: "Report 2026.pdf",
      }),
    );
    expect(url.hostname).toBe("bucket.s3.eu-central-1.amazonaws.com");
    expect(url.pathname).toBe(`/private/${pdf}`);
    expect(url.searchParams.get("response-content-disposition")).toBe(
      "attachment; filename=\"Report 2026.pdf\"; filename*=UTF-8''Report%202026.pdf",
    );
    expect(url.searchParams.get("X-Amz-Expires")).toBe("60");
  });

  it("honours a custom expiry", async () => {
    const url = new URL(
      await storage().signDownloadUrl({
        identifier: pdf,
        access: "public",
        filename: "a.pdf",
        expiresInSeconds: 300,
      }),
    );
    expect(url.pathname).toBe(`/public/${pdf}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
  });
});
