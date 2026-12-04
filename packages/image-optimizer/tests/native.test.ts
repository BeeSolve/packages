import { beforeAll, describe, expect, it } from "bun:test";

import { nativeErrorKind } from "../src/native";
import type { NativeAnimationProps, NativeSteps } from "../src/native";
import { createAnimatedWebp, createGif, createSolidGif } from "./animations";
import type { Rgb } from "./animations";
import { createRgbaPng, decodePng, rgbaAt } from "./fixtures";
import { native } from "./nativeFixture";

beforeAll(() => {
  Bun.Image.backend = "bun";
});

const red: Rgb = [255, 0, 0];
const green: Rgb = [0, 255, 0];
const blue: Rgb = [0, 0, 255];

const limits = { maxFrames: 300, maxSourcePixels: 300_000_000 };

function threeColorGif(): Uint8Array {
  return createSolidGif({
    width: 8,
    height: 6,
    loopCount: 3,
    frames: [
      { color: red, delayCentiseconds: 10 },
      { color: green, delayCentiseconds: 20 },
      { color: blue, delayCentiseconds: 30 },
    ],
  });
}

function animate(props: Partial<NativeAnimationProps> & { input: Uint8Array }): Uint8Array {
  if (native == null) throw new Error("native module is not available");
  return native.transformAnimation({
    output: "gif",
    quality: 75,
    steps: {},
    ...limits,
    ...props,
  });
}

async function stillPixels(bytes: Uint8Array) {
  return decodePng(await new Bun.Image(bytes).png().bytes());
}

function throwsKind(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return nativeErrorKind(error);
  }
  return undefined;
}

describe.skipIf(native == null)("native module", () => {
  describe("inspect", () => {
    it("reads frame count, duration, loop count and size of a GIF from the header", () => {
      const info = native?.inspect(threeColorGif());
      expect(info).toEqual({
        format: "gif",
        width: 8,
        height: 6,
        frames: 3,
        animated: true,
        durationMs: 600,
        loopCount: 3,
      });
    });

    it("reads an animated WebP", async () => {
      const webp = await createAnimatedWebp({
        width: 4,
        height: 4,
        loopCount: 0,
        frames: [
          { width: 4, height: 4, pixel: () => [255, 0, 0, 255], delayMs: 40 },
          { width: 4, height: 4, pixel: () => [0, 255, 0, 255], delayMs: 60 },
        ],
      });
      expect(native?.inspect(webp)).toEqual({
        format: "webp",
        width: 4,
        height: 4,
        frames: 2,
        animated: true,
        durationMs: 100,
        loopCount: 0,
      });
    });

    it("reports a single frame GIF as not animated", () => {
      const info = native?.inspect(
        createSolidGif({ width: 2, height: 2, frames: [{ color: red, delayCentiseconds: 5 }] }),
      );
      expect(info?.animated).toBe(false);
      expect(info?.frames).toBe(1);
    });

    it("rejects other formats and broken input without crashing", () => {
      expect(throwsKind(() => native?.inspect(new TextEncoder().encode("not an image")))).toBe(
        "format",
      );
      expect(throwsKind(() => native?.inspect(threeColorGif().subarray(0, 40)))).toBe("decode");
    });
  });

  describe("transformAnimation", () => {
    it("resizes a GIF and keeps frames, durations and the loop count", () => {
      const output = animate({
        input: threeColorGif(),
        steps: { resizeWidth: 4, resizeHeight: 3 },
      });
      expect(native?.inspect(output)).toEqual({
        format: "gif",
        width: 4,
        height: 3,
        frames: 3,
        animated: true,
        durationMs: 600,
        loopCount: 3,
      });
    });

    it("converts a GIF to an animated WebP and back to a GIF", () => {
      const webp = animate({
        input: threeColorGif(),
        output: "webp",
        steps: { resizeWidth: 8, resizeHeight: 6 },
      });
      const webpInfo = native?.inspect(webp);
      expect(webpInfo?.format).toBe("webp");
      expect(webpInfo?.animated).toBe(true);
      expect(webpInfo?.frames).toBe(3);
      expect(webpInfo?.durationMs).toBe(600);
      expect(webpInfo?.loopCount).toBe(3);

      const gif = animate({ input: webp, output: "gif" });
      const gifInfo = native?.inspect(gif);
      expect(gifInfo?.format).toBe("gif");
      expect(gifInfo?.frames).toBe(3);
      expect(gifInfo?.durationMs).toBe(600);
    });

    it("produces the requested frame as a still", async () => {
      const second = animate({ input: threeColorGif(), output: "still", frameIndex: 1 });
      const pixels = await stillPixels(second);
      expect(rgbaAt({ pixels, x: 3, y: 2 })).toEqual([0, 255, 0, 255]);

      const first = animate({ input: threeColorGif(), output: "still" });
      expect(rgbaAt({ pixels: await stillPixels(first), x: 0, y: 0 })).toEqual([255, 0, 0, 255]);
    });

    it("rejects a frame index beyond the last frame", () => {
      expect(
        throwsKind(() => animate({ input: threeColorGif(), output: "still", frameIndex: 3 })),
      ).toBe("invalid");
    });

    it("clears only the rectangle of a frame with background disposal", async () => {
      const gif = createGif({
        width: 6,
        height: 6,
        palette: [red, blue, green],
        loopCount: 0,
        frames: [
          frameOf({ index: 0, left: 0, top: 0, size: 6, delay: 10, dispose: 0 }),
          frameOf({ index: 1, left: 0, top: 0, size: 2, delay: 10, dispose: 2 }),
          frameOf({ index: 2, left: 4, top: 4, size: 1, delay: 10, dispose: 0 }),
        ],
      });
      const pixels = await stillPixels(animate({ input: gif, output: "still", frameIndex: 2 }));
      expect(rgbaAt({ pixels, x: 0, y: 0 })[3]).toBe(0);
      expect(rgbaAt({ pixels, x: 1, y: 1 })[3]).toBe(0);
      expect(rgbaAt({ pixels, x: 3, y: 0 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 5, y: 5 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 4, y: 4 })).toEqual([0, 255, 0, 255]);
    });

    it("restores the previous canvas with previous disposal", async () => {
      const gif = createGif({
        width: 4,
        height: 4,
        palette: [red, blue, green],
        loopCount: 0,
        frames: [
          frameOf({ index: 0, left: 0, top: 0, size: 4, delay: 10, dispose: 0 }),
          frameOf({ index: 1, left: 1, top: 1, size: 2, delay: 10, dispose: 3 }),
          frameOf({ index: 2, left: 3, top: 3, size: 1, delay: 10, dispose: 0 }),
        ],
      });
      const middle = await stillPixels(animate({ input: gif, output: "still", frameIndex: 1 }));
      expect(rgbaAt({ pixels: middle, x: 1, y: 1 })).toEqual([0, 0, 255, 255]);
      const last = await stillPixels(animate({ input: gif, output: "still", frameIndex: 2 }));
      expect(rgbaAt({ pixels: last, x: 1, y: 1 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels: last, x: 3, y: 3 })).toEqual([0, 255, 0, 255]);
    });

    it("keeps transparent pixels transparent through resize and both formats", async () => {
      const webp = await createAnimatedWebp({
        width: 4,
        height: 4,
        loopCount: 0,
        frames: [
          {
            width: 4,
            height: 4,
            pixel: ({ x }) => (x < 2 ? [0, 0, 0, 0] : [255, 0, 0, 255]),
            delayMs: 50,
          },
          {
            width: 4,
            height: 4,
            pixel: ({ x }) => (x < 2 ? [0, 0, 0, 0] : [0, 0, 255, 255]),
            delayMs: 50,
          },
        ],
      });
      const asGif = animate({ input: webp, output: "gif" });
      const gifPixels = await stillPixels(animate({ input: asGif, output: "still" }));
      expect(rgbaAt({ pixels: gifPixels, x: 0, y: 0 })[3]).toBe(0);
      expectNear({ actual: rgbaAt({ pixels: gifPixels, x: 3, y: 3 }), expected: [255, 0, 0, 255] });

      const asWebp = animate({ input: asGif, output: "webp" });
      const webpPixels = await stillPixels(animate({ input: asWebp, output: "still" }));
      expect(rgbaAt({ pixels: webpPixels, x: 0, y: 0 })[3]).toBe(0);
    });

    it("writes later GIF frames of an opaque animation as differences", async () => {
      const width = 40;
      const height = 40;
      const frames = Array.from({ length: 6 }, (_, index) => ({
        indices: Uint8Array.from({ length: width * height }, (_, position) => {
          const x = position % width;
          const y = Math.floor(position / width);
          return x === index * 2 && y === index * 2 ? 1 : 0;
        }),
        left: 0,
        top: 0,
        width,
        height,
        delayCentiseconds: 10,
        dispose: 0 as const,
      }));
      const gif = createGif({ width, height, palette: [red, blue], frames, loopCount: 0 });
      const output = animate({ input: gif });
      expect(output.length).toBeLessThan(gif.length);
      const last = await stillPixels(animate({ input: output, output: "still", frameIndex: 5 }));
      expectNear({ actual: rgbaAt({ pixels: last, x: 10, y: 10 }), expected: [0, 0, 255, 255] });
      expectNear({ actual: rgbaAt({ pixels: last, x: 0, y: 0 }), expected: [255, 0, 0, 255] });
      expectNear({ actual: rgbaAt({ pixels: last, x: 5, y: 5 }), expected: [255, 0, 0, 255] });
    });

    it("applies rotate, flip, crop, pad and background in that order", async () => {
      const gif = quadrantGif();
      const rotated = await stillPixels(
        animate({ input: gif, output: "still", steps: { rotate: 90 } }),
      );
      expect(rgbaAt({ pixels: rotated, x: 0, y: 0 })).toEqual(blue.concat(255));

      const swapped = animate({ input: threeColorGif(), steps: { rotate: 90 } });
      expect(native?.inspect(swapped)).toMatchObject({ width: 6, height: 8 });

      const flipped = await stillPixels(
        animate({ input: gif, output: "still", steps: { flip: "h" } }),
      );
      expect(rgbaAt({ pixels: flipped, x: 0, y: 0 })).toEqual(green.concat(255));

      const cropped = await stillPixels(
        animate({
          input: gif,
          output: "still",
          steps: { crop: { x: 2, y: 0, width: 2, height: 2 } },
        }),
      );
      expect(cropped.width).toBe(2);
      expect(rgbaAt({ pixels: cropped, x: 0, y: 0 })).toEqual(green.concat(255));

      const padded = await stillPixels(
        animate({
          input: gif,
          output: "still",
          steps: {
            pad: { width: 6, height: 6, anchorX: 1, anchorY: 1 },
            background: 0x336699ff,
          },
        }),
      );
      expect(padded.width).toBe(6);
      expect(rgbaAt({ pixels: padded, x: 0, y: 0 })).toEqual([0x33, 0x66, 0x99, 255]);
      expect(rgbaAt({ pixels: padded, x: 2, y: 2 })).toEqual(red.concat(255));
    });

    it("rejects frame counts and pixel totals over the limits", () => {
      expect(throwsKind(() => animate({ input: threeColorGif(), maxFrames: 2 }))).toBe("limit");
      expect(throwsKind(() => animate({ input: threeColorGif(), maxSourcePixels: 100 }))).toBe(
        "limit",
      );
    });

    it("rejects invalid and oversized targets instead of crashing", () => {
      const input = threeColorGif();
      const resize = (size: number): NativeSteps => ({ resizeWidth: size, resizeHeight: size });
      expect(throwsKind(() => animate({ input, steps: resize(0) }))).toBe("invalid");
      expect(throwsKind(() => animate({ input, steps: resize(70_000) }))).toBe("invalid");
      expect(throwsKind(() => animate({ input, steps: resize(16_000) }))).toBe("limit");
      expect(throwsKind(() => animate({ input, steps: { rotate: 45 } }))).toBe("invalid");
      expect(
        throwsKind(() => animate({ input, steps: { crop: { x: 5, y: 0, width: 8, height: 6 } } })),
      ).toBe("invalid");
    });

    it("reports undecodable input", () => {
      expect(throwsKind(() => animate({ input: threeColorGif().subarray(0, 60) }))).toBe("decode");
      expect(throwsKind(() => animate({ input: new Uint8Array([1, 2, 3]) }))).toBe("format");
    });
  });

  describe("encodeWebp", () => {
    function gradient(props: { width: number; height: number; alpha: number }): Uint8Array {
      return createRgbaPng({
        width: props.width,
        height: props.height,
        pixel: ({ x, y }) => [
          (x * 255) / props.width,
          (y * 255) / props.height,
          ((x + y) * 7) % 256,
          props.alpha,
        ],
      });
    }

    function encodeWebp(props: { input: Uint8Array; quality: number; partitionLimit: number }) {
      if (native == null) throw new Error("native module is not available");
      return native.encodeWebp(props);
    }

    it("encodes a PNG as lossy WebP of the same size", async () => {
      const output = encodeWebp({
        input: gradient({ width: 96, height: 64, alpha: 255 }),
        quality: 80,
        partitionLimit: 0,
      });
      const metadata = await new Bun.Image(output).metadata();
      expect([metadata.format, metadata.width, metadata.height]).toEqual(["webp", 96, 64]);
      const pixels = decodePng(await new Bun.Image(output).png().bytes());
      expect(Math.abs((rgbaAt({ pixels, x: 90, y: 2 })[0] ?? 0) - (90 * 255) / 96)).toBeLessThan(
        12,
      );
    });

    it("keeps the alpha channel", async () => {
      const output = encodeWebp({
        input: gradient({ width: 32, height: 32, alpha: 100 }),
        quality: 90,
        partitionLimit: 0,
      });
      const pixels = decodePng(await new Bun.Image(output).png().bytes());
      expect(Math.abs((rgbaAt({ pixels, x: 5, y: 5 })[3] ?? 0) - 100)).toBeLessThanOrEqual(2);
    });

    it("produces a smaller file at a lower quality", () => {
      const input = gradient({ width: 128, height: 128, alpha: 255 });
      const high = encodeWebp({ input, quality: 95, partitionLimit: 0 });
      const low = encodeWebp({ input, quality: 20, partitionLimit: 0 });
      expect(low.length).toBeLessThan(high.length);
    });

    it("accepts a partition limit and still decodes", async () => {
      const output = encodeWebp({
        input: gradient({ width: 64, height: 64, alpha: 255 }),
        quality: 75,
        partitionLimit: 70,
      });
      expect((await new Bun.Image(output).metadata()).width).toBe(64);
    });

    it("rejects input that is not a PNG and settings out of range", () => {
      expect(
        throwsKind(() =>
          encodeWebp({ input: new TextEncoder().encode("nope"), quality: 75, partitionLimit: 0 }),
        ),
      ).toBe("decode");
      expect(
        throwsKind(() =>
          encodeWebp({
            input: gradient({ width: 8, height: 8, alpha: 255 }),
            quality: 75,
            partitionLimit: 101,
          }),
        ),
      ).toBe("invalid");
    });
  });

  describe("compose", () => {
    function stillPng(props: { width: number; height: number }): Uint8Array {
      return createRgbaPng({
        width: props.width,
        height: props.height,
        pixel: ({ x }) => (x < props.width / 2 ? [255, 0, 0, 255] : [0, 0, 255, 128]),
      });
    }

    it("crops a rectangle", async () => {
      const output = native?.compose({
        input: stillPng({ width: 8, height: 4 }),
        steps: { crop: { x: 2, y: 1, width: 4, height: 2 } },
      });
      const pixels = await stillPixels(output ?? new Uint8Array());
      expect([pixels.width, pixels.height]).toEqual([4, 2]);
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 3, y: 1 })[2]).toBe(255);
    });

    it("pads onto a canvas with a background colour at an anchor", async () => {
      const output = native?.compose({
        input: stillPng({ width: 4, height: 4 }),
        steps: {
          pad: { width: 8, height: 6, anchorX: 0, anchorY: 1 },
          background: 0xffffffff,
        },
      });
      const pixels = await stillPixels(output ?? new Uint8Array());
      expect([pixels.width, pixels.height]).toEqual([8, 6]);
      expect(rgbaAt({ pixels, x: 7, y: 0 })).toEqual([255, 255, 255, 255]);
      expect(rgbaAt({ pixels, x: 0, y: 2 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 0, y: 1 })).toEqual([255, 255, 255, 255]);
    });

    it("pads with transparency when no background is given", async () => {
      const output = native?.compose({
        input: stillPng({ width: 4, height: 4 }),
        steps: { pad: { width: 6, height: 6, anchorX: 0.5, anchorY: 0.5 } },
      });
      const pixels = await stillPixels(output ?? new Uint8Array());
      expect(rgbaAt({ pixels, x: 0, y: 0 })[3]).toBe(0);
      expect(rgbaAt({ pixels, x: 1, y: 1 })).toEqual([255, 0, 0, 255]);
    });

    it("flattens partial transparency onto the background", async () => {
      const output = native?.compose({
        input: stillPng({ width: 4, height: 2 }),
        steps: { background: 0xffffffff },
      });
      const pixels = await stillPixels(output ?? new Uint8Array());
      const [red, green, blueChannel, alpha] = rgbaAt({ pixels, x: 3, y: 0 });
      expect(alpha).toBe(255);
      expect(red).toBeGreaterThan(120);
      expect(green).toBeGreaterThan(120);
      expect(blueChannel).toBe(255);
    });

    it("rotates, flips and resizes", async () => {
      const output = native?.compose({
        input: stillPng({ width: 8, height: 4 }),
        steps: { rotate: 90, flip: "v", resizeWidth: 2, resizeHeight: 4 },
      });
      const pixels = await stillPixels(output ?? new Uint8Array());
      expect([pixels.width, pixels.height]).toEqual([2, 4]);
    });

    it("rejects a crop outside the image and a canvas smaller than the image", async () => {
      const input = stillPng({ width: 4, height: 4 });
      expect(
        throwsKind(() =>
          native?.compose({ input, steps: { crop: { x: 3, y: 0, width: 3, height: 3 } } }),
        ),
      ).toBe("invalid");
      expect(
        throwsKind(() =>
          native?.compose({
            input,
            steps: { pad: { width: 3, height: 4, anchorX: 0, anchorY: 0 } },
          }),
        ),
      ).toBe("invalid");
      expect(
        throwsKind(() => native?.compose({ input: new Uint8Array([1, 2, 3]), steps: {} })),
      ).toBe("decode");
    });
  });
});

function expectNear(props: { actual: Array<number>; expected: Array<number>; tolerance?: number }) {
  props.expected.forEach((value, index) => {
    expect(Math.abs((props.actual[index] ?? 0) - value)).toBeLessThanOrEqual(props.tolerance ?? 12);
  });
}

interface FrameOfProps {
  index: number;
  left: number;
  top: number;
  size: number;
  delay: number;
  dispose: 0 | 1 | 2 | 3;
}

function frameOf(props: FrameOfProps) {
  return {
    indices: new Uint8Array(props.size * props.size).fill(props.index),
    left: props.left,
    top: props.top,
    width: props.size,
    height: props.size,
    delayCentiseconds: props.delay,
    dispose: props.dispose,
  };
}

function quadrantGif(): Uint8Array {
  const indices = Uint8Array.from({ length: 16 }, (_, position) => {
    const x = position % 4;
    const y = Math.floor(position / 4);
    if (y < 2) return x < 2 ? 0 : 1;
    return x < 2 ? 2 : 0;
  });
  return createGif({
    width: 4,
    height: 4,
    palette: [red, green, blue],
    loopCount: 0,
    frames: [
      { indices, left: 0, top: 0, width: 4, height: 4, delayCentiseconds: 10, dispose: 0 },
      { indices, left: 0, top: 0, width: 4, height: 4, delayCentiseconds: 10, dispose: 0 },
    ],
  });
}
