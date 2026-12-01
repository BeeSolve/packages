import { describe, expect, it } from "bun:test";

import { defaultUploadExpiry } from "../src/expiry";

describe("defaultUploadExpiry", () => {
  it("is 3600 when the size is unknown", () => {
    expect(defaultUploadExpiry({})).toBe(3600);
  });

  it("is at least 60 for small files", () => {
    expect(defaultUploadExpiry({ size: 1 })).toBe(60);
    expect(defaultUploadExpiry({ size: 10 * 1024 * 1024 })).toBe(60);
  });

  it("assumes 1 MiB/s for larger files", () => {
    expect(defaultUploadExpiry({ size: 600 * 1024 * 1024 })).toBe(600);
  });

  it("is capped at 604800", () => {
    expect(defaultUploadExpiry({ size: 5 * 1024 ** 4 })).toBe(604800);
  });
});
