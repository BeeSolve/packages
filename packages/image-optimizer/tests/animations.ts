import { createRgbaPng } from "./fixtures";

export type Rgb = [number, number, number];

export interface GifFrameProps {
  indices: Uint8Array;
  left: number;
  top: number;
  width: number;
  height: number;
  delayCentiseconds: number;
  dispose: 0 | 1 | 2 | 3;
  transparentIndex?: number;
}

export interface CreateGifProps {
  width: number;
  height: number;
  palette: ReadonlyArray<Rgb>;
  frames: ReadonlyArray<GifFrameProps>;
  loopCount: number;
}

/**
 * Writes a GIF without LZW compression: a clear code every 250 pixels keeps the code size at
 * 9 bits, so any decoder reads it and the encoder stays trivial. The minimum code size is 8,
 * the global colour table has just enough entries for the palette.
 */
export function createGif(props: CreateGifProps): Uint8Array {
  const out: Array<number> = [...ascii("GIF89a")];
  const tableBits = Math.max(1, Math.ceil(Math.log2(Math.max(2, props.palette.length))));
  out.push(...uint16(props.width), ...uint16(props.height), 0x80 | 0x70 | (tableBits - 1), 0, 0);
  for (let index = 0; index < 1 << tableBits; index++) {
    out.push(...(props.palette[index] ?? [0, 0, 0]));
  }
  out.push(0x21, 0xff, 0x0b, ...ascii("NETSCAPE2.0"), 0x03, 0x01, ...uint16(props.loopCount), 0);
  for (const frame of props.frames) {
    const transparent = frame.transparentIndex != null;
    out.push(0x21, 0xf9, 0x04, (frame.dispose << 2) | (transparent ? 1 : 0));
    out.push(...uint16(frame.delayCentiseconds), frame.transparentIndex ?? 0, 0);
    out.push(0x2c, ...uint16(frame.left), ...uint16(frame.top));
    out.push(...uint16(frame.width), ...uint16(frame.height), 0, 8);
    const data = lzwWithoutCompression(frame.indices);
    for (let offset = 0; offset < data.length; offset += 255) {
      const block = data.subarray(offset, offset + 255);
      out.push(block.length, ...block);
    }
    out.push(0);
  }
  out.push(0x3b);
  return new Uint8Array(out);
}

function lzwWithoutCompression(indices: Uint8Array): Uint8Array {
  const bytes: Array<number> = [];
  let buffer = 0;
  let bits = 0;
  const emit = (code: number) => {
    buffer |= code << bits;
    bits += 9;
    while (bits >= 8) {
      bytes.push(buffer & 0xff);
      buffer >>= 8;
      bits -= 8;
    }
  };
  emit(256);
  indices.forEach((value, index) => {
    if (index > 0 && index % 250 === 0) emit(256);
    emit(value);
  });
  emit(257);
  if (bits > 0) bytes.push(buffer & 0xff);
  return new Uint8Array(bytes);
}

export interface SolidFrame {
  color: Rgb;
  delayCentiseconds: number;
}

export interface SolidGifProps {
  width: number;
  height: number;
  frames: ReadonlyArray<SolidFrame>;
  loopCount?: number;
}

/** A GIF of full-canvas solid colour frames, one palette entry per frame. */
export function createSolidGif(props: SolidGifProps): Uint8Array {
  return createGif({
    width: props.width,
    height: props.height,
    palette: props.frames.map((frame) => frame.color),
    loopCount: props.loopCount ?? 0,
    frames: props.frames.map((frame, index) => ({
      indices: new Uint8Array(props.width * props.height).fill(index),
      left: 0,
      top: 0,
      width: props.width,
      height: props.height,
      delayCentiseconds: frame.delayCentiseconds,
      dispose: 0,
    })),
  });
}

export interface AnimatedWebpFrame {
  width: number;
  height: number;
  pixel: (position: { x: number; y: number }) => [number, number, number, number];
  delayMs: number;
}

export interface AnimatedWebpProps {
  width: number;
  height: number;
  frames: ReadonlyArray<AnimatedWebpFrame>;
  loopCount: number;
}

/**
 * Builds an animated WebP from lossless stills encoded by `Bun.Image`, which cannot write
 * animations itself.
 */
export async function createAnimatedWebp(props: AnimatedWebpProps): Promise<Uint8Array> {
  const frames: Array<Uint8Array> = [];
  for (const frame of props.frames) {
    const still = await new Bun.Image(
      createRgbaPng({ width: frame.width, height: frame.height, pixel: frame.pixel }),
    )
      .webp({ lossless: true })
      .bytes();
    frames.push(
      riffChunk(
        "ANMF",
        concat([
          uint24(0),
          uint24(0),
          uint24(frame.width - 1),
          uint24(frame.height - 1),
          uint24(frame.delayMs),
          new Uint8Array([0b10]),
          ...imageChunks(still),
        ]),
      ),
    );
  }
  const header = concat([
    new Uint8Array([0x12, 0, 0, 0]),
    uint24(props.width - 1),
    uint24(props.height - 1),
  ]);
  const body = concat([
    new TextEncoder().encode("WEBP"),
    riffChunk("VP8X", header),
    riffChunk("ANIM", new Uint8Array([0, 0, 0, 0, ...uint16(props.loopCount)])),
    ...frames,
  ]);
  return concat([new TextEncoder().encode("RIFF"), uint32(body.length), body]);
}

function imageChunks(webp: Uint8Array): Array<Uint8Array> {
  const chunks: Array<Uint8Array> = [];
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  let offset = 12;
  while (offset + 8 <= webp.length) {
    const type = String.fromCharCode(...webp.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + (size % 2);
    if (type === "ALPH" || type === "VP8 " || type === "VP8L") {
      chunks.push(webp.subarray(offset, end));
    }
    offset = end;
  }
  return chunks;
}

function riffChunk(type: string, data: Uint8Array): Uint8Array {
  const padded = data.length % 2 === 0 ? data : concat([data, new Uint8Array([0])]);
  return concat([new TextEncoder().encode(type), uint32(data.length), padded]);
}

function uint16(value: number): [number, number] {
  return [value & 0xff, (value >> 8) & 0xff];
}

function uint24(value: number): Uint8Array {
  return new Uint8Array([value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff]);
}

function uint32(value: number): Uint8Array {
  return new Uint8Array([
    value & 0xff,
    (value >> 8) & 0xff,
    (value >> 16) & 0xff,
    (value >> 24) & 0xff,
  ]);
}

function ascii(text: string): Array<number> {
  return Array.from(text, (character) => character.charCodeAt(0));
}

function concat(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
