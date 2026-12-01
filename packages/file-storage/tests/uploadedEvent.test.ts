import { describe, expect, it } from "bun:test";

import { parseUploadedEvent } from "../index";

const identifier = `${"c".repeat(43)}.png`;

function event(
  key: string,
  overrides: Record<string, unknown> = {},
  detailType = "Object Created",
): unknown {
  return {
    "detail-type": detailType,
    source: "aws.s3",
    detail: {
      version: "0",
      bucket: { name: "bucket" },
      object: { key, size: 42, etag: "abc", sequencer: "1" },
      reason: "PutObject",
      ...overrides,
    },
  };
}

describe("parseUploadedEvent", () => {
  it("parses public and private events", () => {
    expect(parseUploadedEvent({ event: event(`public/${identifier}`) })).toEqual({
      identifier,
      access: "public",
      size: 42,
      etag: "abc",
    });
    expect(parseUploadedEvent({ event: event(`private/${identifier}`) })?.access).toBe("private");
  });

  it("supports custom prefixes", () => {
    const prefixes = { public: "pub", private: "priv" };
    expect(parseUploadedEvent({ event: event(`priv/${identifier}`), prefixes })?.access).toBe(
      "private",
    );
    expect(parseUploadedEvent({ event: event(`public/${identifier}`), prefixes })).toBeUndefined();
  });

  it("returns undefined for keys outside both prefixes", () => {
    expect(parseUploadedEvent({ event: event(`other/${identifier}`) })).toBeUndefined();
    expect(parseUploadedEvent({ event: event(identifier) })).toBeUndefined();
  });

  it("returns undefined for malformed identifiers", () => {
    expect(parseUploadedEvent({ event: event("public/photo.png") })).toBeUndefined();
    expect(parseUploadedEvent({ event: event(`public/../${identifier}`) })).toBeUndefined();
    expect(parseUploadedEvent({ event: event(`public/%`) })).toBeUndefined();
  });

  it("decodes URL-encoded keys", () => {
    const encoded = `public%2F${identifier}`;
    expect(parseUploadedEvent({ event: event(encoded) })?.identifier).toBe(identifier);
  });

  it("throws for events that are not Object Created or are malformed", () => {
    expect(() =>
      parseUploadedEvent({ event: event(`public/${identifier}`, {}, "Object Deleted") }),
    ).toThrow();
    expect(() => parseUploadedEvent({ event: {} })).toThrow();
    expect(() =>
      parseUploadedEvent({ event: event(`public/${identifier}`, { object: {} }) }),
    ).toThrow();
  });

  it("parses a multipart completion event", () => {
    const parsed = parseUploadedEvent({
      event: event(`private/${identifier}`, {
        reason: "CompleteMultipartUpload",
        object: {
          key: `private/${identifier}`,
          size: 10486994,
          etag: "6c9683bfb5f247046274cc58fb781d70-3",
          sequencer: "x",
        },
      }),
    });
    expect(parsed).toEqual({
      identifier,
      access: "private",
      size: 10486994,
      etag: "6c9683bfb5f247046274cc58fb781d70-3",
    });
  });
});
