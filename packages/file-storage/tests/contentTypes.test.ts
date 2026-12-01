import { describe, expect, it } from "bun:test";

import {
  assertContentTypeAllowed,
  defaultInlineContentTypes,
  extensionForContentType,
  matchesContentType,
  normalizeContentType,
} from "../src/contentTypes";

describe("normalizeContentType", () => {
  it("lowercases and strips parameters", () => {
    expect(normalizeContentType("Text/HTML; charset=UTF-8")).toBe("text/html");
  });

  it("rejects malformed values", () => {
    expect(() => normalizeContentType("nope")).toThrow("Invalid content type");
    expect(() => normalizeContentType("a/b\r\nx: y")).toThrow("Invalid content type");
    expect(() => normalizeContentType("")).toThrow("Invalid content type");
  });
});

describe("extensionForContentType", () => {
  it("maps known types and returns undefined otherwise", () => {
    expect(extensionForContentType("image/jpeg")).toBe("jpg");
    expect(extensionForContentType("application/pdf")).toBe("pdf");
    expect(extensionForContentType("application/x-unknown")).toBeUndefined();
  });
});

describe("matchesContentType", () => {
  it("matches exact types and type/* patterns", () => {
    expect(matchesContentType({ contentType: "image/png", patterns: ["image/*"] })).toBe(true);
    expect(matchesContentType({ contentType: "image/png", patterns: ["image/png"] })).toBe(true);
    expect(matchesContentType({ contentType: "video/mp4", patterns: ["image/*"] })).toBe(false);
  });

  it("keeps html and svg out of the default inline list", () => {
    expect(defaultInlineContentTypes).not.toContain("text/html");
    expect(defaultInlineContentTypes).not.toContain("image/svg+xml");
  });
});

describe("assertContentTypeAllowed", () => {
  it("allows anything without an allow list", () => {
    expect(() => assertContentTypeAllowed({ contentType: "text/html" })).not.toThrow();
  });

  it("throws for types outside the allow list", () => {
    expect(() =>
      assertContentTypeAllowed({ contentType: "text/html", allowedContentTypes: ["image/*"] }),
    ).toThrow("Content type not allowed: text/html");
  });
});
