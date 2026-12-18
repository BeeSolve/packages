export const environmentNames = {
  sourceBucket: "SOURCE_BUCKET",
  intermediateBucket: "INTERMEDIATE_BUCKET",
  assetsPrefixes: "ASSETS_PREFIXES",
  pendingScanPrefixes: "PENDING_SCAN_PREFIXES",
  cacheTtlSeconds: "CACHE_TTL_SECONDS",
  sizeBuckets: "SIZE_BUCKETS",
  maxSourceBytes: "MAX_SOURCE_BYTES",
  maxPixels: "MAX_PIXELS",
  maxOutputPixels: "MAX_OUTPUT_PIXELS",
  minSourceToBucketRatio: "MIN_SOURCE_TO_BUCKET_RATIO",
  maxAnimationFrames: "MAX_ANIMATION_FRAMES",
  maxAnimationPixels: "MAX_ANIMATION_PIXELS",
} as const;
