import { gunzipSync, inflateRawSync } from "node:zlib";

const maxLength = 10 * 1024 * 1024;
const maxZipEntries = 100;

export function decompressGzip(buffer: Buffer): string {
  assertInputSize(buffer);
  return gunzipSync(buffer, { maxOutputLength: maxLength }).toString("utf-8");
}

export function decompressZip(buffer: Buffer): string {
  assertInputSize(buffer);
  const xml = readXmlEntry(buffer);

  if (xml == null) {
    throw new Error("No XML file found in zip archive");
  }

  return xml.toString("utf-8");
}

export function decompress(buffer: Buffer, filename: string): string {
  assertInputSize(buffer);
  if (filename.endsWith(".gz")) {
    return decompressGzip(buffer);
  }
  if (filename.endsWith(".zip")) {
    return decompressZip(buffer);
  }
  return buffer.toString("utf-8");
}

function assertInputSize(buffer: Buffer): void {
  if (buffer.length > maxLength) {
    throw new Error(`Attachment exceeds ${maxLength} bytes`);
  }
}

function slice(buffer: Buffer, start: number, length: number): Buffer {
  if (start < 0 || length < 0 || start + length > buffer.length) {
    throw new Error("Invalid zip: data outside of archive");
  }
  return buffer.subarray(start, start + length);
}

function readXmlEntry(buffer: Buffer): Buffer | null {
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= 0; i--) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error("Invalid zip: cannot find End of Central Directory record");
  }

  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);

  if (totalEntries > maxZipEntries) {
    throw new Error(`Invalid zip: more than ${maxZipEntries} entries`);
  }

  let offset = centralDirOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("Invalid zip: bad central directory header");
    }

    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = slice(buffer, offset + 46, nameLength).toString("utf-8");
    const compressionMethod = buffer.readUInt16LE(offset + 10);

    if (uncompressedSize > maxLength) {
      throw new Error(`Invalid zip: entry exceeds ${maxLength} bytes`);
    }

    const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataOffset = localHeaderOffset + 30 + localNameLength + localExtraLength;

    if (name.endsWith(".xml")) {
      if (compressionMethod === 0) {
        return slice(buffer, dataOffset, uncompressedSize);
      }
      if (compressionMethod === 8) {
        return inflateRawSync(slice(buffer, dataOffset, compressedSize), {
          maxOutputLength: maxLength,
        });
      }
      throw new Error(`Unsupported zip compression method: ${compressionMethod}`);
    }

    offset += 46 + nameLength + extraLength + commentLength;
  }

  return null;
}
