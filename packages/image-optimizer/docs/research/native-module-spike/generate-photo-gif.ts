import { inflateSync } from "node:zlib";

import { applyPalette, GIFEncoder, quantize } from "gifenc";

const photo = await Bun.file(process.argv[2] ?? "photo.jpeg").bytes();
const width = 800;
const height = 450;
const frames = 24;
const encoder = GIFEncoder();
for (let frame = 0; frame < frames; frame++) {
  const brightness = 0.7 + 0.6 * (0.5 + 0.5 * Math.sin((frame / frames) * Math.PI * 2));
  const png = await new Bun.Image(photo)
    .resize(width, height, { fit: "fill" })
    .modulate({ brightness })
    .png()
    .bytes();
  const rgba = decodePng(png);
  const palette = quantize(rgba, 256);
  encoder.writeFrame(applyPalette(rgba, palette), width, height, { palette, delay: 60 });
}
encoder.finish();
await Bun.write(process.argv[3] ?? "photo.gif", encoder.bytes());

function decodePng(png: Uint8Array): Uint8Array {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  let pngWidth = 0;
  let pngHeight = 0;
  let colorType = 0;
  const data: Array<Uint8Array> = [];
  while (offset < png.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    if (type === "IHDR") {
      pngWidth = view.getUint32(offset + 8);
      pngHeight = view.getUint32(offset + 12);
      colorType = png[offset + 17] ?? 0;
    }
    if (type === "IDAT") data.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(data));
  const stride = pngWidth * channels;
  const out = new Uint8Array(pngWidth * pngHeight * 4);
  let previous = new Uint8Array(stride);
  for (let y = 0; y < pngHeight; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let index = 0; index < stride; index++) {
      const left = index >= channels ? (line[index - channels] ?? 0) : 0;
      const up = previous[index] ?? 0;
      const upLeft = index >= channels ? (previous[index - channels] ?? 0) : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      if (filter === 2) predictor = up;
      if (filter === 3) predictor = (left + up) >> 1;
      if (filter === 4) {
        const estimate = left + up - upLeft;
        const distanceLeft = Math.abs(estimate - left);
        const distanceUp = Math.abs(estimate - up);
        const distanceUpLeft = Math.abs(estimate - upLeft);
        predictor =
          distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft
            ? left
            : distanceUp <= distanceUpLeft
              ? up
              : upLeft;
      }
      line[index] = ((line[index] ?? 0) + predictor) & 255;
    }
    for (let x = 0; x < pngWidth; x++) {
      const target = (y * pngWidth + x) * 4;
      out[target] = line[x * channels] ?? 0;
      out[target + 1] = line[x * channels + 1] ?? 0;
      out[target + 2] = line[x * channels + 2] ?? 0;
      out[target + 3] = channels === 4 ? (line[x * channels + 3] ?? 255) : 255;
    }
    previous = line;
  }
  return out;
}
