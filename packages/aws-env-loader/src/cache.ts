import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import { chmodSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import * as v from "valibot";

import type { ResolveEnvOptions } from "../index.ts";
import { toStackNames } from "./emit.ts";

/** Default non-secret cache TTL: 24 hours in milliseconds. */
export const defaultCacheTtlMs = 86_400_000;

export interface FingerprintInputs {
  readonly region: string;
  readonly stackName: string | ReadonlyArray<string>;
  readonly secretId?: string;
  /** Set for a non-default target so each target keeps its own resource cache. */
  readonly target?: string;
}

/** Stage label used for cache and keychain keys when no stage is given. */
export const defaultStage = "default";

export interface CacheIdentity {
  readonly projectKey: string;
  readonly stage: string;
  readonly config: FingerprintInputs;
  readonly target?: string;
}

/** The resource mapping the cached values were resolved from; a change invalidates the cache. */
export type CachedResources = ResolveEnvOptions["resources"];

export interface CacheRecord {
  readonly values: Record<string, string>;
}

interface StoredCache {
  readonly values: Record<string, string>;
  readonly resolvedAt: number;
  readonly region: string;
  readonly stackName: string;
  readonly secretId?: string;
  readonly resourcesHash: string;
}

const storedCacheSchema: v.GenericSchema<StoredCache> = v.object({
  values: v.record(v.string(), v.string()),
  resolvedAt: v.number(),
  region: v.string(),
  stackName: v.string(),
  secretId: v.optional(v.string()),
  resourcesHash: v.string(),
});

/** Short, stable hex fingerprint of the AWS target identity shared by cache file and keychain. */
export function computeFingerprint(inputs: FingerprintInputs): string {
  const serialized = JSON.stringify({
    region: inputs.region,
    stackName: normalizeStackName(inputs.stackName),
    secretId: inputs.secretId ?? null,
    ...(inputs.target == null ? {} : { target: inputs.target }),
  });
  return createHash("sha256").update(serialized).digest("hex").slice(0, 12);
}

/** Absolute path of the non-secret cache file for a given identity. */
export function cacheFilePath(identity: CacheIdentity): string {
  const fingerprint = computeFingerprint({ ...identity.config, target: identity.target });
  const fileName = `${identity.projectKey}-${identity.stage}-${fingerprint}.json`;
  return join(tmpdir(), "aws-env-loader", fileName);
}

/** Persist only non-secret resource values plus the fingerprint inputs and a timestamp. */
export function writeCache(props: {
  readonly identity: CacheIdentity;
  readonly resources: CachedResources;
  readonly values: Record<string, string>;
}): void {
  const filePath = cacheFilePath(props.identity);
  const directory = dirname(filePath);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!isOwnedByCurrentUser(lstatSync(directory))) {
    return;
  }
  chmodSync(directory, 0o700);
  const stored: StoredCache = {
    values: props.values,
    resolvedAt: Date.now(),
    region: props.identity.config.region,
    stackName: normalizeStackName(props.identity.config.stackName),
    secretId: props.identity.config.secretId,
    resourcesHash: hashResources(props.resources),
  };
  rmSync(filePath, { force: true });
  writeFileSync(filePath, JSON.stringify(stored), { encoding: "utf8", mode: 0o600, flag: "wx" });
}

/**
 * Read the cached non-secret values, honoring TTL, a defensive fingerprint-input match, and the
 * resource mapping: values cached for a different mapping are a miss.
 */
export function readCache(props: {
  readonly identity: CacheIdentity;
  readonly resources: CachedResources;
  readonly cacheTtlMs?: number;
}): CacheRecord | undefined {
  const filePath = cacheFilePath(props.identity);
  if (!isTrustedPath(dirname(filePath)) || !isTrustedPath(filePath)) {
    return undefined;
  }
  const result = v.safeParse(storedCacheSchema, readJsonFile(filePath));
  if (!result.success) {
    return undefined;
  }
  const parsed = result.output;

  const ttl = props.cacheTtlMs ?? defaultCacheTtlMs;
  if (Date.now() - parsed.resolvedAt > ttl) {
    return undefined;
  }

  const { config } = props.identity;
  if (
    parsed.region !== config.region ||
    parsed.stackName !== normalizeStackName(config.stackName) ||
    (parsed.secretId ?? null) !== (config.secretId ?? null) ||
    parsed.resourcesHash !== hashResources(props.resources)
  ) {
    return undefined;
  }

  return { values: parsed.values };
}

/** Delete the cache file for an identity; a no-op when it does not exist. */
export function purgeCache(props: { readonly identity: CacheIdentity }): void {
  const filePath = cacheFilePath(props.identity);
  rmSync(filePath, { force: true });
}

function normalizeStackName(stackName: string | ReadonlyArray<string>): string {
  return toStackNames(stackName).toSorted().join(",");
}

/**
 * Function transforms from a `.ts` config are hashed by their source text, so a change to a value
 * the function only captures from its closure is not detected; use `--refresh` for that.
 */
function hashResources(resources: CachedResources): string {
  const serialized = JSON.stringify(resources, (_key, value: unknown) =>
    typeof value === "function" ? value.toString() : value,
  );
  return createHash("sha256").update(serialized).digest("hex");
}

function isOwnedByCurrentUser(stats: Stats): boolean {
  return process.getuid == null || stats.uid === process.getuid();
}

function isTrustedPath(path: string): boolean {
  try {
    const stats = lstatSync(path);
    return !stats.isSymbolicLink() && isOwnedByCurrentUser(stats) && (stats.mode & 0o022) === 0;
  } catch {
    return false;
  }
}

function readJsonFile(filePath: string): unknown {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return undefined;
  }
}
