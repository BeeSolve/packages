import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = import.meta.dir;
const t0 = performance.now();
const native = require(join(dir, "gifmod.node"));
const loadMs = Math.round((performance.now() - t0) * 100) / 100;
const fixture = (name) => readFileSync(join(dir, name));
const peakMB = () => Math.round(process.resourceUsage().maxRSS / 1024);
let invocations = 0;

function timed(fn) {
  const start = performance.now();
  const value = fn();
  return { value, ms: Math.round(performance.now() - start) };
}

function transform(name, input, width, height, webp) {
  const { value, ms } = timed(() =>
    native.transform(Buffer.from(input), { width, height, webp, quality: 75 }),
  );
  const before = native.inspect(Buffer.from(input));
  const after = native.inspect(value);
  return {
    name,
    ms,
    peakMB: peakMB(),
    inBytes: input.length,
    outBytes: value.length,
    ratio: Math.round((value.length / input.length) * 100) + "%",
    input: before,
    output: after,
    checks: {
      frames: before.frames === after.frames,
      dimensions: after.width === width && after.height === height,
      durationWithin5pct:
        Math.abs(before.durationMs - after.durationMs) <= Math.max(20, before.durationMs * 0.05),
      loop: before.loopCount === after.loopCount,
      animated: before.animated === after.animated,
    },
    output_buffer: value,
  };
}

function strip(result) {
  const { output_buffer: _output, ...rest } = result;
  return rest;
}

function functional() {
  const results = [];
  const largeGif = fixture("animated-large.gif");
  const largeWebp = fixture("animated-large.webp");
  const smallGif = fixture("animated-small.gif");
  const smallWebp = fixture("animated-small.webp");
  const still = fixture("still.gif");

  const cases = [
    ["gif->gif 640x360 to 320x180", largeGif, 320, 180, false],
    ["gif->webp 640x360 to 320x180", largeGif, 320, 180, true],
    ["gif->gif upscale 160x120 to 320x240", smallGif, 320, 240, false],
    ["gif->webp 160x120 to 80x60", smallGif, 80, 60, true],
    ["webp->webp 640x360 to 320x180", largeWebp, 320, 180, true],
    ["webp->gif 640x360 to 320x180", largeWebp, 320, 180, false],
    ["webp->webp 160x120 to 80x60", smallWebp, 80, 60, true],
    ["webp->gif 160x120 to 80x60", smallWebp, 80, 60, false],
    ["still gif->gif to half", still, null, null, false],
  ];
  const outputs = {};
  for (const [name, input, width, height, webp] of cases) {
    try {
      const info = native.inspect(Buffer.from(input));
      const w = width ?? Math.max(1, Math.round(info.width / 2));
      const h = height ?? Math.max(1, Math.round(info.height / 2));
      const result = transform(name, input, w, h, webp);
      outputs[name] = result.output_buffer;
      results.push(strip(result));
    } catch (error) {
      results.push({ name, error: String(error) });
    }
  }

  const transparency = [];
  for (const [label, input, format] of [
    ["animated-small.gif", smallGif, false],
    ["animated-small.webp", smallWebp, true],
  ]) {
    try {
      const out = native.transform(Buffer.from(input), {
        width: 80,
        height: 60,
        webp: format,
        quality: 75,
      });
      const outGif = native.transform(Buffer.from(input), {
        width: 80,
        height: 60,
        webp: !format,
        quality: 75,
      });
      transparency.push({
        label,
        inputAlpha: native.alphaStats(Buffer.from(input), 0),
        sameFormatAlpha: native.alphaStats(out, 0),
        otherFormatAlpha: native.alphaStats(outGif, 0),
        inputCorner: native.pixel(Buffer.from(input), 0, 0, 0),
        sameFormatCorner: native.pixel(out, 0, 0, 0),
        otherFormatCorner: native.pixel(outGif, 0, 0, 0),
        inputCentre: native.pixel(Buffer.from(input), 0, 80, 60),
        sameFormatCentre: native.pixel(out, 0, 40, 30),
        otherFormatCentre: native.pixel(outGif, 0, 40, 30),
      });
    } catch (error) {
      transparency.push({ label, error: String(error) });
    }
  }
  return { results, transparency };
}

async function pad() {
  const results = [];
  const alpha = fixture("alpha.png");
  const source = await new Bun.Image(alpha)
    .resize(300, 300, { fit: "inside", withoutEnlargement: true })
    .webp({ lossless: true })
    .bytes();
  const meta = await new Bun.Image(alpha).metadata();
  const anchors = [
    ["top-left", 0, 0],
    ["centre", 0.5, 0.5],
    ["bottom-right", 1, 1],
  ];
  for (const [label, anchorX, anchorY] of anchors) {
    for (const [bgLabel, background] of [
      ["opaque white", 0xffffffff],
      ["transparent", 0x00000000],
    ]) {
      try {
        const start = performance.now();
        const padded = native.pad(Buffer.from(source), {
          width: 500,
          height: 500,
          background,
          anchorX,
          anchorY,
        });
        const ms = Math.round(performance.now() - start);
        const info = await new Bun.Image(padded).metadata();
        const jpegStart = performance.now();
        const jpeg = await new Bun.Image(padded).jpeg({ quality: 75 }).bytes();
        const pngStart = performance.now();
        const png = await new Bun.Image(padded).png().bytes();
        const placeholder = (await new Bun.Image(padded).placeholder()).slice(0, 30);
        results.push({
          label: label + ", bg " + bgLabel,
          padMs: ms,
          jpegMs: Math.round(pngStart - jpegStart),
          pngMs: Math.round(performance.now() - pngStart),
          paddedBytes: padded.length,
          jpegBytes: jpeg.length,
          pngBytes: png.length,
          metadata: info,
          corner: native.pixel(padded, 0, 0, 0),
          oppositeCorner: native.pixel(padded, 0, 499, 499),
          centre: native.pixel(padded, 0, 250, 250),
          placeholder,
        });
      } catch (error) {
        results.push({ label: label + ", bg " + bgLabel, error: String(error) });
      }
    }
  }
  return { sourceMetadata: meta, results };
}

async function largePad() {
  const synthetic = await new Bun.Image(fixture("alpha.png"))
    .resize(3000, 2000, { fit: "fill" })
    .webp({ lossless: true })
    .bytes();
  const start = performance.now();
  const padded = native.pad(Buffer.from(synthetic), {
    width: 3000,
    height: 3000,
    background: 0xffffffff,
    anchorX: 0.5,
    anchorY: 0.5,
  });
  const padMs = Math.round(performance.now() - start);
  const jpegStart = performance.now();
  const jpeg = await new Bun.Image(padded).jpeg({ quality: 75 }).bytes();
  return {
    inputLosslessWebpBytes: synthetic.length,
    paddedLosslessWebpBytes: padded.length,
    padMs,
    jpegMs: Math.round(performance.now() - jpegStart),
    jpegBytes: jpeg.length,
    peakMB: peakMB(),
  };
}

function performanceCase() {
  const big = fixture("big.gif");
  const results = [];
  for (const [label, width, height, webp] of [
    ["big gif 30x2000x2000 -> gif 500", 500, 500, false],
    ["big gif 30x2000x2000 -> webp 500", 500, 500, true],
    ["big gif 30x2000x2000 -> webp 1000", 1000, 1000, true],
  ]) {
    try {
      results.push(strip(transform(label, big, width, height, webp)));
    } catch (error) {
      results.push({ label, error: String(error) });
    }
  }
  return results;
}

function bigWebp() {
  const big = fixture("big.gif");
  const intermediate = native.transform(Buffer.from(big), {
    width: 1000,
    height: 1000,
    webp: true,
    quality: 75,
  });
  const results = [];
  for (const [label, width, height, webp] of [
    ["generated 30x1000x1000 webp -> webp 500", 500, 500, true],
    ["generated 30x1000x1000 webp -> gif 500", 500, 500, false],
  ]) {
    try {
      results.push(strip(transform(label, intermediate, width, height, webp)));
    } catch (error) {
      results.push({ label, error: String(error) });
    }
  }
  return { generatedWebpBytes: intermediate.length, results };
}

function errors(index) {
  const results = [];
  const attempts = [
    [
      "empty buffer",
      () => native.transform(Buffer.alloc(0), { width: 10, height: 10, webp: false, quality: 75 }),
    ],
    [
      "garbage bytes",
      () =>
        native.transform(Buffer.from("not an image at all"), {
          width: 10,
          height: 10,
          webp: false,
          quality: 75,
        }),
    ],
    [
      "truncated gif (half)",
      () =>
        native.transform(Buffer.from(fixture("animated-large.gif").subarray(0, 24000)), {
          width: 100,
          height: 56,
          webp: false,
          quality: 75,
        }),
    ],
    [
      "truncated webp (half)",
      () =>
        native.transform(Buffer.from(fixture("animated-large.webp").subarray(0, 20000)), {
          width: 100,
          height: 56,
          webp: true,
          quality: 75,
        }),
    ],
    [
      "target 0x0",
      () =>
        native.transform(Buffer.from(fixture("animated-small.gif")), {
          width: 0,
          height: 0,
          webp: false,
          quality: 75,
        }),
    ],
    [
      "target 70000x70000 gif",
      () =>
        native.transform(Buffer.from(fixture("animated-small.gif")), {
          width: 70000,
          height: 70000,
          webp: false,
          quality: 75,
        }),
    ],
    ["inspect garbage", () => native.inspect(Buffer.from("garbage"))],
    ["inspect png", () => native.inspect(fixture("alpha.png"))],
    ["inspect still lossless webp", () => native.inspect(fixture("alpha.webp"))],
    [
      "pad source larger than box",
      () =>
        native.pad(fixture("alpha.webp"), {
          width: 10,
          height: 10,
          background: 0xff,
          anchorX: 0,
          anchorY: 0,
        }),
    ],
    [
      "pad garbage",
      () =>
        native.pad(Buffer.from("garbage"), {
          width: 10,
          height: 10,
          background: 0xff,
          anchorX: 0,
          anchorY: 0,
        }),
    ],
  ];
  if (index == null) return attempts.map(([label]) => label);
  for (const [label, run] of [attempts[index]]) {
    try {
      const value = run();
      results.push({ label, outcome: "returned", detail: value?.length ?? value });
    } catch (error) {
      results.push({
        label,
        outcome: "threw",
        message: String(error?.message ?? error).slice(0, 120),
      });
    }
  }
  return results;
}

function photo() {
  const input = fixture("photo.gif");
  const results = [];
  for (const [label, width, height, webp] of [
    ["photo gif 800x450 -> gif 400", 400, 225, false],
    ["photo gif 800x450 -> webp 400", 400, 225, true],
    ["photo gif 800x450 -> gif 200", 200, 113, false],
    ["photo gif 800x450 -> webp 200", 200, 113, true],
    ["photo gif 800x450 -> gif 800 (same size)", 800, 450, false],
    ["photo gif 800x450 -> webp 800 (same size)", 800, 450, true],
  ]) {
    try {
      results.push(strip(transform(label, input, width, height, webp)));
    } catch (error) {
      results.push({ label, error: String(error) });
    }
  }
  const asWebp = native.transform(Buffer.from(input), {
    width: 800,
    height: 450,
    webp: true,
    quality: 75,
  });
  for (const [label, width, height, webp] of [
    ["photo webp 800x450 -> webp 400", 400, 225, true],
    ["photo webp 800x450 -> gif 400", 400, 225, false],
  ]) {
    try {
      results.push(strip(transform(label, asWebp, width, height, webp)));
    } catch (error) {
      results.push({ label, error: String(error) });
    }
  }
  return results;
}

async function photoPad() {
  const original = fixture("photo.jpeg");
  const meta = await new Bun.Image(original).metadata();
  const out = { originalBytes: original.length, metadata: meta, results: [] };
  for (const edge of [500, 1000, 1500]) {
    const decodeStart = performance.now();
    const lossless = await new Bun.Image(original)
      .resize(edge, edge, { fit: "inside" })
      .webp({ lossless: true })
      .bytes();
    const decodeMs = Math.round(performance.now() - decodeStart);
    const padStart = performance.now();
    const padded = native.pad(Buffer.from(lossless), {
      width: edge,
      height: edge,
      background: 0xffffffff,
      anchorX: 0.5,
      anchorY: 0.5,
    });
    const padMs = Math.round(performance.now() - padStart);
    const jpegStart = performance.now();
    const jpeg = await new Bun.Image(padded).jpeg({ quality: 75 }).bytes();
    out.results.push({
      box: edge + "x" + edge,
      bunResizeAndLosslessMs: decodeMs,
      losslessBytes: lossless.length,
      padMs,
      paddedBytes: padded.length,
      jpegMs: Math.round(performance.now() - jpegStart),
      jpegBytes: jpeg.length,
      peakMB: peakMB(),
    });
  }
  return out;
}

function detection() {
  const files = [
    "animated-large.gif",
    "animated-large.webp",
    "animated-small.gif",
    "animated-small.webp",
    "still.gif",
    "alpha.webp",
    "big.gif",
    "photo.gif",
  ];
  return files.map((name) => {
    const input = fixture(name);
    const timedInspect = timed(() => {
      try {
        return native.inspect(Buffer.from(input));
      } catch (error) {
        return { error: String(error) };
      }
    });
    return { name, bytes: input.length, ms: timedInspect.ms, info: timedInspect.value };
  });
}

export const handler = async (event) => {
  invocations += 1;
  const header = {
    bun: Bun.version,
    invocation: invocations,
    moduleLoadMs: loadMs,
    memoryMB: process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE,
    exports: Object.keys(native),
  };
  const which = event?.case ?? "functional";
  let body;
  if (which === "functional") body = functional();
  else if (which === "pad") body = await pad();
  else if (which === "largePad") body = await largePad();
  else if (which === "performance") body = performanceCase();
  else if (which === "bigWebp") body = bigWebp();
  else if (which === "errors") body = errors(event.index);
  else if (which === "photo") body = photo();
  else if (which === "photoPad") body = await photoPad();
  else if (which === "detection") body = detection();
  else body = { error: "unknown case" };
  return {
    statusCode: 200,
    body: JSON.stringify({ ...header, case: which, peakMB: peakMB(), body }),
  };
};
