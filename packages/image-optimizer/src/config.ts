import * as v from "valibot";

import { environmentNames, localEnvironmentNames } from "./environment";
import { scopePattern } from "./localProtocol";

const positiveInteger = v.pipe(
  v.string(),
  v.transform(Number),
  v.number(),
  v.integer(),
  v.minValue(1),
);

const sizeBuckets = v.pipe(
  v.string(),
  v.transform((value) => value.split(",").map(Number)),
  v.array(v.pipe(v.number(), v.integer(), v.minValue(1))),
  v.minLength(1),
  v.check(
    (buckets) =>
      buckets.every((bucket, index) => index === 0 || bucket > (buckets[index - 1] ?? 0)),
    "must be ascending and unique",
  ),
);

const assetsPrefixes = v.pipe(
  v.string(),
  v.transform((value) => value.split(",")),
  v.array(v.pipe(v.string(), v.minLength(1))),
);

const pendingScanPrefixes = v.pipe(
  v.string(),
  v.parseJson(),
  v.record(v.pipe(v.string(), v.minLength(1)), v.pipe(v.string(), v.minLength(1))),
);

const environmentSchema = v.object({
  [environmentNames.sourceBucket]: v.pipe(v.string(), v.minLength(1)),
  [environmentNames.intermediateBucket]: v.pipe(v.string(), v.minLength(1)),
  [environmentNames.assetsPrefixes]: assetsPrefixes,
  [environmentNames.pendingScanPrefixes]: v.optional(pendingScanPrefixes, "{}"),
  [environmentNames.cacheTtlSeconds]: positiveInteger,
  [environmentNames.sizeBuckets]: sizeBuckets,
  [environmentNames.maxSourceBytes]: positiveInteger,
  [environmentNames.maxPixels]: positiveInteger,
  [environmentNames.maxOutputPixels]: positiveInteger,
  [environmentNames.minSourceToBucketRatio]: v.pipe(
    v.string(),
    v.transform(Number),
    v.number(),
    v.minValue(1),
  ),
  [environmentNames.maxAnimationFrames]: positiveInteger,
  [environmentNames.maxAnimationPixels]: positiveInteger,
});

export interface ImageOptimizerConfig {
  sourceBucket: string;
  intermediateBucket: string;
  assetsPrefixes: ReadonlyArray<string>;
  /**
   * Key prefix of the unscanned copy of the files under an assets prefix, for example
   * `{ public: "quarantine/public" }` makes `public/cat.jpg` wait as `quarantine/public/cat.jpg`.
   */
  pendingScanPrefixes?: Readonly<Record<string, string>>;
  cacheTtlSeconds: number;
  sizeBuckets: ReadonlyArray<number>;
  maxSourceBytes: number;
  maxPixels: number;
  maxOutputPixels: number;
  minSourceToBucketRatio: number;
  maxAnimationFrames: number;
  maxAnimationPixels: number;
}

/** Parses the environment of the image Lambda. Throws with all invalid variables listed. */
export function parseConfig(env: Record<string, string | undefined>): ImageOptimizerConfig {
  const result = v.safeParse(environmentSchema, env);
  if (!result.success) {
    throw new Error(`Invalid image optimizer environment: ${v.summarize(result.issues)}`);
  }
  const parsed = result.output;
  return {
    sourceBucket: parsed.SOURCE_BUCKET,
    intermediateBucket: parsed.INTERMEDIATE_BUCKET,
    assetsPrefixes: parsed.ASSETS_PREFIXES,
    pendingScanPrefixes: parsed.PENDING_SCAN_PREFIXES,
    cacheTtlSeconds: parsed.CACHE_TTL_SECONDS,
    sizeBuckets: parsed.SIZE_BUCKETS,
    maxSourceBytes: parsed.MAX_SOURCE_BYTES,
    maxPixels: parsed.MAX_PIXELS,
    maxOutputPixels: parsed.MAX_OUTPUT_PIXELS,
    minSourceToBucketRatio: parsed.MIN_SOURCE_TO_BUCKET_RATIO,
    maxAnimationFrames: parsed.MAX_ANIMATION_FRAMES,
    maxAnimationPixels: parsed.MAX_ANIMATION_PIXELS,
  };
}

const localEnvironmentSchema = v.object({
  [localEnvironmentNames.stagingBucket]: v.pipe(v.string(), v.minLength(1)),
  [localEnvironmentNames.scope]: v.pipe(v.string(), v.regex(scopePattern)),
  [localEnvironmentNames.iotEndpoint]: v.pipe(v.string(), v.minLength(1)),
  [localEnvironmentNames.requestTimeoutSeconds]: positiveInteger,
});

export interface LocalImagesConfig {
  stagingBucket: string;
  scope: string;
  iotEndpoint: string;
  requestTimeoutSeconds: number;
}

/** Parses the environment the dev variant of the image optimizer Lambda needs on top of `parseConfig`. */
export function parseLocalConfig(env: Record<string, string | undefined>): LocalImagesConfig {
  const result = v.safeParse(localEnvironmentSchema, env);
  if (!result.success) {
    throw new Error(`Invalid local images environment: ${v.summarize(result.issues)}`);
  }
  const parsed = result.output;
  return {
    stagingBucket: parsed.LOCAL_STAGING_BUCKET,
    scope: parsed.LOCAL_SCOPE,
    iotEndpoint: parsed.LOCAL_IOT_ENDPOINT,
    requestTimeoutSeconds: parsed.LOCAL_REQUEST_TIMEOUT_SECONDS,
  };
}
