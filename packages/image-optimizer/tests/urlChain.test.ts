import { describe, expect, it } from "bun:test";

import { imageUrl } from "../src/imageUrl";
import { generateUrl } from "../src/url";
import type { Mutation, SourceSize } from "../src/url";
import regression from "./fixtures/urlRegression.json";
import { regressionCases } from "./urlRegressionCases";

const baseUrl = "https://cdn.example.com";
const assetsPathPrefix = "assets";
const path = "photos/cat.jpg";
const root = `${baseUrl}/${assetsPathPrefix}/${path}`;
const source: SourceSize = { width: 1000, height: 1000 };

function url(mutations: ReadonlyArray<Mutation>, sourceSize?: SourceSize): string {
  return generateUrl({ baseUrl, path, assetsPathPrefix, mutations, source: sourceSize });
}

function query(mutations: ReadonlyArray<Mutation>, sourceSize?: SourceSize): string {
  return url(mutations, sourceSize).slice(root.length);
}

describe("generateUrl regression without rect", () => {
  const cases = regressionCases();

  it("matches the output recorded before chains existed for every combination", () => {
    expect(cases.length).toBe(regression.length);
    const actual = cases.map((mutations) => {
      try {
        return query(mutations);
      } catch (error) {
        return `ERROR:${error instanceof Error ? error.message : String(error)}`;
      }
    });
    expect(actual).toEqual(regression);
  });

  it("keeps the order-insensitive behavior of one mutation per group", () => {
    cases.forEach((mutations, index) => {
      const expected = regression[index];
      if (expected == null || expected.startsWith("ERROR:")) return;
      expect(query([...mutations].reverse())).toBe(expected);
    });
  });

  it("ignores source when there is no rect", () => {
    const mutations: Array<Mutation> = [
      { type: "fitBox", width: 300, height: 200, enlarge: false },
    ];
    expect(url(mutations, source)).toBe(url(mutations));
  });
});

describe("generateUrl chains", () => {
  const fitBox500: Mutation = { type: "fitBox", width: 500, height: 500, enlarge: true };

  it("collapses the worked example into one URL", () => {
    const mutations: Array<Mutation> = [
      fitBox500,
      { type: "rect", x: 0, y: 100, width: 500, height: 300 },
      { type: "fitBox", width: 250, height: 150, enlarge: false },
    ];
    expect(url(mutations, source)).toBe(`${root}?h=150&rect=0,200,1000,600&w=250`);
  });

  it("collapses the 500x400 reading of the example", () => {
    const mutations: Array<Mutation> = [
      fitBox500,
      { type: "rect", x: 0, y: 100, width: 500, height: 400 },
      { type: "fitBox", width: 250, height: 150, enlarge: false },
    ];
    expect(url(mutations, source)).toBe(`${root}?h=150&rect=0,200,1000,800&w=188`);
  });

  it("keeps enlarge true as written", () => {
    const mutations: Array<Mutation> = [
      fitBox500,
      { type: "rect", x: 0, y: 100, width: 500, height: 300 },
      { type: "fitWidth", width: 250, enlarge: true },
    ];
    expect(url(mutations, source)).toBe(`${root}?rect=0,200,1000,600&w=250`);
  });

  it("caps a later enlarge false at the size of the chain, not of the original", () => {
    const mutations: Array<Mutation> = [
      fitBox500,
      { type: "rect", x: 0, y: 100, width: 500, height: 300 },
      { type: "fitBox", width: 800, height: 800, enlarge: false },
    ];
    expect(url(mutations, source)).toBe(`${root}?h=300&rect=0,200,1000,600&w=500`);
  });

  it("uses the size of the chain when no size mutation follows the rect", () => {
    const mutations: Array<Mutation> = [
      fitBox500,
      { type: "rect", x: 0, y: 100, width: 500, height: 300 },
    ];
    expect(url(mutations, source)).toBe(`${root}?h=300&rect=0,200,1000,600&w=500`);
  });

  it("needs no source when the rect comes first", () => {
    expect(
      query([
        { type: "rect", x: 10, y: 20, width: 300, height: 200 },
        { type: "fitBox", width: 150, height: 100, enlarge: false },
      ]),
    ).toBe("?fit=max&h=100&rect=10,20,300,200&w=150");
  });

  it("adds up rects without a source", () => {
    expect(
      query([
        { type: "rect", x: 100, y: 100, width: 800, height: 800 },
        { type: "rect", x: 50, y: 60, width: 100, height: 200 },
      ]),
    ).toBe("?rect=150,160,100,200");
  });

  it("cuts the second rect to the first one", () => {
    expect(
      query([
        { type: "rect", x: 100, y: 100, width: 800, height: 800 },
        { type: "rect", x: 700, y: 0, width: 500, height: 50 },
      ]),
    ).toBe("?rect=800,100,100,50");
  });

  it("clamps against the known source size", () => {
    expect(query([{ type: "rect", x: 900, y: 0, width: 500, height: 50 }], source)).toBe(
      "?rect=900,0,100,50",
    );
    expect(
      query(
        [
          { type: "rect", x: 900, y: 0, width: 500, height: 50 },
          { type: "rect", x: 0, y: 0, width: 80, height: 10 },
        ],
        source,
      ),
    ).toBe("?rect=900,0,80,10");
  });

  it("stretches mid chain with different factors per axis", () => {
    expect(
      query(
        [
          { type: "stretch", width: 500, height: 250 },
          { type: "rect", x: 100, y: 50, width: 200, height: 100 },
          { type: "fitWidth", width: 100, enlarge: true },
        ],
        source,
      ),
    ).toBe("?rect=200,200,400,400&w=100");
  });

  it("allows the size group to repeat more than twice with rects in between", () => {
    expect(
      query(
        [
          { type: "fitWidth", width: 500, enlarge: true },
          { type: "rect", x: 0, y: 0, width: 250, height: 250 },
          { type: "fitWidth", width: 100, enlarge: true },
          { type: "rect", x: 0, y: 0, width: 50, height: 50 },
          { type: "fitWidth", width: 25, enlarge: true },
        ],
        source,
      ),
    ).toBe("?rect=0,0,250,250&w=25");
  });

  it("keeps rotate, flip, pixel ratio, background and output", () => {
    expect(
      query([
        { type: "toWebp", quality: 80 },
        { type: "background", color: "fff" },
        { type: "rect", x: 0, y: 200, width: 1000, height: 600 },
        { type: "rotate", degrees: 90 },
        { type: "flip", direction: "horizontal" },
        { type: "fitWidth", width: 250, enlarge: true },
        { type: "pixelRatio", ratio: 2 },
      ]),
    ).toBe("?bg=ffffff&dpr=2&flip=h&fm=webp&q=80&rect=0,200,1000,600&rot=90&w=250");
  });

  it("rounds mapped coordinates to whole pixels", () => {
    expect(
      query(
        [
          { type: "fitBox", width: 333, height: 333, enlarge: false },
          { type: "rect", x: 1, y: 1, width: 100, height: 100 },
        ],
        source,
      ),
    ).toBe("?h=100&rect=3,3,300,300&w=100");
  });
});

describe("generateUrl chain errors", () => {
  const fitBox500: Mutation = { type: "fitBox", width: 500, height: 500, enlarge: true };
  const rect: Mutation = { type: "rect", x: 0, y: 0, width: 100, height: 100 };

  it("asks for the source when a size mutation comes before a rect", () => {
    expect(() => url([fitBox500, rect])).toThrow(
      /"fitBox" at position 0 is followed by "rect".*source: \{ width, height \}/,
    );
  });

  it("rejects a rect outside the current image", () => {
    expect(() =>
      url([fitBox500, { type: "rect", x: 500, y: 0, width: 10, height: 10 }], source),
    ).toThrow('"rect" x 500 lies outside the current image');
  });

  it("rejects invalid rect values and source", () => {
    expect(() => url([{ type: "rect", x: -1, y: 0, width: 10, height: 10 }])).toThrow(
      '"rect.x" must be an integer',
    );
    expect(() => url([{ type: "rect", x: 0, y: 0, width: 0, height: 10 }])).toThrow(
      '"rect.width" must be an integer',
    );
    expect(() => url([fitBox500, rect], { width: 0, height: 10 })).toThrow(
      '"source.width" must be an integer',
    );
  });

  it("rejects two size mutations without a rect in between", () => {
    expect(() =>
      url([fitBox500, { type: "fitWidth", width: 10, enlarge: true }, rect], source),
    ).toThrow('"fitBox" at position 0 and "fitWidth" at position 1 are not separated by a "rect"');
    expect(() =>
      url([
        { type: "fitBox", width: 5, height: 5, enlarge: true },
        { type: "stretch", width: 1, height: 1 },
      ]),
    ).toThrow("both set the size");
  });

  it("rejects rotate and flip at positions the optimizer can not honor", () => {
    expect(() => url([{ type: "rotate", degrees: 90 }, rect], source)).toThrow(
      '"rotate" at position 0 comes before a "rect"',
    );
    expect(() => url([rect, fitBox500, { type: "flip", direction: "both" }], source)).toThrow(
      '"flip" at position 2 comes after a size mutation',
    );
  });

  it("rejects a pixel ratio before the size mutation", () => {
    expect(() =>
      url([{ type: "pixelRatio", ratio: 2 }, rect, { type: "fitWidth", width: 10, enlarge: true }]),
    ).toThrow('"pixelRatio" at position 0 comes before a size mutation');
  });

  it("keeps the pixelRatio needs a size error", () => {
    expect(() => url([rect, { type: "pixelRatio", ratio: 2 }])).toThrow(
      '"pixelRatio" needs a size mutation',
    );
  });

  it("rejects pixel ratio with enlarge false after a resize and a rect", () => {
    expect(() =>
      url(
        [
          fitBox500,
          { type: "rect", x: 0, y: 0, width: 100, height: 100 },
          { type: "fitWidth", width: 50, enlarge: false },
          { type: "pixelRatio", ratio: 2 },
        ],
        source,
      ),
    ).toThrow('"pixelRatio" can not be combined with "fitWidth" and enlarge false');
  });

  it("accepts pixel ratio with enlarge false when nothing was resized before", () => {
    expect(
      query([
        rect,
        { type: "fitWidth", width: 50, enlarge: false },
        { type: "pixelRatio", ratio: 2 },
      ]),
    ).toBe("?dpr=2&fit=max&rect=0,0,100,100&w=50");
  });

  it("rejects coverBox and padBox that are followed by a rect", () => {
    expect(() =>
      url([{ type: "coverBox", width: 100, height: 100, position: "center" }, rect], source),
    ).toThrow('"coverBox" at position 0 is followed by "rect"');
    expect(() =>
      url(
        [{ type: "padBox", width: 100, height: 100, enlarge: true, position: "center" }, rect],
        source,
      ),
    ).toThrow('"padBox" at position 0 is followed by "rect"');
  });

  it("accepts coverBox and padBox after the last rect", () => {
    expect(
      query(
        [
          fitBox500,
          { type: "rect", x: 0, y: 0, width: 300, height: 300 },
          { type: "coverBox", width: 100, height: 50, position: "top" },
        ],
        source,
      ),
    ).toBe("?crop=top&fit=crop&h=50&rect=0,0,600,600&w=100");
    expect(() =>
      url(
        [
          fitBox500,
          { type: "rect", x: 0, y: 0, width: 300, height: 300 },
          { type: "padBox", width: 100, height: 50, enlarge: false, position: "top" },
        ],
        source,
      ),
    ).toThrow('"padBox" with enlarge false after a resize and a "rect"');
  });
});

describe("imageUrl builder", () => {
  const props = { baseUrl, path, assetsPathPrefix, source };

  it("gives the same URL as the array for the worked example", () => {
    const fromBuilder = imageUrl(props)
      .fitBox({ width: 500, height: 500, enlarge: true })
      .rect({ x: 0, y: 100, width: 500, height: 300 })
      .fitBox({ width: 250, height: 150, enlarge: false })
      .toWebp()
      .url();
    const fromArray = generateUrl({
      ...props,
      mutations: [
        { type: "fitBox", width: 500, height: 500, enlarge: true },
        { type: "rect", x: 0, y: 100, width: 500, height: 300 },
        { type: "fitBox", width: 250, height: 150, enlarge: false },
        { type: "toWebp" },
      ],
    });
    expect(fromBuilder).toBe(fromArray);
    expect(fromBuilder).toBe(`${root}?fm=webp&h=150&rect=0,200,1000,600&w=250`);
  });

  it("covers every mutation and equals the array", () => {
    const builder = imageUrl({ baseUrl, path, assetsPathPrefix })
      .rotate({ degrees: 180 })
      .flip({ direction: "vertical" })
      .coverBox({ width: 200, height: 100, position: "bottomRight" })
      .pixelRatio({ ratio: 2 })
      .background({ color: "000" })
      .auto({ quality: 60 });
    expect(builder.url()).toBe(
      generateUrl({ baseUrl, path, assetsPathPrefix, mutations: builder.mutations() }),
    );
    expect(builder.mutations().map((mutation) => mutation.type)).toEqual([
      "rotate",
      "flip",
      "coverBox",
      "pixelRatio",
      "background",
      "auto",
    ]);
  });

  it("builds every remaining mutation", () => {
    const types = [
      imageUrl(props).fitWidth({ width: 1, enlarge: true }),
      imageUrl(props).fitHeight({ height: 1, enlarge: true }),
      imageUrl(props).stretch({ width: 1, height: 1 }),
      imageUrl(props).padBox({ width: 1, height: 1, enlarge: true, position: "center" }),
      imageUrl(props).toJpeg({ quality: 10 }),
      imageUrl(props).toPng(),
      imageUrl(props).placeholder(),
      imageUrl(props).original(),
    ].map((builder) =>
      builder
        .mutations()
        .map((mutation) => mutation.type)
        .join(),
    );
    expect(types).toEqual([
      "fitWidth",
      "fitHeight",
      "stretch",
      "padBox",
      "toJpeg",
      "toPng",
      "placeholder",
      "original",
    ]);
  });

  it("builds original and rejects it combined, like the array", () => {
    expect(imageUrl(props).original().url()).toBe(
      generateUrl({ ...props, mutations: [{ type: "original" }] }),
    );
    expect(imageUrl(props).original().url()).toBe(`${root}?original=1`);
    expect(() => imageUrl(props).original().toWebp().url()).toThrow(
      '"original" can not be combined with other mutations, remove "toWebp"',
    );
    expect(() =>
      imageUrl(props).rect({ x: 0, y: 0, width: 5, height: 5 }).original().url(),
    ).toThrow('"original" can not be combined');
  });

  it("does not change an earlier builder", () => {
    const first = imageUrl(props).fitWidth({ width: 100, enlarge: true });
    const second = first.toPng();
    expect(first.mutations().length).toBe(1);
    expect(second.mutations().length).toBe(2);
    expect(imageUrl(props).url()).toBe(root);
  });

  it("throws the same errors as the array", () => {
    expect(() =>
      imageUrl({ baseUrl, path, assetsPathPrefix })
        .fitBox({ width: 500, height: 500, enlarge: true })
        .rect({ x: 0, y: 0, width: 10, height: 10 })
        .url(),
    ).toThrow("source");
  });
});

describe("generateUrl rectFraction", () => {
  const fitBox500: Mutation = { type: "fitBox", width: 500, height: 500, enlarge: true };
  const quarter: Mutation = { type: "rectFraction", x: 0.25, y: 0.25, width: 0.5, height: 0.5 };

  it("writes the fractions and needs no source when it comes first", () => {
    expect(url([quarter])).toBe(`${root}?rect=0.25,0.25,0.5,0.5`);
    expect(url([{ type: "rectFraction", x: 0, y: 0, width: "full", height: 1 }])).toBe(
      `${root}?rect=0.0,0.0,full,1.0`,
    );
    expect(url([{ ...quarter, x: 0.123456 }])).toBe(`${root}?rect=0.1235,0.25,0.5,0.5`);
  });

  it("writes the position keywords as keywords and keeps the other values", () => {
    expect(url([{ ...quarter, x: "center", y: "middle" }])).toBe(
      `${root}?rect=center,middle,0.5,0.5`,
    );
    expect(url([{ ...quarter, x: "right", y: 0.25 }])).toBe(`${root}?rect=right,0.25,0.5,0.5`);
    expect(url([{ ...quarter, x: 0.25, y: "bottom" }])).toBe(`${root}?rect=0.25,bottom,0.5,0.5`);
    expect(
      url([
        fitBox500,
        { ...quarter, x: "left", y: "top" },
        { type: "fitBox", width: 100, height: 100, enlarge: true },
      ]),
    ).toBe(`${root}?h=100&rect=left,top,0.5,0.5&w=100`);
  });

  it("resolves keywords to pixels when the chain needs source", () => {
    const pixel: Mutation = { type: "rect", x: 0, y: 0, width: 500, height: 500 };
    expect(url([pixel, { ...quarter, x: "center", y: "bottom" }], source)).toBe(
      `${root}?rect=125,250,250,250`,
    );
  });

  it("rejects keywords for the wrong axis", () => {
    expect(() => url([Object.assign({}, quarter, { x: "middle" })])).toThrow("rectFraction.x");
    expect(() => url([Object.assign({}, quarter, { y: "left" })])).toThrow("rectFraction.y");
  });

  it("combines with a following size mutation", () => {
    expect(url([quarter, { type: "fitBox", width: 250, height: 150, enlarge: false }])).toBe(
      `${root}?fit=max&h=150&rect=0.25,0.25,0.5,0.5&w=250`,
    );
  });

  it("passes through after a resize without source, because resizing keeps fractions", () => {
    const expected = `${root}?h=150&rect=0.25,0.25,0.5,0.5&w=250`;
    const after: Mutation = { type: "fitBox", width: 250, height: 150, enlarge: true };
    expect(url([fitBox500, quarter, after])).toBe(expected);
    expect(url([fitBox500, quarter, after], source)).toBe(expected);
    expect(url([{ type: "stretch", width: 400, height: 100 }, quarter, after])).toBe(expected);
    expect(url([{ type: "fitWidth", width: 400, enlarge: false }, quarter, after])).toBe(expected);
  });

  it("computes the canvas size when source is given and no size follows", () => {
    expect(url([fitBox500, quarter], source)).toBe(`${root}?h=250&rect=0.25,0.25,0.5,0.5&w=250`);
  });

  it("caps enlarge false at the canvas only when source is given", () => {
    const capped: Mutation = { type: "fitBox", width: 250, height: 150, enlarge: false };
    expect(url([fitBox500, quarter, capped], source)).toBe(
      `${root}?h=150&rect=0.25,0.25,0.5,0.5&w=150`,
    );
    expect(() => url([fitBox500, quarter, capped])).toThrow("enlarge false");
  });

  it("throws without source when a resize precedes it and no size follows", () => {
    expect(() => url([fitBox500, quarter])).toThrow('Pass "source');
  });

  it("rejects coverBox and padBox before it, they change the canvas", () => {
    expect(() =>
      url([{ type: "coverBox", width: 100, height: 100, position: "center" }, quarter, fitBox500]),
    ).toThrow("coverBox");
    expect(() =>
      url([
        { type: "padBox", width: 100, height: 100, enlarge: true, position: "center" },
        quarter,
        fitBox500,
      ]),
    ).toThrow("padBox");
  });

  it("needs source next to another rect and resolves everything to pixels", () => {
    const pixel: Mutation = { type: "rect", x: 0, y: 0, width: 100, height: 100 };
    expect(() => url([quarter, pixel])).toThrow("source");
    expect(() => url([pixel, quarter])).toThrow("source");
    expect(url([quarter, pixel], source)).toBe(`${root}?rect=250,250,100,100`);
    expect(
      url(
        [
          { type: "rect", x: 0, y: 0, width: 500, height: 500 },
          { ...quarter, width: "full", height: "full" },
        ],
        source,
      ),
    ).toBe(`${root}?rect=125,125,375,375`);
    expect(url([quarter, quarter], source)).toBe(`${root}?rect=375,375,250,250`);
  });

  it("combines with rotate, flip and pixelRatio like a pixel rect", () => {
    expect(
      url([
        quarter,
        { type: "rotate", degrees: 90 },
        { type: "fitBox", width: 100, height: 100, enlarge: true },
        { type: "pixelRatio", ratio: 2 },
      ]),
    ).toBe(`${root}?dpr=2&h=100&rect=0.25,0.25,0.5,0.5&rot=90&w=100`);
    expect(() => url([{ type: "rotate", degrees: 90 }, quarter])).toThrow("rotate");
  });

  it("rejects values the URL can not express", () => {
    expect(() => url([{ ...quarter, x: 1 }])).toThrow("rectFraction.x");
    expect(() => url([{ ...quarter, y: -0.1 }])).toThrow("rectFraction.y");
    expect(() => url([{ ...quarter, x: Number.NaN }])).toThrow("rectFraction.x");
    expect(() => url([{ ...quarter, width: 0 }])).toThrow("rectFraction.width");
    expect(() => url([{ ...quarter, height: 1000 }])).toThrow("rectFraction.height");
  });

  it("builds the same URL through the builder", () => {
    expect(
      imageUrl({ baseUrl, path, assetsPathPrefix })
        .fitBox({ width: 500, height: 500, enlarge: true })
        .rectFraction({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 })
        .fitBox({ width: 250, height: 150, enlarge: true })
        .url(),
    ).toBe(`${root}?h=150&rect=0.25,0.25,0.5,0.5&w=250`);
  });
});
