import { applyPalette, GIFEncoder, quantize } from "gifenc";
const size = 2000,
  frames = 30;
const encoder = GIFEncoder();
for (let f = 0; f < frames; f++) {
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      rgba[i] = (x + f * 20) % 256;
      rgba[i + 1] = (y * 2) % 256;
      rgba[i + 2] = ((x ^ y) + f) % 256;
      rgba[i + 3] = 255;
    }
  const palette = quantize(rgba, 256);
  encoder.writeFrame(applyPalette(rgba, palette), size, size, { palette, delay: 50 });
}
encoder.finish();
await Bun.write("/tmp/big.gif", encoder.bytes());
