import { describe, expect, it } from "bun:test";

import { createIdentifier, defaultPrefixes, objectKey, parseIdentifier } from "../src/identifier";

describe("createIdentifier", () => {
  it("has 43 base64url characters and the extension", () => {
    const identifier = createIdentifier({ contentType: "image/png", filename: "a.jpg" });
    expect(identifier).toMatch(/^[A-Za-z0-9_-]{43}\.png$/);
  });

  it("falls back to the filename extension, then bin", () => {
    expect(createIdentifier({ contentType: "application/x-foo", filename: "a.FOO" })).toEndWith(
      ".foo",
    );
    expect(createIdentifier({ contentType: "application/x-foo", filename: "a" })).toEndWith(".bin");
  });

  it("is unique", () => {
    const identifiers = new Set(
      Array.from({ length: 500 }, () =>
        createIdentifier({ contentType: "image/png", filename: "a.png" }),
      ),
    );
    expect(identifiers.size).toBe(500);
  });
});

describe("parseIdentifier", () => {
  const random = "a".repeat(43);

  it("accepts a valid identifier", () => {
    expect(parseIdentifier(`${random}.jpg`)).toBe(`${random}.jpg`);
  });

  it("rejects traversal, wrong length and uppercase extensions", () => {
    expect(() => parseIdentifier("../x")).toThrow("Invalid identifier");
    expect(() => parseIdentifier(`../${random}.jpg`)).toThrow("Invalid identifier");
    expect(() => parseIdentifier(`${"a".repeat(42)}.jpg`)).toThrow("Invalid identifier");
    expect(() => parseIdentifier(`${random}.JPG`)).toThrow("Invalid identifier");
    expect(() => parseIdentifier(`${random}.jpg/x`)).toThrow("Invalid identifier");
  });
});

describe("objectKey", () => {
  const identifier = `${"b".repeat(43)}.png`;

  it("uses the prefix of each access level", () => {
    expect(objectKey({ identifier, access: "public", prefixes: defaultPrefixes })).toBe(
      `public/${identifier}`,
    );
    expect(objectKey({ identifier, access: "private", prefixes: defaultPrefixes })).toBe(
      `private/${identifier}`,
    );
  });

  it("supports custom prefixes and validates the identifier", () => {
    const prefixes = { public: "p", private: "q" };
    expect(objectKey({ identifier, access: "private", prefixes })).toBe(`q/${identifier}`);
    expect(() => objectKey({ identifier: "../x", access: "public", prefixes })).toThrow();
  });
});
