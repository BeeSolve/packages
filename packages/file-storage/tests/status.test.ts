import { describe, expect, it } from "bun:test";

import { S3Client } from "@aws-sdk/client-s3";

import { createFileStorage } from "../index";

const identifier = `${"a".repeat(43)}.png`;

interface Setup {
  requested: Array<string>;
  storage: ReturnType<typeof createFileStorage>;
}

function setup(props: { existing: ReadonlyArray<string>; failWith?: Error }): Setup {
  const requested: Array<string> = [];
  const s3 = new S3Client({
    region: "eu-central-1",
    credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret" },
  });
  Object.assign(s3, {
    send: async (command: { constructor: { name: string }; input: { Key: string } }) => {
      requested.push(`${command.constructor.name} ${command.input.Key}`);
      if (props.failWith != null) throw props.failWith;
      if (props.existing.includes(command.input.Key)) return {};
      throw Object.assign(new Error("Not Found"), { name: "NotFound" });
    },
  });
  const storage = createFileStorage({
    s3,
    bucketName: "bucket",
    baseUrl: "https://example.cloudfront.net",
  });
  return { requested, storage };
}

describe("status", () => {
  it("is clean when the final key exists and stops after one request", async () => {
    const { requested, storage } = setup({ existing: [`public/${identifier}`] });
    expect(await storage.status({ identifier, access: "public" })).toBe("clean");
    expect(requested).toEqual([`HeadObjectCommand public/${identifier}`]);
  });

  it("is pending while the file waits in quarantine", async () => {
    const { requested, storage } = setup({ existing: [`quarantine/private/${identifier}`] });
    expect(await storage.status({ identifier, access: "private" })).toBe("pending");
    expect(requested).toEqual([
      `HeadObjectCommand private/${identifier}`,
      `HeadObjectCommand quarantine/private/${identifier}`,
    ]);
  });

  it("is rejected when the file was moved to rejected", async () => {
    const { requested, storage } = setup({ existing: [`rejected/public/${identifier}`] });
    expect(await storage.status({ identifier, access: "public" })).toBe("rejected");
    expect(requested).toHaveLength(3);
  });

  it("is unknown when no location has the file", async () => {
    const { requested, storage } = setup({ existing: [] });
    expect(await storage.status({ identifier, access: "public" })).toBe("unknown");
    expect(requested).toHaveLength(3);
  });

  it("only looks at the access level asked for", async () => {
    const { storage } = setup({ existing: [`public/${identifier}`] });
    expect(await storage.status({ identifier, access: "private" })).toBe("unknown");
  });

  it("uses custom prefixes for the final key only", async () => {
    const requested: Array<string> = [];
    const s3 = new S3Client({ region: "eu-central-1" });
    Object.assign(s3, {
      send: async (command: { input: { Key: string } }) => {
        requested.push(command.input.Key);
        throw Object.assign(new Error("Not Found"), { name: "NotFound" });
      },
    });
    const storage = createFileStorage({
      s3,
      bucketName: "bucket",
      baseUrl: "https://example.cloudfront.net",
      prefixes: { public: "pub", private: "priv" },
    });
    await storage.status({ identifier, access: "public" });
    expect(requested).toEqual([
      `pub/${identifier}`,
      `quarantine/public/${identifier}`,
      `rejected/public/${identifier}`,
    ]);
  });

  it("rethrows errors that are not a missing key, such as a 403 without list permission", async () => {
    const { storage } = setup({
      existing: [],
      failWith: Object.assign(new Error("Forbidden"), { name: "Forbidden" }),
    });
    expect(await rejection(storage.status({ identifier, access: "public" }))).toBe("Forbidden");
  });

  it("rejects an invalid identifier before any request", async () => {
    const { requested, storage } = setup({ existing: [] });
    expect(await rejection(storage.status({ identifier: "../x", access: "public" }))).toContain(
      "Invalid identifier",
    );
    expect(requested).toEqual([]);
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
