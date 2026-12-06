export const accessLevels = ["public", "private"] as const;

export type Access = (typeof accessLevels)[number];

export const scanUnavailableActions = ["reject", "accept"] as const;

export type ScanUnavailableAction = (typeof scanUnavailableActions)[number];

export const rejectedFileActions = ["keep", "delete"] as const;

export type RejectedFileAction = (typeof rejectedFileActions)[number];

export interface UploadRequest {
  url: string;
  httpMethod: "PUT";
  /** Headers the uploader must send with exactly these values. `Content-Length` is set by the browser from the body. */
  headers: Record<string, string>;
}

export interface MultipartPart {
  partNumber: number;
  url: string;
  /** Byte range of the file that belongs to this part, end exclusive. */
  start: number;
  end: number;
}

export interface CreateMultipartUploadResult {
  identifier: string;
  uploadId: string;
  partSizeBytes: number;
  partCount: number;
  /** The first `initialParts` parts. */
  parts: Array<MultipartPart>;
}
