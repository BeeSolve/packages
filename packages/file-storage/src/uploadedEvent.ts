import * as v from "valibot";

import { defaultPrefixes, parseIdentifier } from "./identifier";
import type { Prefixes } from "./identifier";
import { accessLevels } from "./types";
import type { Access } from "./types";

/**
 * Parses an EventBridge `Object Created` event of the bucket. Returns `undefined` for keys that are
 * not file-storage keys, throws when the event itself is malformed.
 */
export function parseUploadedEvent(props: {
  event: unknown;
  prefixes?: Prefixes;
}): UploadedFile | undefined {
  const event = v.parse(uploadedEventSchema, props.event);
  const key = decodeKey(event.detail.object.key);
  if (key == null) return undefined;
  const prefixes = props.prefixes ?? defaultPrefixes;
  for (const access of accessLevels) {
    const prefix = `${prefixes[access]}/`;
    if (!key.startsWith(prefix)) continue;
    const identifier = key.slice(prefix.length);
    if (!isIdentifier(identifier)) return undefined;
    return {
      identifier,
      access,
      size: event.detail.object.size,
      etag: event.detail.object.etag,
    };
  }
  return undefined;
}

export interface UploadedFile {
  identifier: string;
  access: Access;
  size: number;
  etag: string;
}

export interface UploadedEvent {
  "detail-type": "Object Created";
  detail: {
    bucket: { name: string };
    object: { key: string; size: number; etag: string };
  };
}

const uploadedEventSchema: v.GenericSchema<unknown, UploadedEvent> = v.object({
  "detail-type": v.picklist(["Object Created"] as const),
  detail: v.object({
    bucket: v.object({ name: v.string() }),
    object: v.object({
      key: v.string(),
      size: v.number(),
      etag: v.string(),
    }),
  }),
});

function decodeKey(key: string): string | undefined {
  try {
    return decodeURIComponent(key);
  } catch {
    return undefined;
  }
}

function isIdentifier(identifier: string): boolean {
  try {
    parseIdentifier(identifier);
    return true;
  } catch {
    return false;
  }
}
