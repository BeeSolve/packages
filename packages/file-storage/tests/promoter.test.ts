import { describe, expect, it } from "bun:test";

import { S3Client } from "@aws-sdk/client-s3";

import { handleScanResult, handleScanResultMessages } from "../src/handleScanResult";

const identifier = `${"b".repeat(43)}.pdf`;
const bucketName = "bucket";
const etag = "abc123";
const gib = 1024 * 1024 * 1024;

const settings = {
  bucketName,
  prefixes: { public: "public", private: "private" },
  onScanUnavailable: "reject",
  rejectedFiles: "keep",
} as const;

interface Recorded {
  name: string;
  input: Record<string, unknown>;
}

interface FakeOptions {
  size?: number;
  headError?: number;
  copyError?: number;
  partCopyError?: number;
  deleteError?: number;
}

function fakeS3(options: FakeOptions = {}): { s3: S3Client; sent: Array<Recorded> } {
  const sent: Array<Recorded> = [];
  const s3 = new S3Client({ region: "eu-central-1" });
  Object.assign(s3, {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = command.constructor.name;
      sent.push({ name, input: command.input });
      if (name === "HeadObjectCommand") {
        if (options.headError != null) throw httpError(options.headError);
        return {
          ContentLength: options.size ?? 100,
          ContentType: "application/pdf",
          ContentDisposition: 'attachment; filename="a.pdf"',
        };
      }
      if (name === "CopyObjectCommand" && options.copyError != null) {
        throw httpError(options.copyError);
      }
      if (name === "UploadPartCopyCommand") {
        if (options.partCopyError != null) throw httpError(options.partCopyError);
        return { CopyPartResult: { ETag: `part-${String(command.input.PartNumber)}` } };
      }
      if (name === "DeleteObjectCommand" && options.deleteError != null) {
        throw httpError(options.deleteError);
      }
      if (name === "CreateMultipartUploadCommand") return { UploadId: "upload-1" };
      return {};
    },
  });
  return { s3, sent };
}

function httpError(statusCode: number): Error {
  return Object.assign(new Error(`HTTP ${statusCode}`), {
    $metadata: { httpStatusCode: statusCode },
  });
}

function scanEvent(
  overrides: { resultStatus?: string; scanStatus?: string; key?: string; bucket?: string } = {},
): unknown {
  return {
    source: "aws.guardduty",
    "detail-type": "GuardDuty Malware Protection Object Scan Result",
    detail: {
      scanStatus: overrides.scanStatus ?? "COMPLETED",
      s3ObjectDetails: {
        bucketName: overrides.bucket ?? bucketName,
        objectKey: overrides.key ?? `quarantine/private/${identifier}`,
        eTag: etag,
        versionId: null,
      },
      scanResultDetails: { scanResultStatus: overrides.resultStatus ?? "NO_THREATS_FOUND" },
    },
  };
}

function names(sent: Array<Recorded>): Array<string> {
  return sent.map((command) => command.name.replace("Command", ""));
}

describe("promoter, clean files", () => {
  it("copies with the scan ETag as precondition, then deletes the quarantine copy", async () => {
    const { s3, sent } = fakeS3();
    const result = await handleScanResult({ s3, event: scanEvent(), settings });
    expect(result.action).toBe("promote:moved");
    expect(names(sent)).toEqual(["HeadObject", "CopyObject", "DeleteObject"]);
    expect(sent[0]?.input).toMatchObject({
      Key: `quarantine/private/${identifier}`,
      IfMatch: etag,
    });
    expect(sent[1]?.input).toMatchObject({
      Bucket: bucketName,
      Key: `private/${identifier}`,
      CopySource: `${bucketName}/quarantine/private/${identifier}`,
      CopySourceIfMatch: etag,
    });
    expect(sent[2]?.input).toEqual({
      Bucket: bucketName,
      Key: `quarantine/private/${identifier}`,
      IfMatch: etag,
    });
  });

  it("keeps a newer upload when the conditional delete fails with 412", async () => {
    const { s3, sent } = fakeS3({ deleteError: 412 });
    const result = await handleScanResult({ s3, event: scanEvent(), settings });
    expect(result.action).toBe("promote:stale");
    expect(names(sent)).toEqual(["HeadObject", "CopyObject", "DeleteObject"]);
  });

  it("ends quietly when the conditional delete finds no object", async () => {
    const { s3 } = fakeS3({ deleteError: 404 });
    const result = await handleScanResult({ s3, event: scanEvent(), settings });
    expect(result.action).toBe("promote:missing");
  });

  it("targets the configured prefix of the access level", async () => {
    const { s3, sent } = fakeS3();
    await handleScanResult({
      s3,
      event: scanEvent({ key: `quarantine/public/${identifier}` }),
      settings: { ...settings, prefixes: { public: "pub", private: "priv" } },
    });
    expect(sent[1]?.input).toMatchObject({ Key: `pub/${identifier}` });
  });

  it("copies objects up to 5,368,709,120 bytes in one request", async () => {
    const { s3, sent } = fakeS3({ size: 5_368_709_120 });
    await handleScanResult({ s3, event: scanEvent(), settings });
    expect(names(sent)).toEqual(["HeadObject", "CopyObject", "DeleteObject"]);
  });

  it("copies larger objects in parts of 1 GiB and keeps content type and disposition", async () => {
    const size = 5_368_709_121 + gib;
    const { s3, sent } = fakeS3({ size });
    const result = await handleScanResult({ s3, event: scanEvent(), settings });
    expect(result.action).toBe("promote:moved");
    const partCopies = sent.filter((command) => command.name === "UploadPartCopyCommand");
    expect(partCopies).toHaveLength(7);
    expect(partCopies[0]?.input).toMatchObject({
      Key: `private/${identifier}`,
      UploadId: "upload-1",
      PartNumber: 1,
      CopySourceRange: `bytes=0-${gib - 1}`,
      CopySourceIfMatch: etag,
    });
    expect(partCopies[6]?.input).toMatchObject({
      PartNumber: 7,
      CopySourceRange: `bytes=${6 * gib}-${size - 1}`,
    });
    expect(sent.find((command) => command.name === "CreateMultipartUploadCommand")?.input).toEqual({
      Bucket: bucketName,
      Key: `private/${identifier}`,
      ContentType: "application/pdf",
      ContentDisposition: 'attachment; filename="a.pdf"',
    });
    const complete = sent.find((command) => command.name === "CompleteMultipartUploadCommand");
    expect(complete?.input).toMatchObject({
      UploadId: "upload-1",
      MultipartUpload: { Parts: expect.arrayContaining([{ PartNumber: 1, ETag: "part-1" }]) },
    });
    expect(names(sent).at(-1)).toBe("DeleteObject");
    expect(names(sent)).not.toContain("CopyObject");
  });

  it("aborts the multipart copy, keeps the source and reports stale on a changed object", async () => {
    const { s3, sent } = fakeS3({ size: 6 * gib, partCopyError: 412 });
    const result = await handleScanResult({ s3, event: scanEvent(), settings });
    expect(result.action).toBe("promote:stale");
    expect(names(sent)).toContain("AbortMultipartUpload");
    expect(names(sent)).not.toContain("DeleteObject");
  });

  it("does nothing more when the object was overwritten after the scan", async () => {
    const { s3, sent } = fakeS3({ headError: 412 });
    const result = await handleScanResult({ s3, event: scanEvent(), settings });
    expect(result.action).toBe("promote:stale");
    expect(names(sent)).toEqual(["HeadObject"]);
  });

  it("treats a 412 from the copy as stale and keeps the source", async () => {
    const { s3, sent } = fakeS3({ copyError: 412 });
    const result = await handleScanResult({ s3, event: scanEvent(), settings });
    expect(result.action).toBe("promote:stale");
    expect(names(sent)).toEqual(["HeadObject", "CopyObject"]);
  });

  it("stops quietly when the quarantine copy is already gone (redelivery)", async () => {
    const { s3, sent } = fakeS3({ headError: 404 });
    const result = await handleScanResult({ s3, event: scanEvent(), settings });
    expect(result.action).toBe("promote:missing");
    expect(names(sent)).toEqual(["HeadObject"]);
  });

  it("throws on other S3 errors so the invocation is retried", async () => {
    const { s3 } = fakeS3({ copyError: 500 });
    expect(await rejection(handleScanResult({ s3, event: scanEvent(), settings }))).toBe(
      "HTTP 500",
    );
  });
});

describe("promoter, rejected files", () => {
  it("moves a file with threats to rejected/{access}/{identifier}", async () => {
    const { s3, sent } = fakeS3();
    const result = await handleScanResult({
      s3,
      event: scanEvent({ resultStatus: "THREATS_FOUND" }),
      settings,
    });
    expect(result.action).toBe("reject:moved");
    expect(sent[1]?.input).toMatchObject({ Key: `rejected/private/${identifier}` });
    expect(sent[2]?.name).toBe("DeleteObjectCommand");
  });

  it("deletes a file with threats when rejected files are not kept", async () => {
    const { s3, sent } = fakeS3();
    const result = await handleScanResult({
      s3,
      event: scanEvent({ resultStatus: "THREATS_FOUND" }),
      settings: { ...settings, rejectedFiles: "delete" },
    });
    expect(result.action).toBe("reject:deleted");
    expect(names(sent)).toEqual(["DeleteObject"]);
    expect(sent[0]?.input).toMatchObject({ IfMatch: etag });
  });

  it("rejects files the scanner could not judge by default", async () => {
    for (const resultStatus of ["UNSUPPORTED", "ACCESS_DENIED", "FAILED"]) {
      const { s3, sent } = fakeS3();
      const result = await handleScanResult({
        s3,
        event: scanEvent({ resultStatus, scanStatus: "SKIPPED" }),
        settings,
      });
      expect(result.action).toBe("reject:moved");
      expect(sent[1]?.input).toMatchObject({ Key: `rejected/private/${identifier}` });
    }
  });

  it("promotes files the scanner could not judge with onScanUnavailable accept", async () => {
    const { s3, sent } = fakeS3();
    const result = await handleScanResult({
      s3,
      event: scanEvent({ resultStatus: "UNSUPPORTED", scanStatus: "SKIPPED" }),
      settings: { ...settings, onScanUnavailable: "accept" },
    });
    expect(result.action).toBe("promote:moved");
    expect(sent[1]?.input).toMatchObject({ Key: `private/${identifier}` });
  });

  it("never promotes threats, also with onScanUnavailable accept", async () => {
    const { s3, sent } = fakeS3();
    await handleScanResult({
      s3,
      event: scanEvent({ resultStatus: "THREATS_FOUND" }),
      settings: { ...settings, onScanUnavailable: "accept" },
    });
    expect(sent[1]?.input).toMatchObject({ Key: `rejected/private/${identifier}` });
  });

  it("does not promote a result that is not COMPLETED even with NO_THREATS_FOUND", async () => {
    const { s3, sent } = fakeS3();
    await handleScanResult({ s3, event: scanEvent({ scanStatus: "SKIPPED" }), settings });
    expect(sent[1]?.input).toMatchObject({ Key: `rejected/private/${identifier}` });
  });
});

describe("promoter, ignored events", () => {
  async function ignored(event: unknown): Promise<void> {
    const { s3, sent } = fakeS3();
    const result = await handleScanResult({ s3, event, settings });
    expect(result.action).toBe("ignored");
    expect(sent).toEqual([]);
  }

  it("ignores the validation object at the bucket root", async () => {
    await ignored(scanEvent({ key: "malware-protection-resource-validation-object" }));
  });

  it("ignores keys outside quarantine, with another depth or with an invalid identifier", async () => {
    await ignored(scanEvent({ key: `public/${identifier}` }));
    await ignored(scanEvent({ key: `quarantine/${identifier}` }));
    await ignored(scanEvent({ key: `quarantine/other/${identifier}` }));
    await ignored(scanEvent({ key: `quarantine/public/rejected/${identifier}` }));
    await ignored(scanEvent({ key: "quarantine/public/not-an-identifier" }));
  });

  it("ignores another bucket and malformed events", async () => {
    await ignored(scanEvent({ bucket: "other" }));
    await ignored({});
    await ignored({ detail: { s3ObjectDetails: { bucketName } } });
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

describe("promoter, rejected file deleted while a newer upload exists", () => {
  it("reports stale on a 412", async () => {
    const { s3 } = fakeS3({ deleteError: 412 });
    const result = await handleScanResult({
      s3,
      event: scanEvent({ resultStatus: "THREATS_FOUND" }),
      settings: { ...settings, rejectedFiles: "delete" },
    });
    expect(result.action).toBe("reject:stale");
  });
});

describe("promoter, messages from the queue", () => {
  function sqsEvent(
    bodies: Array<string>,
  ): Parameters<typeof handleScanResultMessages>[0]["event"] {
    return {
      Records: bodies.map((body, index) => ({
        messageId: `message-${index}`,
        receiptHandle: "handle",
        body,
        attributes: {
          ApproximateReceiveCount: "1",
          SentTimestamp: "0",
          SenderId: "events",
          ApproximateFirstReceiveTimestamp: "0",
        },
        messageAttributes: {},
        md5OfBody: "",
        eventSource: "aws:sqs",
        eventSourceARN: "arn:aws:sqs:eu-central-1:123456789012:queue",
        awsRegion: "eu-central-1",
      })),
    };
  }

  it("promotes the scan result in the message body", async () => {
    const { s3, sent } = fakeS3();
    const response = await handleScanResultMessages({
      s3,
      event: sqsEvent([JSON.stringify(scanEvent())]),
      settings,
    });
    expect(response.batchItemFailures).toEqual([]);
    expect(names(sent)).toEqual(["HeadObject", "CopyObject", "DeleteObject"]);
  });

  it("ignores bodies that are not JSON or not a scan result", async () => {
    const { s3, sent } = fakeS3();
    const response = await handleScanResultMessages({
      s3,
      event: sqsEvent(["not json", "{}"]),
      settings,
    });
    expect(response.batchItemFailures).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("reports only the failed record so SQS retries it", async () => {
    const { s3 } = fakeS3({ copyError: 500 });
    const response = await handleScanResultMessages({
      s3,
      event: sqsEvent(["{}", JSON.stringify(scanEvent())]),
      settings,
    });
    expect(response.batchItemFailures).toEqual([{ itemIdentifier: "message-1" }]);
  });
});
