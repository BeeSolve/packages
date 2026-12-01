import { beforeAll, describe, expect, it } from "bun:test";

import { defaultMinSourceToBucketRatio, defaultSizeBuckets } from "../src/buckets";
import { parseParams } from "../src/params";
import { processImage } from "../src/pipeline";
import type { PipelineConfig } from "../src/pipeline";
import { createAnimatedWebp, createGif, createSolidGif } from "./animations";
import { createFakeSource, createFakeStore } from "./fakes";
import type { FakeFile } from "./fakes";
import { createPixelPng, createRgbaPng, decodePng, rgbaAt } from "./fixtures";
import { native } from "./nativeFixture";

beforeAll(() => {
  Bun.Image.backend = "bun";
});

const config: PipelineConfig = {
  cacheTtlSeconds: 3600,
  sizeBuckets: defaultSizeBuckets,
  maxSourceBytes: 10_000_000,
  maxPixels: 50_000_000,
  minSourceToBucketRatio: defaultMinSourceToBucketRatio,
  maxAnimationFrames: 300,
  maxAnimationPixels: 300_000_000,
};

interface RunProps {
  bytes: Uint8Array;
  contentType: string;
  query?: string;
  accept?: string;
  withNative?: boolean;
  settings?: Partial<PipelineConfig>;
}

async function run(props: RunProps): Promise<Response> {
  const file: FakeFile = { bytes: props.bytes, contentType: props.contentType, etag: '"etag-1"' };
  return processImage({
    source: createFakeSource({ image: file }).source,
    store: createFakeStore().store,
    key: "image",
    params: parseParams(props.query ?? ""),
    accept: props.accept,
    config: { ...config, ...props.settings },
    native: props.withNative === false ? undefined : native,
  });
}

async function pixelsOf(response: Response) {
  return decodePng(new Uint8Array(await response.arrayBuffer()));
}

const colors = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
] as const;

function threeFrameGif(): Uint8Array {
  return createSolidGif({
    width: 8,
    height: 6,
    loopCount: 0,
    frames: colors.map((color) => ({ color: [...color], delayCentiseconds: 10 })),
  });
}

describe.skipIf(native == null)("animated images", () => {
  it("converts a GIF to an animated WebP for browsers that accept WebP", async () => {
    const response = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      accept: "image/webp",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    expect(response.headers.get("X-Image-Optimizer")).toBe("optimized");
    expect(response.headers.get("Vary")).toBe("Accept");
    const info = native?.inspect(new Uint8Array(await response.arrayBuffer()));
    expect(info).toMatchObject({ format: "webp", animated: true, frames: 3, durationMs: 300 });
  });

  it("keeps the GIF format without WebP support and resizes every frame", async () => {
    const response = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      query: "w=4",
    });
    expect(response.headers.get("Content-Type")).toBe("image/gif");
    const info = native?.inspect(new Uint8Array(await response.arrayBuffer()));
    expect(info).toMatchObject({ format: "gif", width: 4, height: 3, frames: 3, durationMs: 300 });
  });

  it("converts an animated WebP and keeps it animated", async () => {
    const webp = await createAnimatedWebp({
      width: 8,
      height: 8,
      loopCount: 0,
      frames: [
        { width: 8, height: 8, pixel: () => [255, 0, 0, 255], delayMs: 50 },
        { width: 8, height: 8, pixel: () => [0, 0, 255, 255], delayMs: 50 },
      ],
    });
    const response = await run({ bytes: webp, contentType: "image/webp", query: "w=4&fit=max" });
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    const info = native?.inspect(new Uint8Array(await response.arrayBuffer()));
    expect(info).toMatchObject({ format: "webp", width: 4, height: 4, frames: 2 });
  });

  it("uses the first frame for JPEG and PNG output", async () => {
    const jpeg = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      query: "fm=jpg",
    });
    expect(jpeg.headers.get("Content-Type")).toBe("image/jpeg");
    const png = await run({ bytes: threeFrameGif(), contentType: "image/gif", query: "fm=png" });
    expect(rgbaAt({ pixels: await pixelsOf(png), x: 1, y: 1 })).toEqual([255, 0, 0, 255]);
  });

  it("writes a single frame GIF as a regular WebP still", async () => {
    const still = createSolidGif({
      width: 8,
      height: 6,
      frames: [{ color: [255, 0, 0], delayCentiseconds: 10 }],
    });
    const response = await run({ bytes: still, contentType: "image/gif", accept: "image/webp" });
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(await new Bun.Image(bytes).metadata()).toMatchObject({ width: 8, height: 6 });
  });

  it("returns a placeholder data URL of the first frame", async () => {
    const response = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      query: "placeholder=1",
    });
    expect(response.headers.get("X-Image-Optimizer")).toBe("placeholder");
    expect((await response.text()).startsWith("data:image/")).toBe(true);
  });

  it("rotates, flips and covers animated frames like stills", async () => {
    const response = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      query: "fit=crop&w=2&h=2&rot=90&fm=png",
    });
    const pixels = await pixelsOf(response);
    expect([pixels.width, pixels.height]).toEqual([2, 2]);
  });

  it("rejects animations over the frame and pixel limits with 422", async () => {
    const frames = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      settings: { maxAnimationFrames: 2 },
    });
    expect(frames.status).toBe(422);
    expect(frames.headers.get("X-Image-Optimizer")).toBeNull();
    const pixels = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      settings: { maxAnimationPixels: 100 },
    });
    expect(pixels.status).toBe(422);
  });

  it("rejects a broken GIF with 422", async () => {
    const response = await run({
      bytes: threeFrameGif().subarray(0, 100),
      contentType: "image/gif",
    });
    expect(response.status).toBe(422);
  });

  it("returns the original when re-encoding is not smaller and nothing was requested", async () => {
    const tiny = createGif({
      width: 2,
      height: 2,
      palette: [
        [255, 0, 0],
        [0, 0, 255],
      ],
      loopCount: 0,
      frames: [0, 1].map((index) => ({
        indices: new Uint8Array(4).fill(index),
        left: 0,
        top: 0,
        width: 2,
        height: 2,
        delayCentiseconds: 10,
        dispose: 0 as const,
      })),
    });
    const response = await run({ bytes: tiny, contentType: "image/gif" });
    const body = new Uint8Array(await response.arrayBuffer());
    expect(response.headers.get("X-Image-Optimizer")).toBe(
      "passthrough; reason=not-smaller; format=gif",
    );
    expect(Array.from(body)).toEqual(Array.from(tiny));
  });
});

describe("animated images without the native module", () => {
  it("passes a GIF through", async () => {
    const response = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      withNative: false,
    });
    expect(response.headers.get("X-Image-Optimizer")).toBe(
      "passthrough; reason=unsupported-format; format=gif",
    );
    expect(response.headers.get("Content-Type")).toBe("image/gif");
  });

  it("passes an animated WebP through", async () => {
    const webp = await createAnimatedWebp({
      width: 4,
      height: 4,
      loopCount: 0,
      frames: [
        { width: 4, height: 4, pixel: () => [255, 0, 0, 255], delayMs: 50 },
        { width: 4, height: 4, pixel: () => [0, 0, 255, 255], delayMs: 50 },
      ],
    });
    const response = await run({ bytes: webp, contentType: "image/webp", withNative: false });
    expect(response.headers.get("X-Image-Optimizer")).toBe(
      "passthrough; reason=unsupported-format; format=animated-webp",
    );
  });
});

describe("crop, pad and background", () => {
  const quadrants = createPixelPng({
    width: 4,
    height: 4,
    pixel: ({ x, y }) => {
      if (y < 2) return x < 2 ? [255, 0, 0] : [0, 255, 0];
      return x < 2 ? [0, 0, 255] : [255, 255, 0];
    },
  });

  async function stillRun(query: string, withNative = true) {
    return run({ bytes: quadrants, contentType: "image/png", query, withNative });
  }

  describe.skipIf(native == null)("with the native module", () => {
    it("covers the box and keeps the part at the position", async () => {
      const left = await pixelsOf(await stillRun("fit=crop&w=2&h=4&crop=left&fm=png"));
      expect([left.width, left.height]).toEqual([2, 4]);
      expect(rgbaAt({ pixels: left, x: 0, y: 0 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels: left, x: 1, y: 3 })).toEqual([0, 0, 255, 255]);

      const right = await pixelsOf(await stillRun("fit=crop&w=2&h=4&crop=right&fm=png"));
      expect(rgbaAt({ pixels: right, x: 0, y: 0 })).toEqual([0, 255, 0, 255]);

      const top = await pixelsOf(await stillRun("fit=crop&w=4&h=2&crop=top&fm=png"));
      expect(rgbaAt({ pixels: top, x: 3, y: 1 })).toEqual([0, 255, 0, 255]);
      const bottom = await pixelsOf(await stillRun("fit=crop&w=4&h=2&crop=bottom&fm=png"));
      expect(rgbaAt({ pixels: bottom, x: 0, y: 0 })).toEqual([0, 0, 255, 255]);
    });

    it("scales up to cover a larger box", async () => {
      const pixels = await pixelsOf(await stillRun("fit=crop&w=8&h=4&fm=png"));
      expect([pixels.width, pixels.height]).toEqual([8, 4]);
    });

    it("pads with the background colour and centres the image", async () => {
      const response = await stillRun("fit=fill&w=8&h=4&bg=ff0000&fm=png");
      expect(response.headers.get("X-Image-Optimizer")).toBe("optimized");
      const pixels = await pixelsOf(response);
      expect([pixels.width, pixels.height]).toEqual([8, 4]);
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 7, y: 3 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 1, y: 0 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 5, y: 0 })).toEqual([0, 255, 0, 255]);
      expect(rgbaAt({ pixels, x: 6, y: 0 })).toEqual([255, 0, 0, 255]);
    });

    it("places the padded image at an anchor", async () => {
      const pixels = await pixelsOf(await stillRun("fit=fill&w=8&h=4&crop=left&bg=ffffff&fm=png"));
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 7, y: 0 })).toEqual([255, 255, 255, 255]);
    });

    it("pads with transparency when the format has alpha and no colour is set", async () => {
      const pixels = await pixelsOf(await stillRun("fit=fill&w=8&h=4&fm=png"));
      expect(rgbaAt({ pixels, x: 0, y: 0 })[3]).toBe(0);
      expect(rgbaAt({ pixels, x: 3, y: 0 })).toEqual([255, 0, 0, 255]);
    });

    it("pads JPEG output with white by default", async () => {
      const response = await stillRun("fit=fill&w=64&h=16&fm=jpg&q=100");
      expect(response.headers.get("Content-Type")).toBe("image/jpeg");
      const png = await new Bun.Image(new Uint8Array(await response.arrayBuffer())).png().bytes();
      const [red, green, blue] = rgbaAt({ pixels: decodePng(png), x: 0, y: 0 });
      expect([red, green, blue].every((value) => (value ?? 0) > 245)).toBe(true);
    });

    it("never enlarges with fillmax but still fills the box", async () => {
      const pixels = await pixelsOf(await stillRun("fit=fillmax&w=8&h=8&bg=0000ff&fm=png"));
      expect([pixels.width, pixels.height]).toEqual([8, 8]);
      expect(rgbaAt({ pixels, x: 1, y: 1 })).toEqual([0, 0, 255, 255]);
      expect(rgbaAt({ pixels, x: 2, y: 2 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 5, y: 5 })).toEqual([255, 255, 0, 255]);
    });

    it("crops after rotating", async () => {
      const pixels = await pixelsOf(await stillRun("fit=crop&w=2&h=4&crop=left&rot=90&fm=png"));
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([0, 0, 255, 255]);
    });

    it("returns a placeholder for a cropped image", async () => {
      const response = await stillRun("fit=crop&w=2&h=4&placeholder=1");
      expect(response.headers.get("X-Image-Optimizer")).toBe("placeholder");
      expect((await response.text()).startsWith("data:image/")).toBe(true);
    });

    it("flattens transparency onto the background colour", async () => {
      const transparent = createRgbaPng({
        width: 4,
        height: 4,
        pixel: ({ x }) => (x < 2 ? [0, 0, 0, 0] : [255, 0, 0, 255]),
      });
      const response = await run({
        bytes: transparent,
        contentType: "image/png",
        query: "bg=00ff00&fm=png",
      });
      const pixels = await pixelsOf(response);
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([0, 255, 0, 255]);
      expect(rgbaAt({ pixels, x: 3, y: 0 })).toEqual([255, 0, 0, 255]);

      const kept = await pixelsOf(
        await run({ bytes: transparent, contentType: "image/png", query: "fm=png" }),
      );
      expect(rgbaAt({ pixels: kept, x: 0, y: 0 })[3]).toBe(0);
    });

    it("flattens transparency onto white for JPEG output", async () => {
      const transparent = createRgbaPng({
        width: 4,
        height: 4,
        pixel: ({ x }) => (x < 2 ? [0, 0, 0, 0] : [255, 0, 0, 255]),
      });
      const response = await run({
        bytes: transparent,
        contentType: "image/png",
        query: "fm=jpg&q=100",
      });
      const png = await new Bun.Image(new Uint8Array(await response.arrayBuffer())).png().bytes();
      const [red, green, blue] = rgbaAt({ pixels: decodePng(png), x: 0, y: 0 });
      expect([red, green, blue].every((value) => (value ?? 0) > 240)).toBe(true);
    });

    it("ignores the background for images without an alpha channel", async () => {
      const jpeg = await new Bun.Image(quadrants).jpeg({ quality: 90 }).bytes();
      const response = await run({
        bytes: jpeg,
        contentType: "image/jpeg",
        query: "bg=00ff00&fm=png",
      });
      expect(rgbaAt({ pixels: await pixelsOf(response), x: 0, y: 0 })[0]).toBeGreaterThan(200);
    });
  });

  describe("without the native module", () => {
    it("answers 501 for crop and fill", async () => {
      expect((await stillRun("fit=crop&w=2&h=2", false)).status).toBe(501);
      expect((await stillRun("fit=fill&w=8&h=4", false)).status).toBe(501);
    });

    it("still resizes and ignores the background of an image it cannot flatten", async () => {
      const response = await stillRun("w=2&bg=00ff00&fm=png", false);
      expect(response.status).toBe(200);
    });
  });
});
