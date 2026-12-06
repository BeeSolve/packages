import * as v from "valibot";

import { parseIdentifier, quarantinePrefix } from "./identifier";
import { accessLevels } from "./types";
import type { Access } from "./types";

/**
 * Parses a GuardDuty `Object Scan Result` event of an upload, for example the one `onThreat`
 * receives. Returns `undefined` for keys that are not `quarantine/{access}/{identifier}`, throws
 * when the event itself is malformed.
 */
export function parseScanResultEvent(props: { event: unknown }): ScanResult | undefined {
  const event = v.parse(scanResultEventSchema, props.event);
  const upload = parseQuarantineKey(event.detail.s3ObjectDetails.objectKey);
  if (upload == null) return undefined;
  return {
    identifier: upload.identifier,
    access: upload.access,
    scanStatus: event.detail.scanStatus,
    scanResultStatus: event.detail.scanResultDetails?.scanResultStatus,
    threats: (event.detail.scanResultDetails?.threats ?? []).map((threat) => threat.name),
    etag: event.detail.s3ObjectDetails.eTag,
  };
}

export interface ScanResult {
  identifier: string;
  access: Access;
  /** `COMPLETED`, `SKIPPED` or `FAILED`. */
  scanStatus: string | undefined;
  /** `NO_THREATS_FOUND`, `THREATS_FOUND`, `UNSUPPORTED`, `ACCESS_DENIED` or `FAILED`. */
  scanResultStatus: string | undefined;
  /** Names of the findings, empty without threats. */
  threats: Array<string>;
  /** ETag of the scanned object. */
  etag: string;
}

export type ScanResultEvent = v.InferOutput<typeof scanResultEventSchema>;

export const scanResultEventSchema = v.object({
  detail: v.object({
    scanStatus: v.optional(v.string()),
    s3ObjectDetails: v.object({
      bucketName: v.string(),
      objectKey: v.string(),
      eTag: v.string(),
    }),
    scanResultDetails: v.nullish(
      v.object({
        scanResultStatus: v.optional(v.string()),
        threats: v.nullish(v.array(v.object({ name: v.string() }))),
      }),
    ),
  }),
});

export interface QuarantinedUpload {
  access: Access;
  identifier: string;
}

export function parseQuarantineKey(key: string): QuarantinedUpload | undefined {
  const [prefix, access, identifier, ...rest] = key.split("/");
  if (prefix !== quarantinePrefix || rest.length > 0) return undefined;
  const parsedAccess = v.safeParse(v.picklist(accessLevels), access);
  if (!parsedAccess.success || identifier == null) return undefined;
  try {
    return { access: parsedAccess.output, identifier: parseIdentifier(identifier) };
  } catch {
    return undefined;
  }
}
