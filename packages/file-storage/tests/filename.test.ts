import { describe, expect, it } from "bun:test";

import { contentDisposition, extensionFromFilename, sanitizeFilename } from "../src/filename";

describe("sanitizeFilename", () => {
  it("removes quotes, newlines and path separators", () => {
    expect(sanitizeFilename('a"b\r\nc/d\\e.png')).toBe("abcde.png");
  });

  it("falls back to file for empty results", () => {
    expect(sanitizeFilename("///")).toBe("file");
    expect(sanitizeFilename("..")).toBe("file");
  });

  it("caps the length at 255 characters", () => {
    expect(sanitizeFilename("a".repeat(400))).toHaveLength(255);
  });
});

describe("contentDisposition", () => {
  it("builds inline and attachment headers", () => {
    expect(contentDisposition({ filename: "cat.png", inline: true })).toBe(
      "inline; filename=\"cat.png\"; filename*=UTF-8''cat.png",
    );
    expect(
      contentDisposition({ filename: "cat.png", inline: false }).startsWith("attachment;"),
    ).toBe(true);
  });

  it("uses an ASCII fallback and percent-encoded UTF-8 for unicode names", () => {
    const header = contentDisposition({ filename: "příliš žluťoučký.pdf", inline: true });
    expect(header).toContain('filename="p__li_ _lu_ou_k_.pdf"');
    expect(header).toContain("filename*=UTF-8''p%C5%99%C3%ADli%C5%A1%20");
    expect(header).toMatch(/^[\x20-\x7e]+$/);
  });

  it("never lets quotes or newlines break out of the header", () => {
    const header = contentDisposition({ filename: 'x"; evil=1\r\nSet-Cookie: a', inline: false });
    expect(header).not.toContain("\r");
    expect(header).not.toContain("\n");
    expect(header.match(/"/g)).toHaveLength(2);
  });

  it("encodes characters that are special in RFC 5987", () => {
    expect(contentDisposition({ filename: "a'b(c)*.txt", inline: false })).toContain(
      "a%27b%28c%29%2A.txt",
    );
  });
});

describe("extensionFromFilename", () => {
  it("lowercases valid extensions", () => {
    expect(extensionFromFilename("Photo.JPG")).toBe("jpg");
  });

  it("returns undefined for missing or invalid extensions", () => {
    expect(extensionFromFilename("README")).toBeUndefined();
    expect(extensionFromFilename(".env")).toBeUndefined();
    expect(extensionFromFilename("a.tar-gz")).toBeUndefined();
    expect(extensionFromFilename("a.verylongextension")).toBeUndefined();
  });
});
