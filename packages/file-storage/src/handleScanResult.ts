import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  UploadPartCopyCommand,
} from "@aws-sdk/client-s3";
import type { HeadObjectCommandOutput, S3Client } from "@aws-sdk/client-s3";
import type { SQSBatchResponse, SQSEvent } from "aws-lambda";
import * as v from "valibot";

import { rejectedPrefix } from "./identifier";
import type { Prefixes } from "./identifier";
import { isNotFound, isPreconditionFailed } from "./s3Errors";
import { parseQuarantineKey, scanResultEventSchema } from "./scanResultEvent";
import type { QuarantinedUpload } from "./scanResultEvent";
import type { RejectedFileAction, ScanUnavailableAction } from "./types";

const maxCopyObjectBytes = 5_368_709_120;
const copyPartBytes = 1024 * 1024 * 1024;
const copyPartConcurrency = 8;

export interface PromoterSettings {
  bucketName: string;
  prefixes: Prefixes;
  onScanUnavailable: ScanUnavailableAction;
  rejectedFiles: RejectedFileAction;
}

export interface PromoterResult {
  action: string;
  key?: string;
  scanResult?: string;
}

/**
 * Handles the scan result events the rule delivers through the promoter queue. Records that fail
 * are reported as batch item failures, so SQS retries them and finally moves them to the
 * dead-letter queue. Bodies that are not JSON are ignored like any other unrelated event.
 */
export async function handleScanResultMessages(props: {
  s3: S3Client;
  event: SQSEvent;
  settings: PromoterSettings;
}): Promise<SQSBatchResponse> {
  const batchItemFailures: Array<{ itemIdentifier: string }> = [];
  for (const record of props.event.Records) {
    try {
      const body = v.safeParse(v.pipe(v.string(), v.parseJson()), record.body);
      const result = await handleScanResult({
        s3: props.s3,
        event: body.success ? body.output : undefined,
        settings: props.settings,
      });
      console.log(JSON.stringify({ messageId: record.messageId, ...result }));
    } catch (error) {
      console.error(JSON.stringify({ messageId: record.messageId, error: String(error) }));
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
}

/**
 * Moves a scanned upload out of quarantine: clean files to their final key, files with threats to
 * `rejected/` or nowhere, depending on the settings. Events of other buckets and keys are ignored.
 */
export async function handleScanResult(props: {
  s3: S3Client;
  event: unknown;
  settings: PromoterSettings;
}): Promise<PromoterResult> {
  const parsed = v.safeParse(scanResultEventSchema, props.event);
  if (!parsed.success) return { action: "ignored" };
  const scan = toScan(parsed.output);
  if (scan.bucketName !== props.settings.bucketName) return { action: "ignored" };
  const upload = parseQuarantineKey(scan.objectKey);
  if (upload == null) return { action: "ignored", key: scan.objectKey };

  const verdict = decide({ scan, onScanUnavailable: props.settings.onScanUnavailable });
  const result = await settle({
    s3: props.s3,
    bucketName: props.settings.bucketName,
    sourceKey: scan.objectKey,
    targetKey: pickTargetKey({ upload, verdict, settings: props.settings }),
    etag: scan.etag,
  });
  return { action: `${verdict}:${result}`, key: scan.objectKey, scanResult: scan.resultStatus };
}

interface Scan {
  bucketName: string;
  objectKey: string;
  etag: string;
  scanStatus: string | undefined;
  resultStatus: string | undefined;
}

type Verdict = "promote" | "reject";

type SettleProps = {
  s3: S3Client;
  bucketName: string;
  sourceKey: string;
  targetKey: string | undefined;
  etag: string;
};

type CopyProps = SettleProps & { targetKey: string };

function toScan(event: v.InferOutput<typeof scanResultEventSchema>): Scan {
  return {
    bucketName: event.detail.s3ObjectDetails.bucketName,
    objectKey: event.detail.s3ObjectDetails.objectKey,
    etag: event.detail.s3ObjectDetails.eTag,
    scanStatus: event.detail.scanStatus,
    resultStatus: event.detail.scanResultDetails?.scanResultStatus,
  };
}

function decide(props: { scan: Scan; onScanUnavailable: ScanUnavailableAction }): Verdict {
  if (props.scan.scanStatus === "COMPLETED" && props.scan.resultStatus === "NO_THREATS_FOUND") {
    return "promote";
  }
  if (props.scan.resultStatus === "THREATS_FOUND") return "reject";
  return props.onScanUnavailable === "accept" ? "promote" : "reject";
}

function pickTargetKey(props: {
  upload: QuarantinedUpload;
  verdict: Verdict;
  settings: PromoterSettings;
}): string | undefined {
  const { upload, verdict, settings } = props;
  if (verdict === "promote") return `${settings.prefixes[upload.access]}/${upload.identifier}`;
  if (settings.rejectedFiles === "keep") {
    return `${rejectedPrefix}/${upload.access}/${upload.identifier}`;
  }
  return undefined;
}

async function settle(props: SettleProps): Promise<string> {
  const { targetKey } = props;
  if (targetKey == null) {
    return (await deleteObject(props)) ?? "deleted";
  }
  const moved = await copyObject({ ...props, targetKey });
  if (moved !== "copied") return moved;
  return (await deleteObject(props)) ?? "moved";
}

async function copyObject(props: CopyProps): Promise<"copied" | "stale" | "missing"> {
  const head = await headSource(props);
  if (head === "stale" || head === "missing") return head;
  try {
    if ((head.ContentLength ?? 0) <= maxCopyObjectBytes) {
      await props.s3.send(
        new CopyObjectCommand({
          Bucket: props.bucketName,
          Key: props.targetKey,
          CopySource: copySource(props),
          CopySourceIfMatch: props.etag,
        }),
      );
    } else {
      await copyInParts({ ...props, head });
    }
    return "copied";
  } catch (error) {
    const outcome = preconditionOutcome(error);
    if (outcome != null) return outcome;
    throw error;
  }
}

async function headSource(
  props: CopyProps,
): Promise<HeadObjectCommandOutput | "stale" | "missing"> {
  try {
    return await props.s3.send(
      new HeadObjectCommand({
        Bucket: props.bucketName,
        Key: props.sourceKey,
        IfMatch: props.etag,
      }),
    );
  } catch (error) {
    const outcome = preconditionOutcome(error);
    if (outcome != null) return outcome;
    throw error;
  }
}

async function copyInParts(props: CopyProps & { head: HeadObjectCommandOutput }): Promise<void> {
  const created = await props.s3.send(
    new CreateMultipartUploadCommand({
      Bucket: props.bucketName,
      Key: props.targetKey,
      ContentType: props.head.ContentType,
      ContentDisposition: props.head.ContentDisposition,
    }),
  );
  try {
    const parts: Array<{ PartNumber: number; ETag: string | undefined }> = [];
    const ranges = partRanges(props.head.ContentLength ?? 0);
    for (let index = 0; index < ranges.length; index += copyPartConcurrency) {
      const batch = ranges.slice(index, index + copyPartConcurrency);
      parts.push(
        ...(await Promise.all(
          batch.map((range) => copyPart({ ...props, uploadId: created.UploadId, range })),
        )),
      );
    }
    await props.s3.send(
      new CompleteMultipartUploadCommand({
        Bucket: props.bucketName,
        Key: props.targetKey,
        UploadId: created.UploadId,
        MultipartUpload: { Parts: parts },
      }),
    );
  } catch (error) {
    await props.s3
      .send(
        new AbortMultipartUploadCommand({
          Bucket: props.bucketName,
          Key: props.targetKey,
          UploadId: created.UploadId,
        }),
      )
      .catch(() => undefined);
    throw error;
  }
}

interface PartRange {
  partNumber: number;
  start: number;
  end: number;
}

async function copyPart(
  props: CopyProps & { uploadId: string | undefined; range: PartRange },
): Promise<{ PartNumber: number; ETag: string | undefined }> {
  const copied = await props.s3.send(
    new UploadPartCopyCommand({
      Bucket: props.bucketName,
      Key: props.targetKey,
      UploadId: props.uploadId,
      PartNumber: props.range.partNumber,
      CopySource: copySource(props),
      CopySourceRange: `bytes=${props.range.start}-${props.range.end}`,
      CopySourceIfMatch: props.etag,
    }),
  );
  return { PartNumber: props.range.partNumber, ETag: copied.CopyPartResult?.ETag };
}

function partRanges(size: number): Array<PartRange> {
  const ranges: Array<PartRange> = [];
  for (let start = 0; start < size; start += copyPartBytes) {
    ranges.push({
      partNumber: ranges.length + 1,
      start,
      end: Math.min(size, start + copyPartBytes) - 1,
    });
  }
  return ranges;
}

async function deleteObject(props: SettleProps): Promise<"stale" | "missing" | undefined> {
  try {
    await props.s3.send(
      new DeleteObjectCommand({
        Bucket: props.bucketName,
        Key: props.sourceKey,
        IfMatch: props.etag,
      }),
    );
    return undefined;
  } catch (error) {
    const outcome = preconditionOutcome(error);
    if (outcome != null) return outcome;
    throw error;
  }
}

function copySource(props: SettleProps): string {
  return `${props.bucketName}/${props.sourceKey.split("/").map(encodeURIComponent).join("/")}`;
}

function preconditionOutcome(error: unknown): "stale" | "missing" | undefined {
  if (isPreconditionFailed(error)) return "stale";
  if (isNotFound(error)) return "missing";
  return undefined;
}
