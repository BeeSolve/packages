/** Pixel size of an image as the optimizer sees it, after EXIF orientation. */
export interface ImageDimensions {
  width: number;
  height: number;
}

export type ImageHeaderResult =
  | { kind: "dimensions"; dimensions: ImageDimensions }
  | { kind: "truncated" }
  | { kind: "unsupported" };

/**
 * Reads the pixel size of a JPEG, PNG, WebP (lossy, lossless, extended, animated) or GIF from the
 * first bytes of the file. JPEG sizes are swapped for EXIF orientations 5 to 8. Returns `undefined`
 * for other formats, garbage and headers cut off before the size is known.
 */
export function parseImageDimensions(bytes: Uint8Array): ImageDimensions | undefined {
  const result = inspectImageHeader(bytes);
  return result.kind === "dimensions" ? result.dimensions : undefined;
}

/** Like `parseImageDimensions`, but tells a cut off header apart from an unsupported file. */
export function inspectImageHeader(bytes: Uint8Array): ImageHeaderResult {
  if (startsWith(bytes, jpegMagic)) return inspectJpeg(bytes);
  if (startsWith(bytes, pngMagic)) return inspectPng(bytes);
  if (startsWith(bytes, riffMagic) && matchesAt(bytes, 8, webpMagic)) return inspectWebp(bytes);
  if (startsWith(bytes, gif87Magic) || startsWith(bytes, gif89Magic)) return inspectGif(bytes);
  if (bytes.length < minimumSniffBytes && isPrefixOfAnyMagic(bytes)) return { kind: "truncated" };
  return { kind: "unsupported" };
}

const jpegMagic = [0xff, 0xd8, 0xff];
const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const riffMagic = [0x52, 0x49, 0x46, 0x46];
const webpMagic = [0x57, 0x45, 0x42, 0x50];
const gif87Magic = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61];
const gif89Magic = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
const exifMagic = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
const minimumSniffBytes = 12;

const startFrameMarkers = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);
const orientationTag = 0x0112;

function inspectJpeg(bytes: Uint8Array): ImageHeaderResult {
  let offset = 2;
  let orientation = 1;
  while (true) {
    while (bytes[offset] === 0xff && bytes[offset + 1] === 0xff) offset++;
    if (offset + 2 > bytes.length) return { kind: "truncated" };
    if (bytes[offset] !== 0xff) return { kind: "unsupported" };
    const marker = bytes[offset + 1] ?? 0;
    offset += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return { kind: "unsupported" };
    if (offset + 2 > bytes.length) return { kind: "truncated" };
    const length = readUint16({ bytes, offset, littleEndian: false });
    if (length < 2) return { kind: "unsupported" };
    const segmentEnd = offset + length;
    if (segmentEnd > bytes.length) return { kind: "truncated" };
    if (startFrameMarkers.has(marker)) {
      if (length < 7) return { kind: "unsupported" };
      const height = readUint16({ bytes, offset: offset + 3, littleEndian: false });
      const width = readUint16({ bytes, offset: offset + 5, littleEndian: false });
      return oriented({ width, height, orientation });
    }
    if (marker === 0xe1 && matchesAt(bytes, offset + 2, exifMagic)) {
      orientation = readExifOrientation({ bytes, tiffStart: offset + 8, segmentEnd }) ?? 1;
    }
    offset = segmentEnd;
  }
}

function oriented(props: {
  width: number;
  height: number;
  orientation: number;
}): ImageHeaderResult {
  if (props.width === 0 || props.height === 0) return { kind: "unsupported" };
  const swap = props.orientation >= 5 && props.orientation <= 8;
  const dimensions = swap
    ? { width: props.height, height: props.width }
    : { width: props.width, height: props.height };
  return { kind: "dimensions", dimensions };
}

function readExifOrientation(props: {
  bytes: Uint8Array;
  tiffStart: number;
  segmentEnd: number;
}): number | undefined {
  const { bytes, tiffStart, segmentEnd } = props;
  if (tiffStart + 8 > segmentEnd) return undefined;
  const first = bytes[tiffStart];
  const second = bytes[tiffStart + 1];
  const littleEndian = first === 0x49 && second === 0x49;
  const bigEndian = first === 0x4d && second === 0x4d;
  if (!littleEndian && !bigEndian) return undefined;
  if (readUint16({ bytes, offset: tiffStart + 2, littleEndian }) !== 0x002a) return undefined;
  const ifdStart = tiffStart + readUint32({ bytes, offset: tiffStart + 4, littleEndian });
  if (ifdStart + 2 > segmentEnd) return undefined;
  const entryCount = readUint16({ bytes, offset: ifdStart, littleEndian });
  for (let index = 0; index < entryCount; index++) {
    const entry = ifdStart + 2 + index * 12;
    if (entry + 12 > segmentEnd) return undefined;
    if (readUint16({ bytes, offset: entry, littleEndian }) !== orientationTag) continue;
    const value = readUint16({ bytes, offset: entry + 8, littleEndian });
    return value >= 1 && value <= 8 ? value : undefined;
  }
  return undefined;
}

function inspectPng(bytes: Uint8Array): ImageHeaderResult {
  if (bytes.length < 24) return { kind: "truncated" };
  if (!matchesAt(bytes, 12, [0x49, 0x48, 0x44, 0x52])) return { kind: "unsupported" };
  const width = readUint32({ bytes, offset: 16, littleEndian: false });
  const height = readUint32({ bytes, offset: 20, littleEndian: false });
  return oriented({ width, height, orientation: 1 });
}

function inspectGif(bytes: Uint8Array): ImageHeaderResult {
  if (bytes.length < 10) return { kind: "truncated" };
  const width = readUint16({ bytes, offset: 6, littleEndian: true });
  const height = readUint16({ bytes, offset: 8, littleEndian: true });
  return oriented({ width, height, orientation: 1 });
}

function inspectWebp(bytes: Uint8Array): ImageHeaderResult {
  if (bytes.length < 30) return { kind: "truncated" };
  const chunk = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);
  if (chunk === "VP8 ") {
    if (!matchesAt(bytes, 23, [0x9d, 0x01, 0x2a])) return { kind: "unsupported" };
    const width = readUint16({ bytes, offset: 26, littleEndian: true }) & 0x3fff;
    const height = readUint16({ bytes, offset: 28, littleEndian: true }) & 0x3fff;
    return oriented({ width, height, orientation: 1 });
  }
  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) return { kind: "unsupported" };
    const packed = readUint32({ bytes, offset: 21, littleEndian: true });
    const width = (packed & 0x3fff) + 1;
    const height = ((packed >>> 14) & 0x3fff) + 1;
    return oriented({ width, height, orientation: 1 });
  }
  if (chunk === "VP8X") {
    const width = readUint24({ bytes, offset: 24 }) + 1;
    const height = readUint24({ bytes, offset: 27 }) + 1;
    return oriented({ width, height, orientation: 1 });
  }
  return { kind: "unsupported" };
}

function startsWith(bytes: Uint8Array, magic: ReadonlyArray<number>): boolean {
  return matchesAt(bytes, 0, magic);
}

function matchesAt(bytes: Uint8Array, offset: number, magic: ReadonlyArray<number>): boolean {
  return magic.every((value, index) => bytes[offset + index] === value);
}

function isPrefixOfAnyMagic(bytes: Uint8Array): boolean {
  return [jpegMagic, pngMagic, riffMagic, gif87Magic, gif89Magic].some((magic) =>
    bytes.every((value, index) => index >= magic.length || value === magic[index]),
  );
}

function readUint16(props: { bytes: Uint8Array; offset: number; littleEndian: boolean }): number {
  const first = props.bytes[props.offset] ?? 0;
  const second = props.bytes[props.offset + 1] ?? 0;
  return props.littleEndian ? first | (second << 8) : (first << 8) | second;
}

function readUint24(props: { bytes: Uint8Array; offset: number }): number {
  const { bytes, offset } = props;
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function readUint32(props: { bytes: Uint8Array; offset: number; littleEndian: boolean }): number {
  const { bytes, offset, littleEndian } = props;
  const low = readUint16({ bytes, offset: littleEndian ? offset : offset + 2, littleEndian });
  const high = readUint16({ bytes, offset: littleEndian ? offset + 2 : offset, littleEndian });
  return high * 0x10000 + low;
}
