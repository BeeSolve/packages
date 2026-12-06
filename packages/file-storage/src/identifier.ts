import { randomBytes } from "node:crypto";

import { extensionForContentType } from "./contentTypes";
import { extensionFromFilename } from "./filename";
import type { Access } from "./types";

export interface Prefixes {
  public: string;
  private: string;
}

export const defaultPrefixes: Prefixes = { public: "public", private: "private" };

/** Uploads wait here for the malware scan, `quarantine/{access}/{identifier}`. */
export const quarantinePrefix = "quarantine";

/** Files that failed the scan are kept here, `rejected/{access}/{identifier}`. */
export const rejectedPrefix = "rejected";

const identifierPattern = /^[A-Za-z0-9_-]{43}\.[a-z0-9]{1,10}$/;

/** Creates `${43 random base64url characters}.${extension}`. The content type wins over the filename. */
export function createIdentifier(props: { contentType: string; filename: string }): string {
  const extension =
    extensionForContentType(props.contentType) ?? extensionFromFilename(props.filename) ?? "bin";
  return `${randomBytes(32).toString("base64url")}.${extension}`;
}

/** Returns the identifier when valid, throws otherwise. Guards every key built from caller input. */
export function parseIdentifier(identifier: string): string {
  if (!identifierPattern.test(identifier)) {
    throw new Error(`Invalid identifier: ${JSON.stringify(identifier)}`);
  }
  return identifier;
}

export function objectKey(props: {
  identifier: string;
  access: Access;
  prefixes: Prefixes;
}): string {
  return `${props.prefixes[props.access]}/${parseIdentifier(props.identifier)}`;
}

/** Key an upload is signed for. With the malware scan on it is the quarantine key. */
export function uploadKey(props: {
  identifier: string;
  access: Access;
  prefixes: Prefixes;
  malwareScan: boolean;
}): string {
  if (props.malwareScan) return quarantineKey(props);
  return objectKey(props);
}

export function quarantineKey(props: { identifier: string; access: Access }): string {
  return `${quarantinePrefix}/${props.access}/${parseIdentifier(props.identifier)}`;
}

export function rejectedKey(props: { identifier: string; access: Access }): string {
  return `${rejectedPrefix}/${props.access}/${parseIdentifier(props.identifier)}`;
}
