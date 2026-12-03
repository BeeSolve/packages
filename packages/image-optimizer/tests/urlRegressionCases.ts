import type { Mutation } from "../src/url";

const sizes: ReadonlyArray<Mutation | undefined> = [
  undefined,
  { type: "fitBox", width: 400, height: 300, enlarge: true },
  { type: "fitBox", width: 400, height: 300, enlarge: false },
  { type: "fitWidth", width: 640, enlarge: true },
  { type: "fitWidth", width: 640, enlarge: false },
  { type: "fitHeight", height: 480, enlarge: true },
  { type: "fitHeight", height: 480, enlarge: false },
  { type: "stretch", width: 300, height: 200 },
  { type: "coverBox", width: 200, height: 200, position: "center" },
  { type: "coverBox", width: 200, height: 100, position: "topLeft" },
  { type: "padBox", width: 300, height: 300, enlarge: true, position: "bottomRight" },
  { type: "padBox", width: 300, height: 300, enlarge: false, position: "center" },
];

const pixelRatios: ReadonlyArray<Mutation | undefined> = [
  undefined,
  { type: "pixelRatio", ratio: 1 },
  { type: "pixelRatio", ratio: 2 },
  { type: "pixelRatio", ratio: 1.5 },
];

const rotationsAndFlips: ReadonlyArray<Array<Mutation>> = [
  [],
  [
    { type: "rotate", degrees: 90 },
    { type: "flip", direction: "horizontal" },
  ],
  [
    { type: "rotate", degrees: 180 },
    { type: "flip", direction: "vertical" },
  ],
  [
    { type: "rotate", degrees: 270 },
    { type: "flip", direction: "both" },
  ],
  [{ type: "rotate", degrees: 90 }],
  [{ type: "flip", direction: "both" }],
];

const backgrounds: ReadonlyArray<Mutation | undefined> = [
  undefined,
  { type: "background", color: "fff" },
  { type: "background", color: "80ff0000" },
];

const outputs: ReadonlyArray<Mutation | undefined> = [
  undefined,
  { type: "toWebp" },
  { type: "toWebp", quality: 80 },
  { type: "toJpeg", quality: 75 },
  { type: "toPng" },
  { type: "auto", quality: 50 },
  { type: "placeholder" },
];

export function regressionCases(): Array<Array<Mutation>> {
  const groups = [sizes, pixelRatios, backgrounds, outputs];
  let cases: Array<Array<Mutation>> = rotationsAndFlips.map((variant) => [...variant]);
  for (const group of groups) {
    cases = cases.flatMap((current) =>
      group.map((variant) => (variant == null ? current : [...current, variant])),
    );
  }
  return cases;
}
