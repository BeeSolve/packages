import { beforeAll, describe, expect, it, spyOn } from "bun:test";

import { defaultMinSourceToBucketRatio, defaultSizeBuckets } from "../src/buckets";
import { parseParams } from "../src/params";
import { processImage } from "../src/pipeline";
import type { PipelineConfig } from "../src/pipeline";
import { createAnimatedWebp, createGif, createSolidGif } from "./animations";
import { createFakeSource, createFakeStore } from "./fakes";
import type { FakeFile, FakeSource, FakeStore } from "./fakes";
import {
  createImage,
  createPixelPng,
  createRgbaPng,
  decodePng,
  rgbaAt,
  withExifOrientation,
} from "./fixtures";
import type { Pixels } from "./fixtures";
import { native } from "./nativeFixture";

beforeAll(() => {
  Bun.Image.backend = "bun";
});

const config: PipelineConfig = {
  cacheTtlSeconds: 3600,
  sizeBuckets: defaultSizeBuckets,
  maxSourceBytes: 10_000_000,
  maxPixels: 50_000_000,
  maxOutputPixels: 25_000_000,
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

  it("rejects an animation whose frames would exceed maxOutputPixels with 400", async () => {
    const tooLarge = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      query: "w=16",
      settings: { maxOutputPixels: 100 },
    });
    expect(tooLarge.status).toBe(400);
    expect(await tooLarge.text()).toBe(
      "Output would have 192 pixels, more than the limit of 100 set by maxOutputPixels",
    );
    const atLimit = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      query: "w=16",
      settings: { maxOutputPixels: 192 },
    });
    expect(atLimit.status).toBe(200);
    const placeholder = await run({
      bytes: threeFrameGif(),
      contentType: "image/gif",
      query: "placeholder=1&w=1000",
      settings: { maxOutputPixels: 1 },
    });
    expect(placeholder.headers.get("X-Image-Optimizer")).toBe("placeholder");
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

describe("rect", () => {
  const quadrants = createPixelPng({
    width: 4,
    height: 4,
    pixel: ({ x, y }) => {
      if (y < 2) return x < 2 ? [255, 0, 0] : [0, 255, 0];
      return x < 2 ? [0, 0, 255] : [255, 255, 0];
    },
  });

  async function rectRun(query: string, withNative = true) {
    return run({
      bytes: quadrants,
      contentType: "image/png",
      query: `${query}&fm=png`,
      withNative,
    });
  }

  it("answers 501 without the native module", async () => {
    const response = await rectRun("rect=0,0,2,2", false);
    expect(response.status).toBe(501);
  });

  it("answers 400 when no pixels remain, before the native module is needed", async () => {
    for (const query of ["rect=4,0,2,2", "rect=0,4,2,2", "rect=9,9,1,1"]) {
      const withNative = await rectRun(query);
      expect(withNative.status).toBe(400);
      expect(await withNative.text()).toContain("4x4");
      expect((await rectRun(query, false)).status).toBe(400);
    }
  });

  describe.skipIf(native == null)("with the native module and fractions", () => {
    it("cuts a fraction region equal to the same pixel region", async () => {
      const fraction = await pixelsOf(await rectRun("rect=0.5,0.5,0.5,0.5"));
      const pixel = await pixelsOf(await rectRun("rect=2,2,2,2"));
      expect(fraction).toEqual(pixel);
      expect(rgbaAt({ pixels: fraction, x: 1, y: 1 })).toEqual([255, 255, 0, 255]);
    });

    it("places the region with the position keywords", async () => {
      const corners: Array<[string, Array<number>]> = [
        ["rect=left,top,2,2", [255, 0, 0, 255]],
        ["rect=right,top,2,2", [0, 255, 0, 255]],
        ["rect=left,bottom,2,2", [0, 0, 255, 255]],
        ["rect=right,bottom,2,2", [255, 255, 0, 255]],
      ];
      for (const [query, color] of corners) {
        const pixels = await pixelsOf(await rectRun(query));
        expect([pixels.width, pixels.height]).toEqual([2, 2]);
        expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual(color);
      }
      const centered = await pixelsOf(await rectRun("rect=center,middle,2,2"));
      expect(centered).toEqual(await pixelsOf(await rectRun("rect=1,1,2,2")));
      const strip = await pixelsOf(await rectRun("rect=center,top,0.5,full"));
      expect([strip.width, strip.height]).toEqual([2, 4]);
      expect(rgbaAt({ pixels: strip, x: 0, y: 0 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels: strip, x: 1, y: 3 })).toEqual([255, 255, 0, 255]);
    });

    it("uses full for the rest of the image", async () => {
      const pixels = await pixelsOf(await rectRun("rect=0.25,0,full,0.5"));
      expect([pixels.width, pixels.height]).toEqual([3, 2]);
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 2, y: 1 })).toEqual([0, 255, 0, 255]);
    });

    it("mixes pixels and fractions and cuts fractions that overflow", async () => {
      const pixels = await pixelsOf(await rectRun("rect=2,0.5,3.0,3.0"));
      expect([pixels.width, pixels.height]).toEqual([2, 2]);
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([255, 255, 0, 255]);
    });

    it("answers 400 for an empty fraction region", async () => {
      for (const query of ["rect=1.0,0,0.5,0.5", "rect=0,0,0.01,0.5"]) {
        expect((await rectRun(query)).status).toBe(400);
      }
    });

    it("works with rot", async () => {
      const pixels = await pixelsOf(await rectRun("rect=0.0,0.0,0.5,1.0&rot=90"));
      expect([pixels.width, pixels.height]).toEqual([4, 2]);
    });
  });

  describe.skipIf(native == null)("with the native module", () => {
    it("cuts a region that is inside the image", async () => {
      const pixels = await pixelsOf(await rectRun("rect=2,0,2,2"));
      expect([pixels.width, pixels.height]).toEqual([2, 2]);
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([0, 255, 0, 255]);
      expect(rgbaAt({ pixels, x: 1, y: 1 })).toEqual([0, 255, 0, 255]);
    });

    it("cuts w and h to what remains", async () => {
      const pixels = await pixelsOf(await rectRun("rect=2,2,10,10"));
      expect([pixels.width, pixels.height]).toEqual([2, 2]);
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([255, 255, 0, 255]);
    });

    it("keeps a one pixel region at the last row and column", async () => {
      const pixels = await pixelsOf(await rectRun("rect=3,3,5,5"));
      expect([pixels.width, pixels.height]).toEqual([1, 1]);
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([255, 255, 0, 255]);
    });

    it("cuts only the overflowing axis", async () => {
      const pixels = await pixelsOf(await rectRun("rect=0,0,10,2"));
      expect([pixels.width, pixels.height]).toEqual([4, 2]);
    });

    it("works on the region when combined with fit=crop", async () => {
      const left = await pixelsOf(await rectRun("rect=0,0,4,2&fit=crop&w=2&h=2&crop=left"));
      expect([left.width, left.height]).toEqual([2, 2]);
      expect(rgbaAt({ pixels: left, x: 0, y: 0 })).toEqual([255, 0, 0, 255]);
      const right = await pixelsOf(await rectRun("rect=0,0,4,2&fit=crop&w=2&h=2&crop=right"));
      expect(rgbaAt({ pixels: right, x: 0, y: 0 })).toEqual([0, 255, 0, 255]);
    });

    it("rotates the region", async () => {
      const pixels = await pixelsOf(await rectRun("rect=0,0,4,2&rot=90"));
      expect([pixels.width, pixels.height]).toEqual([2, 4]);
      expect(rgbaAt({ pixels, x: 1, y: 0 })).toEqual([255, 0, 0, 255]);
      expect(rgbaAt({ pixels, x: 1, y: 3 })).toEqual([0, 255, 0, 255]);
    });

    it("flips the region", async () => {
      const pixels = await pixelsOf(await rectRun("rect=0,0,4,2&flip=h"));
      expect(rgbaAt({ pixels, x: 0, y: 0 })).toEqual([0, 255, 0, 255]);
      expect(rgbaAt({ pixels, x: 3, y: 0 })).toEqual([255, 0, 0, 255]);
    });

    it("multiplies the output box by dpr", async () => {
      const pixels = await pixelsOf(await rectRun("rect=0,0,2,2&w=2&dpr=2"));
      expect([pixels.width, pixels.height]).toEqual([4, 4]);
      expect(rgbaAt({ pixels, x: 3, y: 3 })).toEqual([255, 0, 0, 255]);
    });

    it("returns a placeholder for a region", async () => {
      const response = await run({
        bytes: quadrants,
        contentType: "image/png",
        query: "rect=0,0,2,2&placeholder=1",
      });
      expect(response.headers.get("X-Image-Optimizer")).toBe("placeholder");
    });

    it("cuts a small output of a large region from a size bucket", async () => {
      const bytes = await createImage({ width: 1800, height: 1200, format: "jpeg" });
      const fake = createFakeSource({
        photo: { bytes, contentType: "image/jpeg", etag: '"etag-1"' },
      });
      const fakeStore = createFakeStore();
      const response = await processImage({
        source: fake.source,
        store: fakeStore.store,
        key: "photo",
        params: parseParams("rect=0,0,900,600&w=250"),
        accept: undefined,
        config,
        native,
      });
      expect(response.status).toBe(200);
      const metadata = await new Bun.Image(new Uint8Array(await response.arrayBuffer())).metadata();
      expect([metadata.width, metadata.height]).toEqual([250, 167]);
      expect(Object.keys(fakeStore.items)).toEqual(["v1/photo/etag-1/1000"]);
    });

    it("answers 400 for animated images", async () => {
      const response = await run({
        bytes: threeFrameGif(),
        contentType: "image/gif",
        query: "rect=0,0,4,4",
      });
      expect(response.status).toBe(400);
    });
  });
});

describe.skipIf(native == null)("large WebP output", () => {
  const photo = createPixelPng({
    width: 300,
    height: 200,
    pixel: ({ x, y }) => [(x * 3) % 256, (y * 5) % 256, (x + y) % 256],
  });
  const raised: Partial<PipelineConfig> = { maxOutputPixels: 50_000_000 };

  it("is encoded by the native module with a partition limit from 40 million pixels", async () => {
    if (native == null) throw new Error("native module is not available");
    const encode = spyOn(native, "encodeWebp");
    const response = await run({
      bytes: photo,
      contentType: "image/png",
      query: "w=8000&q=70",
      accept: "image/webp",
      settings: raised,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    expect(response.headers.get("X-Image-Optimizer")).toBe("optimized");
    const metadata = await new Bun.Image(new Uint8Array(await response.arrayBuffer())).metadata();
    expect([metadata.format, metadata.width, metadata.height]).toEqual(["webp", 8000, 5333]);
    expect(encode).toHaveBeenCalledTimes(1);
    expect(encode.mock.calls[0]?.[0].quality).toBe(70);
    expect(encode.mock.calls[0]?.[0].partitionLimit).toBe(70);
    encode.mockRestore();
  });

  it("leaves outputs below 40 million pixels and other formats to Bun.Image", async () => {
    if (native == null) throw new Error("native module is not available");
    const encode = spyOn(native, "encodeWebp");
    const below = await run({
      bytes: photo,
      contentType: "image/png",
      query: "w=1200",
      accept: "image/webp",
    });
    const jpeg = await run({
      bytes: photo,
      contentType: "image/png",
      query: "w=8000&fm=jpg",
      settings: raised,
    });

    expect(below.status).toBe(200);
    expect(jpeg.status).toBe(200);
    expect(encode).not.toHaveBeenCalled();
    encode.mockRestore();
  });
});

describe.skipIf(native == null)("rect on size buckets", () => {
  const texture = createPixelPng({
    width: 1800,
    height: 1200,
    pixel: ({ x, y }) => [
      Math.round(127 + 127 * Math.sin(x / 7) * Math.cos(y / 11)),
      Math.round(127 + 127 * Math.sin((x + y) / 23)),
      (x * 3 + y * 5) % 256 > 128 ? 200 : 40,
    ],
  });
  const originalOnly: Partial<PipelineConfig> = { sizeBuckets: [] };

  interface BucketRunProps {
    bytes: Uint8Array;
    query: string;
    settings?: Partial<PipelineConfig>;
    fake?: FakeSource;
    fakeStore?: FakeStore;
  }

  async function bucketRun(props: BucketRunProps) {
    const fake =
      props.fake ??
      createFakeSource({ photo: { bytes: props.bytes, contentType: "image/jpeg", etag: '"e"' } });
    const fakeStore = props.fakeStore ?? createFakeStore();
    const response = await processImage({
      source: fake.source,
      store: fakeStore.store,
      key: "photo",
      params: parseParams(`${props.query}&fm=png`),
      accept: undefined,
      config: { ...config, ...props.settings },
      native,
    });
    expect(response.status).toBe(200);
    return { pixels: decodePng(new Uint8Array(await response.arrayBuffer())), fake, fakeStore };
  }

  function meanAbsoluteDifference(left: Pixels, right: Pixels): number {
    const total = left.data.reduce(
      (sum, value, index) => sum + Math.abs(value - (right.data[index] ?? 0)),
      0,
    );
    return total / left.data.length;
  }

  let textureJpeg: Uint8Array = new Uint8Array(0);
  beforeAll(async () => {
    textureJpeg = await new Bun.Image(texture).jpeg({ quality: 90 }).bytes();
  });

  it("matches the old original path for a mid-scale region", async () => {
    const query = "rect=300,200,1200,800&w=400";
    const bucket = await bucketRun({ bytes: textureJpeg, query });
    const original = await bucketRun({ bytes: textureJpeg, query, settings: originalOnly });
    expect(Object.keys(bucket.fakeStore.items)).toEqual(["v1/photo/e/1000"]);
    expect(original.fakeStore.stats).toEqual({ get: 0, put: 0 });
    expect([bucket.pixels.width, bucket.pixels.height]).toEqual([400, 267]);
    expect([original.pixels.width, original.pixels.height]).toEqual([400, 267]);
    expect(meanAbsoluteDifference(bucket.pixels, original.pixels)).toBeLessThan(4);
  });

  const combinations = [
    "rect=0.25,0.25,0.5,0.5&w=200",
    "rect=center,middle,900,600&w=200",
    "rect=right,bottom,900,600&w=200",
    "rect=300,200,1200,800&w=200&rot=90",
    "rect=300,200,1200,800&w=200&rot=270&flip=hv",
    "rect=300,200,1200,800&w=100&dpr=2",
    "rect=300,200,1200,800&fit=crop&w=200&h=200",
    "rect=300,200,1200,800&fit=crop&w=200&h=200&crop=entropy",
    "rect=300,200,1200,800&fit=fill&w=300&h=300&bg=ff0000",
    "rect=0,0,1800,1200&w=300",
  ];

  for (const query of combinations) {
    it(`keeps the dimensions and the pixels of ${query}`, async () => {
      const bucket = await bucketRun({ bytes: textureJpeg, query });
      const original = await bucketRun({ bytes: textureJpeg, query, settings: originalOnly });
      expect(bucket.fakeStore.stats.put).toBe(1);
      expect([bucket.pixels.width, bucket.pixels.height]).toEqual([
        original.pixels.width,
        original.pixels.height,
      ]);
      expect(meanAbsoluteDifference(bucket.pixels, original.pixels)).toBeLessThan(12);
    });
  }

  it("cuts a second region from the stored intermediate without reading the original", async () => {
    const first = await bucketRun({ bytes: textureJpeg, query: "rect=0,0,900,600&w=200" });
    expect(first.fake.stats.read).toBe(1);
    const second = await bucketRun({
      bytes: textureJpeg,
      query: "rect=900,600,900,600&w=200",
      fake: first.fake,
      fakeStore: first.fakeStore,
    });
    expect([second.pixels.width, second.pixels.height]).toEqual([200, 133]);
    expect(second.fake.stats.read).toBe(1);
    expect(second.fakeStore.stats).toEqual({ get: 2, put: 1 });
  });

  it("uses the original when the region needs more pixels than any bucket has", async () => {
    const result = await bucketRun({ bytes: textureJpeg, query: "rect=100,100,800,600" });
    expect([result.pixels.width, result.pixels.height]).toEqual([800, 600]);
    expect(result.fakeStore.stats).toEqual({ get: 0, put: 0 });
    expect(result.fake.stats.read).toBe(1);
  });

  it("cuts the oriented region of an EXIF-rotated JPEG from the bucket", async () => {
    const stored = createPixelPng({
      width: 1600,
      height: 1000,
      pixel: ({ x }) => (x < 800 ? [255, 0, 0] : [0, 0, 255]),
    });
    const bytes = withExifOrientation({
      jpeg: await new Bun.Image(stored).jpeg({ quality: 90 }).bytes(),
      orientation: 6,
    });
    const top = await bucketRun({ bytes, query: "rect=0,0,1.0,0.5&w=200" });
    const bottom = await bucketRun({ bytes, query: "rect=0,0.5,1.0,0.5&w=200" });
    expect(Object.keys(top.fakeStore.items)).toEqual(["v1/photo/e/500"]);
    expect([top.pixels.width, top.pixels.height]).toEqual([200, 160]);
    const [red = 0, , blue = 0] = rgbaAt({ pixels: top.pixels, x: 100, y: 80 });
    expect(red).toBeGreaterThan(200);
    expect(blue).toBeLessThan(60);
    const [bottomRed = 0, , bottomBlue = 0] = rgbaAt({ pixels: bottom.pixels, x: 100, y: 80 });
    expect(bottomRed).toBeLessThan(60);
    expect(bottomBlue).toBeGreaterThan(200);
  });

  it("names the limit and the setting when the original has too many pixels", async () => {
    const fake = createFakeSource({
      photo: { bytes: textureJpeg, contentType: "image/jpeg", etag: '"e"' },
    });
    const response = await processImage({
      source: fake.source,
      store: createFakeStore().store,
      key: "photo",
      params: parseParams("rect=0,0,100,100"),
      accept: undefined,
      config: { ...config, maxPixels: 1_000_000 },
      native,
    });
    expect(response.status).toBe(422);
    expect(await response.text()).toBe(
      "Image has more than 1000000 pixels, the limit set by maxPixels",
    );
  });
});

describe("focal point", () => {
  const wide = createPixelPng({
    width: 8,
    height: 4,
    pixel: ({ x, y }) => [x * 32, y * 60, 0],
  });
  const tall = createPixelPng({
    width: 4,
    height: 8,
    pixel: ({ x, y }) => [x * 60, y * 32, 0],
  });

  async function focalRun(props: { bytes: Uint8Array; query: string; withNative?: boolean }) {
    return run({
      bytes: props.bytes,
      contentType: "image/png",
      query: `${props.query}&fm=png`,
      withNative: props.withNative,
    });
  }

  async function redAtLeft(query: string): Promise<number> {
    const pixels = await pixelsOf(await focalRun({ bytes: wide, query }));
    expect([pixels.width, pixels.height]).toEqual([4, 4]);
    return rgbaAt({ pixels, x: 0, y: 0 })[0] ?? -1;
  }

  async function greenAtTop(query: string): Promise<number> {
    const pixels = await pixelsOf(await focalRun({ bytes: tall, query }));
    expect([pixels.width, pixels.height]).toEqual([4, 4]);
    return rgbaAt({ pixels, x: 0, y: 0 })[1] ?? -1;
  }

  const focal = "fit=crop&w=4&h=4&crop=focalpoint";

  it("answers 501 without the native module", async () => {
    const response = await focalRun({
      bytes: wide,
      query: `${focal}&fp-x=0.2`,
      withNative: false,
    });
    expect(response.status).toBe(501);
  });

  describe.skipIf(native == null)("with the native module", () => {
    it("anchors at the left and right corner and the centre", async () => {
      expect(await redAtLeft(`${focal}&fp-x=0`)).toBe(0);
      expect(await redAtLeft(`${focal}&fp-x=1`)).toBe(128);
      expect(await redAtLeft(`${focal}&fp-x=0.5`)).toBe(64);
      expect(await redAtLeft(focal)).toBe(64);
    });

    it("anchors on the vertical axis", async () => {
      expect(await greenAtTop(`${focal}&fp-y=0`)).toBe(0);
      expect(await greenAtTop(`${focal}&fp-y=1`)).toBe(128);
      expect(await greenAtTop(`${focal}&fp-y=0.5`)).toBe(64);
    });

    it("centres the window on an inner point", async () => {
      expect(await redAtLeft(`${focal}&fp-x=0.625`)).toBe(96);
      expect(await redAtLeft(`${focal}&fp-x=0.375`)).toBe(32);
    });

    it("clamps the window at the image edges", async () => {
      expect(await redAtLeft(`${focal}&fp-x=0.05`)).toBe(0);
      expect(await redAtLeft(`${focal}&fp-x=0.95`)).toBe(128);
      expect(await greenAtTop(`${focal}&fp-y=0.97`)).toBe(128);
    });

    it("matches the centre crop when no point is given", async () => {
      const centre = await focalRun({ bytes: wide, query: "fit=crop&w=4&h=4" });
      const point = await focalRun({ bytes: wide, query: focal });
      expect(new Uint8Array(await point.arrayBuffer())).toEqual(
        new Uint8Array(await centre.arrayBuffer()),
      );
    });

    it("zooms into the part around the point", async () => {
      const response = await focalRun({
        bytes: wide,
        query: `${focal}&fp-x=0.25&fp-y=0.5&fp-z=2`,
      });
      const pixels = await pixelsOf(response);
      expect([pixels.width, pixels.height]).toEqual([4, 4]);
      const red = (x: number): number => rgbaAt({ pixels, x, y: 0 })[0] ?? -1;
      expect(red(0)).toBeGreaterThan(20);
      expect(red(0)).toBeLessThan(56);
      expect(red(3)).toBeGreaterThan(64);
      expect(red(3)).toBeLessThan(112);
      const far = await pixelsOf(
        await focalRun({ bytes: wide, query: `${focal}&fp-x=1&fp-y=1&fp-z=2` }),
      );
      expect(rgbaAt({ pixels: far, x: 3, y: 3 })[0]).toBeGreaterThan(200);
    });

    it("answers 400 when the zoomed image would exceed the pixel limit", async () => {
      const response = await run({
        bytes: wide,
        contentType: "image/png",
        query: `${focal}&fp-z=50&fm=png`,
        settings: { maxPixels: 1000 },
      });
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("fp-z");
    });

    it("cuts every frame of an animation", async () => {
      const response = await run({
        bytes: threeFrameGif(),
        contentType: "image/gif",
        query: `${focal}&fp-x=0&fp-z=1.5`,
      });
      expect(response.status).toBe(200);
      const info = native?.inspect(new Uint8Array(await response.arrayBuffer()));
      expect(info).toMatchObject({ width: 4, height: 4, frames: 3 });
    });

    it("keeps working with rot and rect", async () => {
      const rotated = await pixelsOf(
        await focalRun({ bytes: wide, query: "fit=crop&w=4&h=4&crop=focalpoint&fp-x=0&rot=90" }),
      );
      expect([rotated.width, rotated.height]).toEqual([4, 4]);
      const region = await pixelsOf(
        await focalRun({ bytes: wide, query: `rect=4,0,4,4&${focal}&fp-x=0` }),
      );
      expect(rgbaAt({ pixels: region, x: 0, y: 0 })[0]).toBe(128);
    });

    it("selects a bucket that keeps enough pixels for the zoom", async () => {
      const bytes = await createImage({ width: 1800, height: 1200, format: "png" });
      async function bucketsFor(query: string): Promise<Array<string>> {
        const fakeStore = createFakeStore();
        const response = await processImage({
          source: createFakeSource({
            photo: { bytes, contentType: "image/png", etag: '"etag-1"' },
          }).source,
          store: fakeStore.store,
          key: "photo",
          params: parseParams(query),
          accept: undefined,
          config,
          native,
        });
        expect(response.status).toBe(200);
        return Object.keys(fakeStore.items);
      }

      expect(await bucketsFor("fit=crop&w=250&h=250")).toEqual(["v1/photo/etag-1/500"]);
      expect(await bucketsFor(`${focal.replace("w=4&h=4", "w=250&h=250")}&fp-z=1.2`)).toEqual([
        "v1/photo/etag-1/500",
      ]);
      expect(await bucketsFor(`${focal.replace("w=4&h=4", "w=250&h=250")}&fp-z=2`)).toEqual([
        "v1/photo/etag-1/1000",
      ]);
      expect(await bucketsFor(`${focal.replace("w=4&h=4", "w=250&h=250")}&fp-z=3`)).toEqual([]);
    });
  });
});

describe("crop=entropy", () => {
  const flat = [200, 0, 0] as const;

  interface DetailProps {
    width: number;
    height: number;
    detail: { x: number; y: number; width: number; height: number };
  }

  function withDetail(props: DetailProps): Uint8Array {
    return createPixelPng({
      width: props.width,
      height: props.height,
      pixel: ({ x, y }) => {
        const { detail } = props;
        const inside =
          x >= detail.x &&
          x < detail.x + detail.width &&
          y >= detail.y &&
          y < detail.y + detail.height;
        if (!inside) return [flat[0], flat[1], flat[2]];
        return (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? [0, 0, 0] : [255, 255, 255];
      },
    });
  }

  async function entropyRun(props: { bytes: Uint8Array; query?: string; withNative?: boolean }) {
    return run({
      bytes: props.bytes,
      contentType: "image/png",
      query: props.query ?? "fit=crop&w=40&h=40&crop=entropy&fm=png",
      withNative: props.withNative,
    });
  }

  function isFlat(pixel: ReadonlyArray<number>): boolean {
    return pixel[0] === flat[0] && pixel[1] === flat[1] && pixel[2] === flat[2];
  }

  it("answers 501 without the native module", async () => {
    const bytes = withDetail({
      width: 80,
      height: 40,
      detail: { x: 60, y: 0, width: 20, height: 40 },
    });
    expect((await entropyRun({ bytes, withNative: false })).status).toBe(501);
  });

  describe.skipIf(native == null)("with the native module", () => {
    const cases = [
      { name: "right", width: 80, height: 40, detail: { x: 60, y: 0, width: 20, height: 40 } },
      { name: "left", width: 80, height: 40, detail: { x: 0, y: 0, width: 20, height: 40 } },
      { name: "bottom", width: 40, height: 80, detail: { x: 0, y: 60, width: 40, height: 20 } },
      { name: "top", width: 40, height: 80, detail: { x: 0, y: 0, width: 40, height: 20 } },
    ] as const;

    for (const { name, ...image } of cases) {
      it(`keeps the window over detail at the ${name}`, async () => {
        const response = await entropyRun({ bytes: withDetail(image) });
        const pixels = await pixelsOf(response);
        expect([pixels.width, pixels.height]).toEqual([40, 40]);
        const corners = [
          rgbaAt({ pixels, x: 0, y: 0 }),
          rgbaAt({ pixels, x: 39, y: 0 }),
          rgbaAt({ pixels, x: 0, y: 39 }),
          rgbaAt({ pixels, x: 39, y: 39 }),
        ];
        const detailCorners = corners.filter((corner) => !isFlat(corner)).length;
        expect(detailCorners).toBe(2);
        const nearDetail =
          name === "right"
            ? [corners[1], corners[3]]
            : name === "left"
              ? [corners[0], corners[2]]
              : name === "bottom"
                ? [corners[2], corners[3]]
                : [corners[0], corners[1]];
        expect(nearDetail.every((corner) => corner != null && !isFlat(corner))).toBe(true);
      });
    }

    it("is deterministic", async () => {
      const bytes = withDetail(cases[0]);
      const first = new Uint8Array(await (await entropyRun({ bytes })).arrayBuffer());
      const second = new Uint8Array(await (await entropyRun({ bytes })).arrayBuffer());
      expect(second).toEqual(first);
    });

    it("answers 400 for animated images", async () => {
      const response = await run({
        bytes: threeFrameGif(),
        contentType: "image/gif",
        query: "fit=crop&w=4&h=4&crop=entropy",
      });
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("entropy");
    });

    it("works with rot and rect", async () => {
      const bytes = withDetail({
        width: 80,
        height: 40,
        detail: { x: 60, y: 0, width: 20, height: 40 },
      });
      const rotated = await pixelsOf(
        await entropyRun({ bytes, query: "fit=crop&w=40&h=40&crop=entropy&rot=90&fm=png" }),
      );
      expect([rotated.width, rotated.height]).toEqual([40, 40]);
      const region = await pixelsOf(
        await entropyRun({
          bytes,
          query: "rect=40,0,40,40&fit=crop&w=20&h=20&crop=entropy&fm=png",
        }),
      );
      expect([region.width, region.height]).toEqual([20, 20]);
    });
  });
});
