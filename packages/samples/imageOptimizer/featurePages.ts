import { imageUrl } from "@beesolve/image-optimizer";
import type { ImageUrlBuilder, SourceSize } from "@beesolve/image-optimizer";

import type { Section, TestCase } from "./testPages.ts";

/** Size of every sample photo after EXIF orientation (`04.jpeg` is stored rotated). */
export const photoSizes: Record<string, SourceSize> = {
  "01.jpeg": { width: 4032, height: 3024 },
  "02.jpeg": { width: 5712, height: 4284 },
  "03.jpeg": { width: 4032, height: 3024 },
  "04.jpeg": { width: 3024, height: 4032 },
};

export interface ChainCase {
  name: string;
  expected: string;
  photo: string;
  /** Size of the image the chain must produce. */
  size: SourceSize;
  chain: (start: ImageUrlBuilder) => ImageUrlBuilder;
}

export interface QueryCase {
  name: string;
  expected: string;
  photo: string;
  query: string;
  /** Exact size of the response, unset when the case only compares output. */
  size?: SourceSize;
}

/** Chains built with the SDK. The size of each is asserted by `verify.ts`. */
export const chainCases: Array<ChainCase> = [
  {
    name: "worked example: fitBox, rect, fitBox",
    expected:
      "250x125: the 4032x3024 photo shrinks to 500x375, rows 50 to 300 stay, then it fits 250x150",
    photo: "01.jpeg",
    size: { width: 250, height: 125 },
    chain: (start) =>
      start
        .fitBox({ width: 500, height: 500, enlarge: true })
        .rect({ x: 0, y: 50, width: 500, height: 250 })
        .fitBox({ width: 250, height: 150, enlarge: false }),
  },
  {
    name: "fitBox 1000, rect, fitBox cover size",
    expected: "300x300 square of the middle of the 1000 px version of the 5712x4284 photo",
    photo: "02.jpeg",
    size: { width: 300, height: 300 },
    chain: (start) =>
      start
        .fitBox({ width: 1000, height: 1000, enlarge: false })
        .rect({ x: 250, y: 100, width: 500, height: 500 })
        .fitBox({ width: 300, height: 300, enlarge: true }),
  },
  {
    name: "rect first, then fitWidth",
    expected: "400x300, the centre of the photo, no source needed",
    photo: "01.jpeg",
    size: { width: 400, height: 300 },
    chain: (start) =>
      start
        .rect({ x: 1000, y: 500, width: 2000, height: 1500 })
        .fitWidth({ width: 400, enlarge: false }),
  },
  {
    name: "rectFraction, then fitBox",
    expected: "400x300, the middle quarter of the photo",
    photo: "03.jpeg",
    size: { width: 400, height: 300 },
    chain: (start) =>
      start
        .rectFraction({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 })
        .fitBox({ width: 400, height: 400, enlarge: true }),
  },
  {
    name: "fitBox, rectFraction, fitBox",
    expected: "300x225, the top right quarter, fractions of the resized canvas",
    photo: "01.jpeg",
    size: { width: 300, height: 225 },
    chain: (start) =>
      start
        .fitBox({ width: 1000, height: 1000, enlarge: true })
        .rectFraction({ x: 0.5, y: 0, width: "full", height: 0.5 })
        .fitBox({ width: 300, height: 300, enlarge: true }),
  },
  {
    name: "rectFraction full",
    expected: "300x450, the right half of the photo (full height)",
    photo: "01.jpeg",
    size: { width: 300, height: 450 },
    chain: (start) =>
      start
        .rectFraction({ x: 0.5, y: 0, width: "full", height: "full" })
        .fitWidth({ width: 300, enlarge: true }),
  },
  {
    name: "rectFraction with keywords, then fitBox",
    expected: "400x300, the centered half",
    photo: "01.jpeg",
    size: { width: 400, height: 300 },
    chain: (start) =>
      start
        .rectFraction({ x: "center", y: "middle", width: 0.5, height: 0.5 })
        .fitBox({ width: 400, height: 300, enlarge: true }),
  },
  {
    name: "rect, rotate, fitWidth",
    expected: "200x400, the top left of the photo turned clockwise",
    photo: "01.jpeg",
    size: { width: 200, height: 400 },
    chain: (start) =>
      start
        .rect({ x: 0, y: 0, width: 2000, height: 1000 })
        .rotate({ degrees: 90 })
        .fitWidth({ width: 200, enlarge: true }),
  },
  {
    name: "rect, coverBox",
    expected: "300x200 cover crop of the top left 3000x3000 square",
    photo: "01.jpeg",
    size: { width: 300, height: 200 },
    chain: (start) =>
      start
        .rect({ x: 0, y: 0, width: 3000, height: 3000 })
        .coverBox({ width: 300, height: 200, position: "center" }),
  },
  {
    name: "rect, coverBox with a focal point",
    expected: "300x300, from the left part of the left half of the photo",
    photo: "01.jpeg",
    size: { width: 300, height: 300 },
    chain: (start) =>
      start
        .rect({ x: 0, y: 0, width: 2000, height: 3024 })
        .coverBox({ width: 300, height: 300, position: { x: 0.2, y: 0.5 } }),
  },
  {
    name: "rect, fitBox, pixelRatio 2",
    expected: "400x300 (a 200x150 box at 2x)",
    photo: "01.jpeg",
    size: { width: 400, height: 300 },
    chain: (start) =>
      start
        .rect({ x: 0, y: 0, width: 2000, height: 1500 })
        .fitBox({ width: 200, height: 150, enlarge: true })
        .pixelRatio({ ratio: 2 }),
  },
];

/** Hand-written query URLs for `rect`, including clamped values. */
export const rectQueryCases: Array<QueryCase> = [
  {
    name: "rect in pixels",
    expected: "800x600 region of the photo, not resized",
    photo: "01.jpeg",
    query: "rect=100,100,800,600",
    size: { width: 800, height: 600 },
  },
  {
    name: "rect then w",
    expected: "400x300, the 2000x1500 region at 1000,500 scaled down",
    photo: "01.jpeg",
    query: "rect=1000,500,2000,1500&w=400",
    size: { width: 400, height: 300 },
  },
  {
    name: "clamped: width and height run past the edge",
    expected: "532x524, the bottom right corner (cut to what remains of 4032x3024)",
    photo: "01.jpeg",
    query: "rect=3500,2500,2000,2000",
    size: { width: 532, height: 524 },
  },
  {
    name: "clamped: width only",
    expected: "1032x1000, the right edge strip",
    photo: "01.jpeg",
    query: "rect=3000,0,5000,1000",
    size: { width: 1032, height: 1000 },
  },
  {
    name: "clamped: height only",
    expected: "100x24, a thin strip at the bottom",
    photo: "01.jpeg",
    query: "rect=0,3000,100,100",
    size: { width: 100, height: 24 },
  },
  {
    name: "rect on a portrait photo (EXIF orientation)",
    expected: "500x800 from the oriented 3024x4032 image, a normal upright cut",
    photo: "04.jpeg",
    query: "rect=1000,1500,500,800",
    size: { width: 500, height: 800 },
  },
  {
    name: "rect with fit=crop",
    expected: "300x200 cover crop of the 2000x2000 region at the top left",
    photo: "01.jpeg",
    query: "crop=center&fit=crop&h=200&rect=0,0,2000,2000&w=300",
    size: { width: 300, height: 200 },
  },
  {
    name: "rect with rot",
    expected: "200x400, the 2000x1000 region turned clockwise",
    photo: "01.jpeg",
    query: "rect=0,0,2000,1000&rot=90&w=200",
    size: { width: 200, height: 400 },
  },
  {
    name: "fraction rect",
    expected: "400x300, the middle quarter",
    photo: "01.jpeg",
    query: "rect=0.25,0.25,0.5,0.5&w=400",
    size: { width: 400, height: 300 },
  },
  {
    name: "fraction rect, full height",
    expected: "300x450, the right half",
    photo: "01.jpeg",
    query: "rect=0.5,0,full,full&w=300",
    size: { width: 300, height: 450 },
  },
  {
    name: "fraction rect, full width, half height",
    expected: "400x150, the top half",
    photo: "01.jpeg",
    query: "rect=0,0,full,0.5&w=400",
    size: { width: 400, height: 150 },
  },
  {
    name: "fraction rect, mixed with pixels",
    expected: "300x300 from pixel x and y and fraction width and height",
    photo: "01.jpeg",
    query: "rect=100,200,0.5,0.5&w=300&h=300&fit=crop",
    size: { width: 300, height: 300 },
  },
  {
    name: "clamped fraction rect",
    expected: "400x300, the bottom right quarter (width and height 1.0 cut to what remains)",
    photo: "01.jpeg",
    query: "rect=0.5,0.5,1.0,1.0&w=400",
    size: { width: 400, height: 300 },
  },
  {
    name: "keywords: centered region",
    expected: "400x300, the middle of the photo (center and middle)",
    photo: "01.jpeg",
    query: "rect=center,middle,2000,1500&w=400",
    size: { width: 400, height: 300 },
  },
  {
    name: "keywords: top left corner",
    expected: "400x300, the top left quarter (left and top)",
    photo: "01.jpeg",
    query: "rect=left,top,0.5,0.5&w=400",
    size: { width: 400, height: 300 },
  },
  {
    name: "keywords: bottom right corner",
    expected: "400x300, the bottom right quarter (right and bottom)",
    photo: "01.jpeg",
    query: "rect=right,bottom,0.5,0.5&w=400",
    size: { width: 400, height: 300 },
  },
  {
    name: "keywords: right edge strip, full height",
    expected: "200x600, the right quarter of the width at full height",
    photo: "01.jpeg",
    query: "rect=right,top,0.25,full&h=600",
    size: { width: 200, height: 600 },
  },
  {
    name: "keywords: mixed with pixels, upper-case input",
    expected: "300x300, 1000x1000 pixels centered horizontally and at y=100",
    photo: "01.jpeg",
    query: "rect=CENTER,100,1000,1000&w=300&h=300",
    size: { width: 300, height: 300 },
  },
];

/** Hand-written query URLs for the focal point and `crop=entropy`. */
export const focalQueryCases: Array<QueryCase> = [
  {
    name: "focal point at the left edge",
    expected: "400x400, the left side of the photo",
    photo: "01.jpeg",
    query: "crop=focalpoint&fit=crop&fp-x=0&fp-y=0.5&h=400&w=400",
    size: { width: 400, height: 400 },
  },
  {
    name: "focal point at the right edge",
    expected: "400x400, the right side of the photo",
    photo: "01.jpeg",
    query: "crop=focalpoint&fit=crop&fp-x=1&fp-y=0.5&h=400&w=400",
    size: { width: 400, height: 400 },
  },
  {
    name: "focal point, portrait photo, top",
    expected: "400x400, the top of the portrait",
    photo: "04.jpeg",
    query: "crop=focalpoint&fit=crop&fp-x=0.5&fp-y=0&h=400&w=400",
    size: { width: 400, height: 400 },
  },
  {
    name: "focal point, portrait photo, bottom",
    expected: "400x400, the bottom of the portrait",
    photo: "04.jpeg",
    query: "crop=focalpoint&fit=crop&fp-x=0.5&fp-y=1&h=400&w=400",
    size: { width: 400, height: 400 },
  },
  {
    name: "focal point with zoom 3",
    expected: "400x400, a three times magnified part around 0.3, 0.4",
    photo: "01.jpeg",
    query: "crop=focalpoint&fit=crop&fp-x=0.3&fp-y=0.4&fp-z=3&h=400&w=400",
    size: { width: 400, height: 400 },
  },
  {
    name: "same point, zoom 1",
    expected: "400x400, the whole photo around 0.3, 0.4 for comparison with zoom 3",
    photo: "01.jpeg",
    query: "crop=focalpoint&fit=crop&fp-x=0.3&fp-y=0.4&h=400&w=400",
    size: { width: 400, height: 400 },
  },
  {
    name: "entropy, wide box",
    expected: "800x300, the busiest strip of the photo",
    photo: "02.jpeg",
    query: "crop=entropy&fit=crop&h=300&w=800",
    size: { width: 800, height: 300 },
  },
  {
    name: "entropy, tall box",
    expected: "300x600, the busiest column of the photo",
    photo: "01.jpeg",
    query: "crop=entropy&fit=crop&h=600&w=300",
    size: { width: 300, height: 600 },
  },
];

export const entropyPhotos = ["01.jpeg", "02.jpeg", "03.jpeg", "04.jpeg"];

/** Pages of the features added after the first sample: rect, chains, original, focal point. */
export function rectSections(): Array<Section> {
  const chainCasesOnPage: Array<TestCase> = chainCases.map((chainCase) => ({
    name: chainCase.name,
    expected: chainCase.expected,
    url: chainUrl(chainCase),
  }));
  return [
    {
      title: "rect in pixels, fractions and full, with clamping",
      description:
        "Hand-written query URLs. The first image shows the whole photo at 400 px for orientation. Clamped cases ask for more than the image has, the optimizer cuts to what remains.",
      cases: [
        {
          name: "whole photo",
          expected: "4032x3024 at 400 wide, for orientation",
          url: queryUrl({ photo: "01.jpeg", query: "w=400" }),
        },
        ...rectQueryCases.map(queryCaseToTestCase),
      ],
    },
    {
      title: "Chains from generateUrl and imageUrl",
      description:
        "Built with the imageUrl builder and the real photo sizes passed as source. Each chain is collapsed into one URL, the optimizer touches the pixels once. The expected size is the exact size the response must have.",
      cases: chainCasesOnPage,
    },
  ];
}

export function focalSections(): Array<Section> {
  const generated: Array<TestCase> = entropyPhotos.map((photo) => ({
    name: `entropy, coverBox 400x400 on ${photo}`,
    expected: "400x400, centred on the area with the most detail",
    url: sdkUrl(photo).coverBox({ width: 400, height: 400, position: "entropy" }).url(),
  }));
  const centred: Array<TestCase> = entropyPhotos.map((photo) => ({
    name: `centre, coverBox 400x400 on ${photo}`,
    expected: "400x400, the centre, to compare with the entropy crop above",
    url: sdkUrl(photo).coverBox({ width: 400, height: 400, position: "center" }).url(),
  }));
  const sdkFocal: Array<TestCase> = [0, 0.5, 1].map((x) => ({
    name: `coverBox focalPoint x=${x}`,
    expected: "400x400, the point moves from the left side to the right side",
    url: sdkUrl("01.jpeg")
      .coverBox({ width: 400, height: 400, position: { x, y: 0.5 } })
      .url(),
  }));
  return [
    {
      title: "Focal point from the SDK",
      description:
        "coverBox with a focalPoint position, written as crop=focalpoint with fp-x and fp-y. The three images are the same photo with the point at the left edge, the middle and the right edge.",
      cases: sdkFocal,
    },
    {
      title: "Focal point as written query URLs",
      description:
        "fp-x and fp-y (0 to 1) need fit=crop and crop=focalpoint. fp-z zooms: 3 shows a third of the width. Entropy picks the point from the image itself.",
      cases: focalQueryCases.map(queryCaseToTestCase),
    },
    {
      title: "crop=entropy against the centre",
      description:
        "The same 400x400 cover box on every sample photo, first with position entropy, then centred. The entropy crop follows contrast and texture, it is not subject detection.",
      cases: [...generated, ...centred],
    },
  ];
}

export function originalSections(): Array<Section> {
  const targets = [
    { path: "photos/01.jpeg", label: "photo 01 (JPEG, 3.4 MB)" },
    { path: "photos/04.jpeg", label: "photo 04 (JPEG with EXIF orientation 6)" },
    { path: "fixtures/alpha.png", label: "alpha.png (PNG with transparency)" },
    { path: "fixtures/animated-large.gif", label: "animated-large.gif" },
  ];
  const cases = targets.flatMap((target): Array<TestCase> => {
    const builder = imageUrl({ baseUrl: "", assetsPathPrefix: "assets", path: target.path });
    return [
      {
        name: `original=1: ${target.label}`,
        expected: "the stored bytes, the size line shows 0%",
        url: builder.original().url(),
      },
      {
        name: `no mutation: ${target.label}`,
        expected: "WebP when it is smaller, so the size line shows a change",
        url: builder.url(),
      },
    ];
  });
  return [
    {
      title: "Serve the original",
      description:
        "original=1 streams the stored bytes with the stored content type and X-Image-Optimizer: original. The meta line must say so. An empty mutation list re-encodes instead.",
      checkerboard: true,
      cases,
    },
  ];
}

export function queryUrl(props: { photo: string; query: string }): string {
  return `/assets/photos/${props.photo}?${props.query}`;
}

export function chainUrl(chainCase: ChainCase): string {
  return chainCase.chain(sdkUrl(chainCase.photo)).url();
}

function sdkUrl(photo: string): ImageUrlBuilder {
  const source = photoSizes[photo];
  if (source == null) throw new Error(`Unknown sample photo ${photo}`);
  return imageUrl({ baseUrl: "", assetsPathPrefix: "assets", path: `photos/${photo}`, source });
}

function queryCaseToTestCase(queryCase: QueryCase): TestCase {
  return {
    name: queryCase.name,
    expected: queryCase.expected,
    url: queryUrl(queryCase),
  };
}
