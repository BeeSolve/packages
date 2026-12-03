import { beforeAll, describe, expect, it } from "bun:test";

import { defaultMinSourceToBucketRatio, defaultSizeBuckets, selectBucket } from "../src/buckets";
import { clampRect, computeGeometry, rotateDimensions, scaleRect } from "../src/geometry";
import type { CropRect, Dimensions, RectValue } from "../src/geometry";
import { parseParams } from "../src/params";
import { createImage } from "./fixtures";

beforeAll(() => {
  Bun.Image.backend = "bun";
});

interface Row {
  name: string;
  source: Dimensions;
  query: string;
  expected: Dimensions;
  requiredScale: number;
}

const rows: Array<Row> = [
  {
    name: "clip fits inside the box and enlarges",
    source: { width: 100, height: 200 },
    query: "w=300&h=300",
    expected: { width: 150, height: 300 },
    requiredScale: 1.5,
  },
  {
    name: "max fits inside the box and never enlarges",
    source: { width: 100, height: 200 },
    query: "w=300&h=300&fit=max",
    expected: { width: 100, height: 200 },
    requiredScale: 1,
  },
  {
    name: "scale stretches to the box",
    source: { width: 100, height: 200 },
    query: "w=300&h=300&fit=scale",
    expected: { width: 300, height: 300 },
    requiredScale: 3,
  },
  {
    name: "only width derives the height",
    source: { width: 100, height: 200 },
    query: "w=50",
    expected: { width: 50, height: 100 },
    requiredScale: 0.5,
  },
  {
    name: "only height derives the width",
    source: { width: 100, height: 200 },
    query: "h=100",
    expected: { width: 50, height: 100 },
    requiredScale: 0.5,
  },
  {
    name: "clip enlarges when only width is given",
    source: { width: 100, height: 200 },
    query: "w=300",
    expected: { width: 300, height: 600 },
    requiredScale: 3,
  },
  {
    name: "max does not enlarge when only width is given",
    source: { width: 100, height: 200 },
    query: "w=300&fit=max",
    expected: { width: 100, height: 200 },
    requiredScale: 1,
  },
  {
    name: "max keeps downscaling when the other side limits",
    source: { width: 100, height: 200 },
    query: "w=300&h=100&fit=max",
    expected: { width: 50, height: 100 },
    requiredScale: 0.5,
  },
  {
    name: "dpr multiplies the box",
    source: { width: 100, height: 200 },
    query: "w=40&dpr=2",
    expected: { width: 80, height: 160 },
    requiredScale: 0.8,
  },
  {
    name: "dpr with max is capped at the original",
    source: { width: 100, height: 200 },
    query: "w=300&dpr=2&fit=max",
    expected: { width: 100, height: 200 },
    requiredScale: 1,
  },
  {
    name: "fractional dpr rounds the box",
    source: { width: 100, height: 200 },
    query: "w=33&dpr=1.5",
    expected: { width: 50, height: 100 },
    requiredScale: 0.5,
  },
  {
    name: "rot 90 swaps the source dimensions before resizing",
    source: { width: 100, height: 200 },
    query: "w=100&rot=90",
    expected: { width: 100, height: 50 },
    requiredScale: 0.5,
  },
  {
    name: "rot 180 keeps the source dimensions",
    source: { width: 100, height: 200 },
    query: "w=50&rot=180",
    expected: { width: 50, height: 100 },
    requiredScale: 0.5,
  },
  {
    name: "flip does not change the dimensions",
    source: { width: 100, height: 200 },
    query: "w=50&flip=h",
    expected: { width: 50, height: 100 },
    requiredScale: 0.5,
  },
  {
    name: "no size keeps the source",
    source: { width: 100, height: 200 },
    query: "",
    expected: { width: 100, height: 200 },
    requiredScale: 1,
  },
  {
    name: "no size with rot 270 keeps the rotated source",
    source: { width: 100, height: 200 },
    query: "rot=270",
    expected: { width: 200, height: 100 },
    requiredScale: 1,
  },
  {
    name: "derived side is rounded",
    source: { width: 1000, height: 667 },
    query: "w=333",
    expected: { width: 333, height: 222 },
    requiredScale: 0.333,
  },
  {
    name: "inside rounds both sides",
    source: { width: 1000, height: 667 },
    query: "w=500&h=500",
    expected: { width: 500, height: 334 },
    requiredScale: 0.50075,
  },
  {
    name: "extreme aspect keeps at least one pixel",
    source: { width: 4000, height: 3 },
    query: "w=100",
    expected: { width: 100, height: 1 },
    requiredScale: 0.333,
  },
  {
    name: "scale with one side derives the other without skew",
    source: { width: 100, height: 200 },
    query: "w=50&fit=scale",
    expected: { width: 50, height: 100 },
    requiredScale: 0.5,
  },
];

describe("computeGeometry", () => {
  for (const row of rows) {
    it(`${row.name} (${row.query || "no query"})`, async () => {
      const geometry = computeGeometry({ source: row.source, params: parseParams(row.query) });

      expect(geometry.resize).toEqual(row.expected);
      expect(geometry.requiredScale).toBeCloseTo(row.requiredScale, 3);

      const image = new Bun.Image(await createImage({ ...row.source, format: "png" }));
      if (geometry.rotate !== 0) image.rotate(geometry.rotate);
      const output = await image
        .resize(geometry.requested.width, geometry.requested.height, {
          fit: geometry.fit,
          withoutEnlargement: geometry.withoutEnlargement,
        })
        .png()
        .bytes();
      const actual = await new Bun.Image(output).metadata();

      expect({ width: actual.width, height: actual.height }).toEqual(geometry.resize);
    });
  }

  it("passes the flip through", () => {
    const geometry = computeGeometry({
      source: { width: 100, height: 200 },
      params: parseParams("flip=hv&rot=180"),
    });
    expect(geometry.flip).toBe("hv");
    expect(geometry.rotate).toBe(180);
  });

  it("omits the flip when none is requested", () => {
    const geometry = computeGeometry({
      source: { width: 100, height: 200 },
      params: parseParams("w=10"),
    });
    expect("flip" in geometry).toBe(false);
  });

  it("maps fit to the Bun options", () => {
    const source = { width: 100, height: 200 };
    const clip = computeGeometry({ source, params: parseParams("w=10") });
    const max = computeGeometry({ source, params: parseParams("w=10&fit=max") });
    const scale = computeGeometry({ source, params: parseParams("w=10&h=10&fit=scale") });
    expect([clip.fit, clip.withoutEnlargement]).toEqual(["inside", false]);
    expect([max.fit, max.withoutEnlargement]).toEqual(["inside", true]);
    expect([scale.fit, scale.withoutEnlargement]).toEqual(["fill", false]);
  });
});

describe("computeGeometry crop and pad", () => {
  const source = { width: 400, height: 200 };

  function geometry(query: string) {
    return computeGeometry({ source, params: parseParams(query) });
  }

  it("covers the box and crops the overflow around the centre", () => {
    const result = geometry("fit=crop&w=100&h=100");
    expect(result.resize).toEqual({ width: 200, height: 100 });
    expect(result.output).toEqual({ width: 100, height: 100 });
    expect(result.crop).toEqual({ x: 50, y: 0, width: 100, height: 100 });
    expect(result.pad).toBeUndefined();
    expect(result.requiredScale).toBe(0.5);
  });

  it("anchors the crop at an edge", () => {
    expect(geometry("fit=crop&w=100&h=100&crop=left").crop).toMatchObject({ x: 0, y: 0 });
    expect(geometry("fit=crop&w=100&h=100&crop=right").crop).toMatchObject({ x: 100, y: 0 });
    expect(geometry("fit=crop&w=50&h=100&crop=top,left").crop).toMatchObject({ x: 0, y: 0 });
    expect(geometry("fit=crop&w=200&h=50&crop=bottom").crop).toMatchObject({ x: 0, y: 50 });
  });

  it("enlarges a smaller source to cover the box", () => {
    const result = geometry("fit=crop&w=800&h=800");
    expect(result.resize).toEqual({ width: 1600, height: 800 });
    expect(result.crop).toEqual({ x: 400, y: 0, width: 800, height: 800 });
  });

  it("applies the pixel ratio to the box", () => {
    expect(geometry("fit=crop&w=50&h=50&dpr=2").output).toEqual({ width: 100, height: 100 });
  });

  it("covers after rotating the source", () => {
    const result = geometry("fit=crop&w=100&h=100&rot=90");
    expect(result.resize).toEqual({ width: 100, height: 200 });
    expect(result.crop).toEqual({ x: 0, y: 50, width: 100, height: 100 });
  });

  it("fits inside the box and pads the rest", () => {
    const result = geometry("fit=fill&w=100&h=100");
    expect(result.resize).toEqual({ width: 100, height: 50 });
    expect(result.output).toEqual({ width: 100, height: 100 });
    expect(result.pad).toEqual({ width: 100, height: 100, anchorX: 0.5, anchorY: 0.5 });
    expect(result.crop).toBeUndefined();
  });

  it("places the padded image at the anchor", () => {
    expect(geometry("fit=fill&w=100&h=100&crop=top").pad).toMatchObject({
      anchorX: 0.5,
      anchorY: 0,
    });
    expect(geometry("fit=fill&w=100&h=100&crop=bottom,right").pad).toMatchObject({
      anchorX: 1,
      anchorY: 1,
    });
  });

  it("enlarges with fill and never with fillmax", () => {
    expect(geometry("fit=fill&w=800&h=800").resize).toEqual({ width: 800, height: 400 });
    const max = geometry("fit=fillmax&w=800&h=800");
    expect(max.resize).toEqual({ width: 400, height: 200 });
    expect(max.output).toEqual({ width: 800, height: 800 });
    expect(max.pad).toMatchObject({ width: 800, height: 800 });
  });

  it("needs no pad when the image fills the box", () => {
    const result = geometry("fit=fill&w=200&h=100");
    expect(result.resize).toEqual({ width: 200, height: 100 });
    expect(result.pad).toBeUndefined();
  });

  it("keeps the output equal to the resize for the other fit modes", () => {
    expect(geometry("w=100&h=100").output).toEqual({ width: 100, height: 50 });
    expect(geometry("w=100&h=100&fit=scale").output).toEqual({ width: 100, height: 100 });
  });
});

describe("computeGeometry rect", () => {
  const source = { width: 400, height: 200 };

  function geometry(query: string) {
    return computeGeometry({ source, params: parseParams(query) });
  }

  it("uses the region as the source of every other step", () => {
    const result = geometry("rect=100,50,200,100&w=100");
    expect(result.sourceRect).toEqual({ x: 100, y: 50, width: 200, height: 100 });
    expect(result.output).toEqual({ width: 100, height: 50 });
    expect(result.requiredScale).toBe(0.5);
  });

  it("returns no sourceRect without the parameter", () => {
    expect(geometry("w=100").sourceRect).toBeUndefined();
  });

  it("swaps the region size for a quarter turn", () => {
    expect(geometry("rect=0,0,200,100&rot=90").output).toEqual({ width: 100, height: 200 });
  });

  it("covers the box from the region", () => {
    const result = geometry("rect=0,0,200,100&fit=crop&w=50&h=50");
    expect(result.resize).toEqual({ width: 100, height: 50 });
    expect(result.crop).toEqual({ x: 25, y: 0, width: 50, height: 50 });
  });

  it("clamps the region to the image", () => {
    expect(geometry("rect=300,100,500,500").sourceRect).toEqual({
      x: 300,
      y: 100,
      width: 100,
      height: 100,
    });
  });

  it("throws when no pixel is left", () => {
    expect(() => geometry("rect=400,0,10,10")).toThrow("rect");
  });
});

describe("clampRect", () => {
  const source = { width: 10, height: 8 };

  it("keeps a region that fits", () => {
    expect(clampRect({ rect: { x: 1, y: 2, width: 3, height: 4 }, source })).toEqual({
      x: 1,
      y: 2,
      width: 3,
      height: 4,
    });
  });

  it("cuts w and h to the remaining pixels", () => {
    expect(clampRect({ rect: { x: 9, y: 7, width: 5, height: 5 }, source })).toEqual({
      x: 9,
      y: 7,
      width: 1,
      height: 1,
    });
  });

  it("returns undefined for x or y at or beyond the edge", () => {
    expect(clampRect({ rect: { x: 10, y: 0, width: 1, height: 1 }, source })).toBeUndefined();
    expect(clampRect({ rect: { x: 0, y: 8, width: 1, height: 1 }, source })).toBeUndefined();
  });

  it("returns undefined for an empty region", () => {
    expect(clampRect({ rect: { x: 0, y: 0, width: 0, height: 1 }, source })).toBeUndefined();
  });
});

describe("scaleRect", () => {
  const photo = { width: 4032, height: 3024 };
  const bucket1000 = { width: 1000, height: 750 };

  interface ScaleRow {
    name: string;
    rect: CropRect;
    source: Dimensions;
    target: Dimensions;
    expected: CropRect;
  }

  const scaleRows: Array<ScaleRow> = [
    {
      name: "the whole image maps to the whole copy",
      rect: { x: 0, y: 0, ...photo },
      source: photo,
      target: bucket1000,
      expected: { x: 0, y: 0, width: 1000, height: 750 },
    },
    {
      name: "a region touching the right and bottom edge ends at the edge of the copy",
      rect: { x: 3032, y: 2024, width: 1000, height: 1000 },
      source: photo,
      target: bucket1000,
      expected: { x: 752, y: 502, width: 248, height: 248 },
    },
    {
      name: "a 1px region keeps one pixel",
      rect: { x: 2000, y: 1500, width: 1, height: 1 },
      source: photo,
      target: bucket1000,
      expected: { x: 496, y: 372, width: 1, height: 1 },
    },
    {
      name: "a 1px region in the last pixel stays inside the copy",
      rect: { x: 4031, y: 3023, width: 1, height: 1 },
      source: photo,
      target: bucket1000,
      expected: { x: 999, y: 749, width: 1, height: 1 },
    },
    {
      name: "a 1px region at the origin",
      rect: { x: 0, y: 0, width: 1, height: 1 },
      source: photo,
      target: bucket1000,
      expected: { x: 0, y: 0, width: 1, height: 1 },
    },
    {
      name: "the centre half rounds half pixels up",
      rect: { x: 1008, y: 756, width: 2016, height: 1512 },
      source: photo,
      target: bucket1000,
      expected: { x: 250, y: 188, width: 500, height: 375 },
    },
    {
      name: "the same size is the identity",
      rect: { x: 17, y: 3, width: 101, height: 7 },
      source: photo,
      target: photo,
      expected: { x: 17, y: 3, width: 101, height: 7 },
    },
    {
      name: "a portrait source after EXIF orientation",
      rect: { x: 0, y: 2016, width: 3024, height: 2016 },
      source: { width: 3024, height: 4032 },
      target: { width: 750, height: 1000 },
      expected: { x: 0, y: 500, width: 750, height: 500 },
    },
  ];

  for (const row of scaleRows) {
    it(row.name, () => {
      expect(scaleRect({ rect: row.rect, source: row.source, target: row.target })).toEqual(
        row.expected,
      );
    });
  }

  it("stays inside the copy and keeps at least one pixel for every region", () => {
    const source = { width: 37, height: 23 };
    const target = { width: 10, height: 6 };
    const problems: Array<string> = [];
    for (let x = 0; x < source.width; x++) {
      for (let width = 1; x + width <= source.width; width++) {
        const rect = { x, y: x % source.height, width, height: 1 + (width % 5) };
        const clamped = clampRect({ rect, source });
        if (clamped == null) continue;
        const scaled = scaleRect({ rect: clamped, source, target });
        const inside =
          scaled.width >= 1 &&
          scaled.height >= 1 &&
          scaled.x + scaled.width <= target.width &&
          scaled.y + scaled.height <= target.height;
        if (!inside) problems.push(`${JSON.stringify(clamped)} -> ${JSON.stringify(scaled)}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("rect on size buckets", () => {
  const photo = { width: 4032, height: 3024 };

  interface BucketRow {
    query: string;
    bucket: number | undefined;
    region?: CropRect;
  }

  const bucketRows: Array<BucketRow> = [
    { query: "rect=0,0,800,600", bucket: undefined },
    { query: "rect=100,100,800,600&w=400", bucket: 2500 },
    { query: "rect=0,0,4032,3024&w=400", bucket: 500 },
    {
      query: "rect=0.25,0.25,0.5,0.5&w=400",
      bucket: 1000,
      region: { x: 250, y: 188, width: 500, height: 375 },
    },
    {
      query: "rect=center,middle,0.5,0.5&w=400",
      bucket: 1000,
      region: { x: 250, y: 188, width: 500, height: 375 },
    },
    { query: "rect=0,0,2016,1512&w=400&flip=h", bucket: 1000 },
    { query: "rect=0,0,2016,1512&w=400&rot=90", bucket: 1500 },
    { query: "rect=0,0,2016,1512&w=400&dpr=2", bucket: 2000 },
    { query: "rect=0,0,2016,1512&fit=crop&w=300&h=300", bucket: 1000 },
    { query: "rect=0,0,2016,1512&fit=fill&w=300&h=300", bucket: 1000 },
    { query: "rect=right,bottom,2016,1512&w=400", bucket: 1000 },
    { query: "rect=0,0,2016,1512&w=1200", bucket: 2500 },
    { query: "rect=0,0,2016,1512&w=1500", bucket: undefined },
  ];

  for (const row of bucketRows) {
    it(`${row.query} reads bucket ${row.bucket ?? "none (original)"}`, () => {
      const geometry = computeGeometry({ source: photo, params: parseParams(row.query) });
      const bucket = selectBucket({
        source: photo,
        requiredScale: geometry.requiredScale,
        sizeBuckets: defaultSizeBuckets,
        minSourceToBucketRatio: defaultMinSourceToBucketRatio,
      });
      expect(bucket).toBe(row.bucket);
      if (bucket == null || geometry.sourceRect == null) return;

      const scale = bucket / photo.width;
      const target = { width: bucket, height: Math.round(photo.height * scale) };
      const region = scaleRect({ rect: geometry.sourceRect, source: photo, target });
      if (row.region != null) expect(region).toEqual(row.region);
      const oriented = rotateDimensions({ source: region, rotation: geometry.rotate });
      expect(oriented.width).toBeGreaterThanOrEqual(geometry.resize.width - 1);
      expect(oriented.height).toBeGreaterThanOrEqual(geometry.resize.height - 1);
    });
  }
});

describe("rect fractions", () => {
  const source = { width: 400, height: 200 };

  function geometry(query: string) {
    return computeGeometry({ source, params: parseParams(query) });
  }

  it("resolves fractions against the oriented source and rounds to pixels", () => {
    expect(geometry("rect=0.25,0.5,0.5,0.5").sourceRect).toEqual({
      x: 100,
      y: 100,
      width: 200,
      height: 100,
    });
    expect(geometry("rect=0.3333,0,0.3333,1.0").sourceRect).toEqual({
      x: 133,
      y: 0,
      width: 133,
      height: 200,
    });
  });

  it("resolves full to the whole size and clamps it at the edge", () => {
    expect(geometry("rect=0,0,full,full").sourceRect).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
    expect(geometry("rect=100,0.5,full,full").sourceRect).toEqual({
      x: 100,
      y: 100,
      width: 300,
      height: 100,
    });
  });

  it("cuts fraction sizes that overflow", () => {
    expect(geometry("rect=0.5,0.5,2.0,5.5").sourceRect).toEqual({
      x: 200,
      y: 100,
      width: 200,
      height: 100,
    });
  });

  it("treats 1 as a pixel and 1.0 as the whole width", () => {
    expect(geometry("rect=0,0,1,1").sourceRect).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(geometry("rect=0,0,1.0,1.0").sourceRect).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
  });

  it("answers an error when no pixel remains", () => {
    expect(() => geometry("rect=1.0,0,0.5,0.5")).toThrow("rect");
    expect(() => geometry("rect=0,1.0,0.5,0.5")).toThrow("rect");
    expect(() => geometry("rect=0,0,0.001,0.5")).toThrow("rect");
    expect(
      clampRect({ rect: { x: { fraction: 0.5 }, y: 0, width: "full", height: 1 }, source }),
    ).toEqual({
      x: 200,
      y: 0,
      width: 200,
      height: 1,
    });
  });

  it("resolves the position keywords like imgix against the free space", () => {
    const rect = (x: RectValue, y: RectValue, width: RectValue, height: RectValue) =>
      clampRect({ rect: { x, y, width, height }, source });
    expect(rect("left", "top", 100, 50)).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    expect(rect("center", "middle", 100, 50)).toEqual({ x: 150, y: 75, width: 100, height: 50 });
    expect(rect("right", "bottom", 100, 50)).toEqual({ x: 300, y: 150, width: 100, height: 50 });
    expect(rect("center", "middle", { fraction: 0.5 }, { fraction: 0.5 })).toEqual({
      x: 100,
      y: 50,
      width: 200,
      height: 100,
    });
    expect(rect("right", "bottom", "full", "full")).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
    expect(rect("center", 0, 101, 10)).toEqual({ x: 150, y: 0, width: 101, height: 10 });
    expect(rect("right", "bottom", 999, 999)).toEqual({ x: 0, y: 0, width: 400, height: 200 });
  });

  it("resolves keywords from the query against the oriented source", () => {
    expect(geometry("rect=center,bottom,100,40").sourceRect).toEqual({
      x: 150,
      y: 160,
      width: 100,
      height: 40,
    });
    expect(geometry("rect=right,middle,0.25,0.5&w=50").sourceRect).toEqual({
      x: 300,
      y: 50,
      width: 100,
      height: 100,
    });
  });

  it("works on the region when combined with a resize", () => {
    const result = geometry("rect=0.25,0,0.5,1.0&w=100");
    expect(result.output).toEqual({ width: 100, height: 100 });
  });
});

describe("computeGeometry focal point", () => {
  const source = { width: 400, height: 200 };

  function geometry(query: string) {
    return computeGeometry({ source, params: parseParams(`fit=crop&w=100&h=100&${query}`) });
  }

  it("matches the centre anchor without fp-* and at zoom 1", () => {
    const centre = geometry("");
    expect(geometry("crop=focalpoint&fp-x=0.5&fp-y=0.5")).toEqual(centre);
    expect(geometry("crop=focalpoint&fp-x=0.5&fp-y=0.5").crop).toEqual({
      x: 50,
      y: 0,
      width: 100,
      height: 100,
    });
  });

  it("places the window at the corners and the centre", () => {
    expect(geometry("crop=focalpoint&fp-x=0&fp-y=0").crop).toMatchObject({ x: 0, y: 0 });
    expect(geometry("crop=focalpoint&fp-x=1&fp-y=1").crop).toMatchObject({ x: 100, y: 0 });
    expect(geometry("crop=focalpoint&fp-x=0.5&fp-y=0.5&fp-z=2").crop).toMatchObject({
      x: 150,
      y: 50,
    });
  });

  it("centres the window on the point when it fits", () => {
    const result = geometry("crop=focalpoint&fp-x=0.75&fp-y=0.5");
    expect(result.resize).toEqual({ width: 200, height: 100 });
    expect(result.crop).toMatchObject({ x: 100 });
    expect(geometry("crop=focalpoint&fp-x=0.6&fp-z=2").crop).toMatchObject({ x: 190 });
  });

  it("zooms around the point", () => {
    const result = geometry("crop=focalpoint&fp-x=0.5&fp-y=0.5&fp-z=2");
    expect(result.resize).toEqual({ width: 400, height: 200 });
    expect(result.output).toEqual({ width: 100, height: 100 });
    expect(geometry("crop=focalpoint&fp-x=0.5&fp-y=0.5&fp-z=1.5").resize).toEqual({
      width: 300,
      height: 150,
    });
    expect(geometry("crop=focalpoint&fp-x=0.5&fp-y=0.5&fp-z=10").resize).toEqual({
      width: 2000,
      height: 1000,
    });
  });

  it("computes requiredScale from the zoomed cover scale", () => {
    expect(geometry("").requiredScale).toBe(0.5);
    expect(geometry("crop=focalpoint&fp-x=0.2&fp-z=2").requiredScale).toBe(1);
    expect(geometry("crop=focalpoint&fp-x=0.2&fp-z=4").requiredScale).toBe(2);
  });

  it("keeps the window inside the image for every point and zoom", () => {
    for (const zoom of [1, 1.3, 2, 7.77, 100]) {
      for (let step = 0; step <= 20; step++) {
        const fraction = step / 20;
        const result = geometry(`crop=focalpoint&fp-x=${fraction}&fp-y=${fraction}&fp-z=${zoom}`);
        const { crop, resize } = result;
        if (crop == null) throw new Error("Expected a crop");
        expect(crop.x).toBeGreaterThanOrEqual(0);
        expect(crop.y).toBeGreaterThanOrEqual(0);
        expect(crop.x + crop.width).toBeLessThanOrEqual(resize.width);
        expect(crop.y + crop.height).toBeLessThanOrEqual(resize.height);
      }
    }
  });

  it("works on the rect region and after rotation", () => {
    const result = geometry("rect=0,0,200,100&crop=focalpoint&fp-x=1&fp-y=0");
    expect(result.crop).toEqual({ x: 100, y: 0, width: 100, height: 100 });
    const rotated = geometry("rot=90&crop=focalpoint&fp-y=1&fp-x=0");
    expect(rotated.crop).toMatchObject({ x: 0, y: 100 });
  });
});
