import { describe, expect, it } from "bun:test";

import { parseConfig } from "../src/config";

const valid = {
  SOURCE_BUCKET: "source",
  INTERMEDIATE_BUCKET: "intermediates",
  ASSETS_PREFIXES: "assets",
  CACHE_TTL_SECONDS: "31536000",
  SIZE_BUCKETS: "500,1000,1500",
  MAX_SOURCE_BYTES: "52428800",
  MAX_PIXELS: "50000000",
  MAX_OUTPUT_PIXELS: "25000000",
  MIN_SOURCE_TO_BUCKET_RATIO: "1.5",
  MAX_ANIMATION_FRAMES: "300",
  MAX_ANIMATION_PIXELS: "300000000",
};

describe("parseConfig", () => {
  it("parses a valid environment", () => {
    expect(parseConfig(valid)).toEqual({
      sourceBucket: "source",
      intermediateBucket: "intermediates",
      assetsPrefixes: ["assets"],
      pendingScanPrefixes: {},
      cacheTtlSeconds: 31536000,
      sizeBuckets: [500, 1000, 1500],
      maxSourceBytes: 52428800,
      maxPixels: 50000000,
      maxOutputPixels: 25000000,
      minSourceToBucketRatio: 1.5,
      maxAnimationFrames: 300,
      maxAnimationPixels: 300000000,
    });
  });

  it("parses the pending scan prefixes", () => {
    expect(
      parseConfig({
        ...valid,
        PENDING_SCAN_PREFIXES: '{"public":"quarantine/public","private":"quarantine/private"}',
      }).pendingScanPrefixes,
    ).toEqual({ public: "quarantine/public", private: "quarantine/private" });
  });

  it("rejects invalid pending scan prefixes", () => {
    expect(() => parseConfig({ ...valid, PENDING_SCAN_PREFIXES: "not json" })).toThrow(
      "PENDING_SCAN_PREFIXES",
    );
    expect(() => parseConfig({ ...valid, PENDING_SCAN_PREFIXES: '{"public":""}' })).toThrow(
      "PENDING_SCAN_PREFIXES",
    );
    expect(() => parseConfig({ ...valid, PENDING_SCAN_PREFIXES: '{"public":1}' })).toThrow(
      "PENDING_SCAN_PREFIXES",
    );
  });

  it("parses several comma separated prefixes", () => {
    expect(
      parseConfig({ ...valid, ASSETS_PREFIXES: "public,private/docs" }).assetsPrefixes,
    ).toEqual(["public", "private/docs"]);
  });

  it("rejects empty prefixes", () => {
    expect(() => parseConfig({ ...valid, ASSETS_PREFIXES: "" })).toThrow("ASSETS_PREFIXES");
    expect(() => parseConfig({ ...valid, ASSETS_PREFIXES: "public,,private" })).toThrow(
      "ASSETS_PREFIXES",
    );
  });

  it("rejects a missing variable and names it", () => {
    const { SOURCE_BUCKET: _removed, ...rest } = valid;

    expect(() => parseConfig(rest)).toThrow("SOURCE_BUCKET");
  });

  it("rejects invalid numbers", () => {
    expect(() => parseConfig({ ...valid, CACHE_TTL_SECONDS: "0" })).toThrow("CACHE_TTL_SECONDS");
    expect(() => parseConfig({ ...valid, MAX_PIXELS: "abc" })).toThrow("MAX_PIXELS");
    expect(() => parseConfig({ ...valid, MAX_OUTPUT_PIXELS: "0" })).toThrow("MAX_OUTPUT_PIXELS");
    expect(() => parseConfig({ ...valid, MAX_OUTPUT_PIXELS: "1.5" })).toThrow("MAX_OUTPUT_PIXELS");
    expect(() => parseConfig({ ...valid, MIN_SOURCE_TO_BUCKET_RATIO: "0.5" })).toThrow(
      "MIN_SOURCE_TO_BUCKET_RATIO",
    );
  });

  it("rejects size buckets that are not ascending and unique", () => {
    expect(() => parseConfig({ ...valid, SIZE_BUCKETS: "1000,500" })).toThrow("SIZE_BUCKETS");
    expect(() => parseConfig({ ...valid, SIZE_BUCKETS: "500,500" })).toThrow("SIZE_BUCKETS");
    expect(() => parseConfig({ ...valid, SIZE_BUCKETS: "500,x" })).toThrow("SIZE_BUCKETS");
    expect(() => parseConfig({ ...valid, SIZE_BUCKETS: "" })).toThrow("SIZE_BUCKETS");
  });
});
