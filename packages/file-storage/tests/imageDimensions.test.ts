import { describe, expect, it } from "bun:test";
import { deflateSync } from "node:zlib";

import { S3Client } from "@aws-sdk/client-s3";

import { createFileStorage, parseImageDimensions } from "../index";

const identifier = `${"a".repeat(43)}.jpg`;

describe("parseImageDimensions", () => {
  it("reads real JPEG, PNG and WebP files made by Bun.Image", async () => {
    const png = await realImage({ width: 123, height: 45, format: "png" });
    expect(parseImageDimensions(png)).toEqual({ width: 123, height: 45 });
    expect(
      parseImageDimensions(await realImage({ width: 123, height: 45, format: "jpeg" })),
    ).toEqual({ width: 123, height: 45 });
    expect(
      parseImageDimensions(await realImage({ width: 123, height: 45, format: "webp" })),
    ).toEqual({ width: 123, height: 45 });
  });

  it("reads hand built lossy, lossless and extended (animated) WebP headers", () => {
    expect(parseImageDimensions(webp({ chunk: "VP8 ", width: 640, height: 480 }))).toEqual({
      width: 640,
      height: 480,
    });
    expect(parseImageDimensions(webp({ chunk: "VP8L", width: 16384, height: 3 }))).toEqual({
      width: 16384,
      height: 3,
    });
    expect(
      parseImageDimensions(webp({ chunk: "VP8X", width: 4000, height: 3000, animated: true })),
    ).toEqual({ width: 4000, height: 3000 });
  });

  it("reads the logical screen of a GIF", () => {
    const bytes = new Uint8Array([...ascii("GIF89a"), 0x2c, 0x01, 0x90, 0x00, 0, 0, 0]);
    expect(parseImageDimensions(bytes)).toEqual({ width: 300, height: 144 });
  });

  it("skips APPn segments and returns the stored size without orientation", () => {
    const bytes = jpeg({ width: 800, height: 600, segments: [app({ marker: 0xe0, size: 14 })] });
    expect(parseImageDimensions(bytes)).toEqual({ width: 800, height: 600 });
  });

  it("swaps width and height for EXIF orientations 5 to 8 only", () => {
    for (const orientation of [1, 2, 3, 4]) {
      const bytes = jpeg({ width: 800, height: 600, segments: [exif({ orientation })] });
      expect(parseImageDimensions(bytes)).toEqual({ width: 800, height: 600 });
    }
    for (const orientation of [5, 6, 7, 8]) {
      const bytes = jpeg({ width: 800, height: 600, segments: [exif({ orientation })] });
      expect(parseImageDimensions(bytes)).toEqual({ width: 600, height: 800 });
    }
  });

  it("reads big endian EXIF", () => {
    const bytes = jpeg({
      width: 800,
      height: 600,
      segments: [exif({ orientation: 6, littleEndian: false })],
    });
    expect(parseImageDimensions(bytes)).toEqual({ width: 600, height: 800 });
  });

  it("swaps the size of a real JPEG with an inserted orientation 6 APP1", async () => {
    const real = await realImage({ width: 200, height: 100, format: "jpeg" });
    const bytes = insertAfterSoi({ jpeg: real, segment: exif({ orientation: 6 }) });
    expect(parseImageDimensions(bytes)).toEqual({ width: 100, height: 200 });
  });

  it("ignores an unknown orientation value and a broken EXIF block", () => {
    expect(
      parseImageDimensions(jpeg({ width: 8, height: 6, segments: [exif({ orientation: 9 })] })),
    ).toEqual({ width: 8, height: 6 });
    const broken = app({ marker: 0xe1, size: 40, payloadPrefix: [...ascii("Exif"), 0, 0, 0x49] });
    expect(parseImageDimensions(jpeg({ width: 8, height: 6, segments: [broken] }))).toEqual({
      width: 8,
      height: 6,
    });
  });

  it("returns undefined for truncated headers, garbage, empty input and other formats", async () => {
    const real = await realImage({ width: 50, height: 50, format: "jpeg" });
    expect(parseImageDimensions(real.slice(0, 10))).toBeUndefined();
    const png = await realImage({ width: 50, height: 50, format: "png" });
    expect(parseImageDimensions(png.slice(0, 20))).toBeUndefined();
    expect(parseImageDimensions(new Uint8Array())).toBeUndefined();
    expect(parseImageDimensions(new Uint8Array(100).fill(0x41))).toBeUndefined();
    expect(parseImageDimensions(new TextEncoder().encode("<svg></svg>"))).toBeUndefined();
    expect(parseImageDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeUndefined();
  });

  it("returns undefined for zero dimensions", () => {
    expect(parseImageDimensions(jpeg({ width: 0, height: 5, segments: [] }))).toBeUndefined();
  });
});

describe("readImageDimensions", () => {
  it("reads with one ranged GetObject of 64 KiB on the prefixed key", async () => {
    const { storage, sent } = setup({
      objects: { [`public/${identifier}`]: jpeg({ width: 800, height: 600, segments: [] }) },
    });
    expect(await storage.readImageDimensions({ identifier, access: "public" })).toEqual({
      width: 800,
      height: 600,
    });
    expect(sent).toEqual([
      {
        name: "GetObjectCommand",
        Bucket: "bucket",
        Key: `public/${identifier}`,
        Range: "bytes=0-65535",
      },
    ]);
  });

  it("uses the private prefix and custom prefixes", async () => {
    const { storage, sent } = setup({
      prefixes: { public: "pub", private: "priv" },
      objects: { [`priv/${identifier}`]: jpeg({ width: 3, height: 2, segments: [] }) },
    });
    expect(await storage.readImageDimensions({ identifier, access: "private" })).toEqual({
      width: 3,
      height: 2,
    });
    expect(sent[0]?.Key).toBe(`priv/${identifier}`);
  });

  it("retries with larger ranges when large APP segments push the frame header out", async () => {
    const segments = [
      app({ marker: 0xe2, size: 65_000 }),
      app({ marker: 0xe2, size: 65_000 }),
      exif({ orientation: 6 }),
    ];
    const { storage, sent } = setup({
      objects: { [`public/${identifier}`]: jpeg({ width: 800, height: 600, segments }) },
    });
    expect(await storage.readImageDimensions({ identifier, access: "public" })).toEqual({
      width: 600,
      height: 800,
    });
    expect(sent.map((entry) => entry.Range)).toEqual(["bytes=0-65535", "bytes=0-262143"]);
  });

  it("goes up to 1 MiB and then gives up", async () => {
    const segments = Array.from({ length: 15 }, () => app({ marker: 0xe2, size: 65_000 }));
    const { storage, sent } = setup({
      objects: { [`public/${identifier}`]: jpeg({ width: 8, height: 6, segments }) },
    });
    expect(await storage.readImageDimensions({ identifier, access: "public" })).toEqual({
      width: 8,
      height: 6,
    });
    expect(sent.map((entry) => entry.Range)).toEqual([
      "bytes=0-65535",
      "bytes=0-262143",
      "bytes=0-1048575",
    ]);
    const tooLarge = Array.from({ length: 30 }, () => app({ marker: 0xe2, size: 65_000 }));
    const second = setup({
      objects: { [`public/${identifier}`]: jpeg({ width: 8, height: 6, segments: tooLarge }) },
    });
    expect(
      await second.storage.readImageDimensions({ identifier, access: "public" }),
    ).toBeUndefined();
    expect(second.sent).toHaveLength(3);
  });

  it("does not retry when the whole object is already read", async () => {
    const whole = jpeg({ width: 8, height: 6, segments: [] }).slice(0, 12);
    const { storage, sent } = setup({ objects: { [`public/${identifier}`]: whole } });
    expect(await storage.readImageDimensions({ identifier, access: "public" })).toBeUndefined();
    expect(sent).toHaveLength(1);
  });

  it("returns undefined for non-images without retrying", async () => {
    const { storage, sent } = setup({
      objects: { [`public/${identifier}`]: new TextEncoder().encode("hello".repeat(30_000)) },
    });
    expect(await storage.readImageDimensions({ identifier, access: "public" })).toBeUndefined();
    expect(sent).toHaveLength(1);
  });

  it("returns undefined for an empty object", async () => {
    const { storage } = setup({ objects: { [`public/${identifier}`]: new Uint8Array() } });
    expect(await storage.readImageDimensions({ identifier, access: "public" })).toBeUndefined();
  });

  it("throws a clear error for a missing object", async () => {
    const { storage } = setup({ objects: {} });
    await fails(
      storage.readImageDimensions({ identifier, access: "public" }),
      `File not found: public/${identifier}`,
    );
  });

  it("rejects invalid identifiers and access levels before calling S3", async () => {
    const { storage, sent } = setup({ objects: {} });
    await fails(
      storage.readImageDimensions({ identifier: "../secret.jpg", access: "public" }),
      "Invalid identifier",
    );
    // @ts-expect-error access must be a known level
    await fails(storage.readImageDimensions({ identifier, access: "other" }), "");
    expect(sent).toHaveLength(0);
  });
});

interface Sent {
  name: string;
  Bucket: unknown;
  Key: unknown;
  Range: unknown;
}

function setup(props: {
  objects: Record<string, Uint8Array>;
  prefixes?: { public: string; private: string };
}) {
  const sent: Array<Sent> = [];
  const s3 = new S3Client({
    region: "eu-central-1",
    credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret" },
  });
  Object.assign(s3, {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const { Bucket, Key, Range } = command.input;
      sent.push({ name: command.constructor.name, Bucket, Key, Range });
      const object = typeof Key === "string" ? props.objects[Key] : undefined;
      if (object == null) throw Object.assign(new Error("missing"), { name: "NoSuchKey" });
      const end = Number(String(Range).split("-")[1]) + 1;
      return { Body: { transformToByteArray: async () => object.slice(0, end) } };
    },
  });
  const storage = createFileStorage({
    s3,
    bucketName: "bucket",
    baseUrl: "https://example.cloudfront.net",
    prefixes: props.prefixes,
  });
  return { sent, storage };
}

async function realImage(props: {
  width: number;
  height: number;
  format: "png" | "jpeg" | "webp";
}): Promise<Uint8Array> {
  const png = solidPng(props);
  if (props.format === "png") return png;
  const image = new Bun.Image(png);
  if (props.format === "jpeg") return image.jpeg({ quality: 80 }).bytes();
  return image.webp({ quality: 80 }).bytes();
}

function solidPng(props: { width: number; height: number }): Uint8Array {
  const stride = props.width * 3 + 1;
  const raw = new Uint8Array(stride * props.height);
  for (let row = 0; row < props.height; row++) raw.fill(180, row * stride + 1, (row + 1) * stride);
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, props.width);
  view.setUint32(4, props.height);
  header[8] = 8;
  header[9] = 2;
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...pngChunk("IHDR", header),
    ...pngChunk("IDAT", deflateSync(raw)),
    ...pngChunk("IEND", new Uint8Array()),
  ]);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const body = new Uint8Array([...typeBytes, ...data]);
  const out = new Uint8Array(body.length + 8);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(body.length + 4, Bun.hash.crc32(body));
  return out;
}

function ascii(text: string): Array<number> {
  return Array.from(text, (character) => character.charCodeAt(0));
}

function uint16(value: number): Array<number> {
  return [(value >> 8) & 0xff, value & 0xff];
}

function app(props: {
  marker: number;
  size: number;
  payloadPrefix?: Array<number>;
}): Array<number> {
  const payload = [...(props.payloadPrefix ?? [])];
  while (payload.length < props.size - 2) payload.push(0);
  return [0xff, props.marker, ...uint16(props.size), ...payload.slice(0, props.size - 2)];
}

function exif(props: { orientation: number; littleEndian?: boolean }): Array<number> {
  const little = props.littleEndian ?? true;
  const u16 = (value: number) => (little ? [value & 0xff, value >> 8] : [value >> 8, value & 0xff]);
  const tiff = [
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(0x002a),
    ...(little ? [8, 0, 0, 0] : [0, 0, 0, 8]),
    ...u16(1),
    ...u16(0x0112),
    ...u16(3),
    ...(little ? [1, 0, 0, 0] : [0, 0, 0, 1]),
    ...u16(props.orientation),
    0,
    0,
    0,
    0,
    0,
    0,
  ];
  const payload = [...ascii("Exif"), 0, 0, ...tiff];
  return [0xff, 0xe1, ...uint16(payload.length + 2), ...payload];
}

function jpeg(props: {
  width: number;
  height: number;
  segments: Array<Array<number>>;
}): Uint8Array {
  const frame = [0xff, 0xc0, ...uint16(17), 8, ...uint16(props.height), ...uint16(props.width), 3];
  frame.push(1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
  return new Uint8Array([0xff, 0xd8, ...props.segments.flat(), ...frame, 0xff, 0xd9]);
}

function insertAfterSoi(props: { jpeg: Uint8Array; segment: Array<number> }): Uint8Array {
  return new Uint8Array([...props.jpeg.slice(0, 2), ...props.segment, ...props.jpeg.slice(2)]);
}

function webp(props: {
  chunk: "VP8 " | "VP8L" | "VP8X";
  width: number;
  height: number;
  animated?: boolean;
}): Uint8Array {
  const body = new Uint8Array(40);
  const view = new DataView(body.buffer);
  if (props.chunk === "VP8 ") {
    body.set([0x9d, 0x01, 0x2a], 3);
    view.setUint16(6, props.width, true);
    view.setUint16(8, props.height, true);
  } else if (props.chunk === "VP8L") {
    body[0] = 0x2f;
    view.setUint32(1, ((props.height - 1) << 14) | (props.width - 1), true);
  } else {
    body[0] = props.animated === true ? 0x02 : 0x00;
    const width = props.width - 1;
    const height = props.height - 1;
    body.set([width & 0xff, (width >> 8) & 0xff, (width >> 16) & 0xff], 4);
    body.set([height & 0xff, (height >> 8) & 0xff, (height >> 16) & 0xff], 7);
  }
  return new Uint8Array([
    ...ascii("RIFF"),
    0,
    0,
    0,
    0,
    ...ascii("WEBP"),
    ...ascii(props.chunk),
    40,
    0,
    0,
    0,
    ...body,
  ]);
}

async function fails(promise: Promise<unknown>, message?: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    if (message != null && message !== "") expect(String(error)).toContain(message);
    return;
  }
  throw new Error("Expected the promise to reject");
}
