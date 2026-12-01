import { readFileSync } from "node:fs";
const native = require("/t/gifmod.node");
const read = (name: string) => Buffer.from(readFileSync("/t/" + name));
const out: Record<string, unknown> = {};
const base = { width: 40, height: 30, webp: true, quality: 75 };
for (const name of ["animated-small.gif", "animated-small.webp"]) {
  const input = read(name);
  const cropped = native.transform(input, {
    ...base,
    webp: name.endsWith("webp"),
    cropX: 40,
    cropY: 30,
    cropWidth: 80,
    cropHeight: 60,
  });
  const flattened = native.transform(input, {
    ...base,
    webp: name.endsWith("webp"),
    width: 160,
    height: 120,
    background: 0xff0000ff,
  });
  const both = native.transform(input, {
    ...base,
    webp: name.endsWith("webp"),
    cropX: 0,
    cropY: 0,
    cropWidth: 80,
    cropHeight: 60,
    background: 0x00ff00ff,
  });
  out[name] = {
    cropped: native.inspect(cropped),
    flattenedInfo: native.inspect(flattened),
    flattenedAlpha: native.alphaStats(flattened, 0),
    flattenedPixel: native.pixel(flattened, 0, 0, 0),
    both: native.inspect(both),
    bothAlpha: native.alphaStats(both, 0),
    bothPixel: native.pixel(both, 0, 0, 0),
  };
}
const still = read("alpha.webp");
const croppedStill = native.crop(still, { x: 100, y: 50, width: 200, height: 100 });
const bun = await new Bun.Image(croppedStill).metadata();
out.stillCrop = { bun, bytes: croppedStill.length };
for (const [label, run] of [
  ["crop outside", () => native.crop(still, { x: 600, y: 300, width: 200, height: 100 })],
  ["crop zero", () => native.crop(still, { x: 0, y: 0, width: 0, height: 10 })],
  [
    "transform crop outside",
    () =>
      native.transform(read("animated-small.gif"), {
        ...base,
        cropX: 100,
        cropY: 100,
        cropWidth: 100,
        cropHeight: 100,
      }),
  ],
] as const) {
  try {
    run();
    out[label] = "returned";
  } catch (error) {
    out[label] = "threw: " + String(error);
  }
}
console.log(JSON.stringify(out, null, 1));
