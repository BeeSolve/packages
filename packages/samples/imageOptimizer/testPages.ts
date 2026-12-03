import { statSync } from "node:fs";
import { join } from "node:path";

import { generateUrl } from "@beesolve/image-optimizer";
import type { Mutation } from "@beesolve/image-optimizer";

import { focalSections, originalSections, rectSections } from "./featurePages.ts";
import { fixturesDirectory } from "./fixtures.ts";

export const testPagesPrefix = "assets/test";

export interface TestCase {
  name: string;
  expected: string;
  url: string;
  placeholder?: boolean;
}

export interface Section {
  title: string;
  description: string;
  checkerboard?: boolean;
  cases: Array<TestCase>;
}

const photos = ["01.jpeg", "02.jpeg", "03.jpeg", "04.jpeg"];
const width = { type: "fitWidth", width: 400, enlarge: false } as const;

/** HTML pages keyed by file name, deployed under `/assets/test/`. URLs are root-relative. */
export function testPages(): Record<string, string> {
  const pages: Record<string, string> = {};
  photos.forEach((photo, index) => {
    pages[`photo-0${index + 1}.html`] = render({
      title: `Photo ${photo}`,
      sections: [photoSection(photo)],
    });
  });
  pages["animated.html"] = render({ title: "Animated GIF and WebP", sections: animatedSections() });
  pages["alpha.html"] = render({ title: "Transparency", sections: alphaSections() });
  pages["rect.html"] = render({
    title: "Source rectangle (rect) and chains",
    sections: rectSections(),
  });
  pages["focal.html"] = render({
    title: "Focal point and entropy crop",
    sections: focalSections(),
  });
  pages["original.html"] = render({ title: "Serve the original", sections: originalSections() });
  pages["index.html"] = index(Object.keys(pages));
  return pages;
}

function originalBytes(url: string): number | undefined {
  const path = decodeURIComponent(url.split("?")[0] ?? "").replace(/^\/assets\//, "");
  const directory = path.startsWith("fixtures/")
    ? fixturesDirectory
    : join(import.meta.dirname, "photos");
  const file = path.startsWith("fixtures/")
    ? path.slice("fixtures/".length)
    : path.replace(/^photos\//, "");
  try {
    return statSync(join(directory, file)).size;
  } catch {
    return undefined;
  }
}

function url(props: { path: string; mutations: ReadonlyArray<Mutation> }): string {
  return generateUrl({ baseUrl: "", assetsPathPrefix: "assets", ...props });
}

function photoSection(photo: string): Section {
  const path = `photos/${photo}`;
  const cases: Array<[string, string, ReadonlyArray<Mutation>]> = [
    ["original", "full size, WebP", []],
    ["fitWidth 400, enlarge", "400 wide", [{ type: "fitWidth", width: 400, enlarge: true }]],
    ["fitWidth 400", "400 wide", [width]],
    ["fitHeight 300", "300 high", [{ type: "fitHeight", height: 300, enlarge: false }]],
    [
      "fitBox 400x400",
      "fits inside 400x400, aspect ratio kept",
      [{ type: "fitBox", width: 400, height: 400, enlarge: false }],
    ],
    [
      "fitBox 9000, no enlarge",
      "original size",
      [{ type: "fitBox", width: 8000, height: 8000, enlarge: false }],
    ],
    ["stretch 400x400", "square, visibly skewed", [{ type: "stretch", width: 400, height: 400 }]],
    [
      "stretch 800x200",
      "wide strip, visibly skewed",
      [{ type: "stretch", width: 800, height: 200 }],
    ],
    ["pixelRatio 2", "800 px image shown at 400", [width, { type: "pixelRatio", ratio: 2 }]],
    ["rotate 90", "rotated clockwise", [width, { type: "rotate", degrees: 90 }]],
    ["rotate 180", "upside down", [width, { type: "rotate", degrees: 180 }]],
    ["rotate 270", "rotated counter-clockwise", [width, { type: "rotate", degrees: 270 }]],
    ["flip horizontal", "mirrored left-right", [width, { type: "flip", direction: "horizontal" }]],
    ["flip vertical", "mirrored top-bottom", [width, { type: "flip", direction: "vertical" }]],
    ["flip both", "same as rotate 180", [width, { type: "flip", direction: "both" }]],
    ["toWebp q20", "WebP, visibly soft", [width, { type: "toWebp", quality: 20 }]],
    ["toWebp q95", "WebP, sharp", [width, { type: "toWebp", quality: 95 }]],
    ["toJpeg q10", "JPEG, blocky artefacts", [width, { type: "toJpeg", quality: 10 }]],
    ["toJpeg q90", "JPEG, sharp", [width, { type: "toJpeg", quality: 90 }]],
    ["toPng", "PNG, lossless", [width, { type: "toPng" }]],
    [
      "coverBox 300x300",
      "square, the middle of the photo",
      [{ type: "coverBox", width: 300, height: 300, position: "center" }],
    ],
    [
      "coverBox 300x300 topLeft",
      "square, the top left corner of the photo",
      [{ type: "coverBox", width: 300, height: 300, position: "topLeft" }],
    ],
    [
      "coverBox 300x300 bottomRight",
      "square, the bottom right corner of the photo",
      [{ type: "coverBox", width: 300, height: 300, position: "bottomRight" }],
    ],
    [
      "coverBox 400x150 top",
      "wide strip from the top of the photo",
      [{ type: "coverBox", width: 400, height: 150, position: "top" }],
    ],
    [
      "padBox 400x400",
      "whole photo, centred, transparent bars (white where the page shows through)",
      [{ type: "padBox", width: 400, height: 400, enlarge: true, position: "center" }],
    ],
    [
      "padBox 400x400 red",
      "whole photo, centred, red bars",
      [
        { type: "padBox", width: 400, height: 400, enlarge: true, position: "center" },
        { type: "background", color: "ff0000" },
      ],
    ],
    [
      "padBox 400x400 top, JPEG",
      "photo at the top, white bars (JPEG default)",
      [
        { type: "padBox", width: 400, height: 400, enlarge: true, position: "top" },
        { type: "toJpeg", quality: 80 },
      ],
    ],
    ["auto q40", "WebP in this page", [width, { type: "auto", quality: 40 }]],
    [
      "everything",
      "JPEG, rotated, flipped, 2x",
      [
        { type: "fitBox", width: 300, height: 300, enlarge: false },
        { type: "pixelRatio", ratio: 2 },
        { type: "rotate", degrees: 270 },
        { type: "flip", direction: "vertical" },
        { type: "toJpeg", quality: 60 },
      ],
    ],
  ];
  return {
    title: photo,
    description:
      "Every mutation of generateUrl on a real photo. Compare each image with its expected result.",
    cases: [
      ...cases.map(([name, expected, mutations]) => ({
        name,
        expected,
        url: url({ path, mutations }),
      })),
      {
        name: "placeholder",
        expected: "blurry tiny preview with the same colours",
        url: url({ path, mutations: [width, { type: "placeholder" }] }),
        placeholder: true,
      },
    ],
  };
}

function animatedSections(): Array<Section> {
  const animation =
    (path: string) =>
    (name: string, expected: string, mutations: ReadonlyArray<Mutation>): TestCase => ({
      name,
      expected,
      url: url({ path, mutations }),
    });
  const gif = animation("fixtures/animated-large.gif");
  const webp = animation("fixtures/animated-large.webp");
  const small = animation("fixtures/animated-small.gif");
  return [
    {
      title: "Animated GIF (.gif)",
      description:
        "The page asks for WebP, so every variant must come back as an animated WebP that keeps moving. The size line shows how much smaller it is than the stored GIF.",
      checkerboard: true,
      cases: [
        gif("original", "moving ball, 640x360, WebP", []),
        gif("fitWidth 200", "moving ball, 200 wide", [
          { type: "fitWidth", width: 200, enlarge: false },
        ]),
        gif("fitBox 300x300 enlarge", "moving ball, 300 wide", [
          { type: "fitBox", width: 300, height: 300, enlarge: true },
        ]),
        gif("coverBox 200x200", "moving ball, square crop of the middle", [
          { type: "coverBox", width: 200, height: 200, position: "center" },
        ]),
        gif("padBox 300x300 red", "moving ball on a red square", [
          { type: "padBox", width: 300, height: 300, enlarge: true, position: "center" },
          { type: "background", color: "ff0000" },
        ]),
        gif("rotate 90", "moving ball, rotated clockwise", [
          { type: "fitWidth", width: 200, enlarge: false },
          { type: "rotate", degrees: 90 },
        ]),
        gif("flip horizontal", "ball moves from right to left", [
          { type: "fitWidth", width: 200, enlarge: false },
          { type: "flip", direction: "horizontal" },
        ]),
        gif("toJpeg", "first frame only, white background", [
          { type: "fitWidth", width: 200, enlarge: false },
          { type: "toJpeg", quality: 80 },
        ]),
        gif("toPng", "first frame only, transparent", [
          { type: "fitWidth", width: 200, enlarge: false },
          { type: "toPng" },
        ]),
        gif("placeholder", "tiny preview of the first frame", [
          { type: "fitWidth", width: 200, enlarge: false },
          { type: "placeholder" },
        ]),
        small("small original", "moving ball, 160x120", []),
        small("small, upscaled", "moving ball, 320 wide", [
          { type: "fitWidth", width: 320, enlarge: true },
        ]),
        {
          name: "still GIF",
          expected: "one frame",
          url: url({ path: "fixtures/still.gif", mutations: [] }),
        },
      ],
    },
    {
      title: "Animated WebP (.webp)",
      description:
        "Animated WebP is decoded and resized frame by frame. Every variant must still move.",
      checkerboard: true,
      cases: [
        webp("original", "moving ball, 640x360", []),
        webp("fitWidth 200", "moving ball, 200 wide", [
          { type: "fitWidth", width: 200, enlarge: false },
        ]),
        webp("coverBox 200x200 right", "moving ball, square from the right side", [
          { type: "coverBox", width: 200, height: 200, position: "right" },
        ]),
        webp("toJpeg", "first frame only", [
          { type: "fitWidth", width: 200, enlarge: false },
          { type: "toJpeg", quality: 80 },
        ]),
        webp("toPng", "first frame only", [
          { type: "fitWidth", width: 200, enlarge: false },
          { type: "toPng" },
        ]),
      ],
    },
  ];
}

function alphaSections(): Array<Section> {
  const sources = [
    { path: "fixtures/alpha.png", title: "PNG with transparency" },
    { path: "fixtures/alpha.webp", title: "WebP with transparency" },
  ];
  return sources.map((source) => ({
    title: source.title,
    description:
      "The checkerboard must show through the background and through the half-transparent stripe. JPEG has no alpha: the transparent area turns white, or the colour of the background parameter.",
    checkerboard: true,
    cases: [
      {
        name: "original",
        expected: "checkerboard visible",
        url: url({ path: source.path, mutations: [] }),
      },
      {
        name: "fitWidth 300",
        expected: "checkerboard visible",
        url: url({
          path: source.path,
          mutations: [{ type: "fitWidth", width: 300, enlarge: false }],
        }),
      },
      {
        name: "toWebp",
        expected: "checkerboard visible",
        url: url({
          path: source.path,
          mutations: [{ type: "fitWidth", width: 300, enlarge: false }, { type: "toWebp" }],
        }),
      },
      {
        name: "toPng",
        expected: "checkerboard visible",
        url: url({
          path: source.path,
          mutations: [{ type: "fitWidth", width: 300, enlarge: false }, { type: "toPng" }],
        }),
      },
      {
        name: "background red",
        expected: "red where the image was transparent",
        url: url({
          path: source.path,
          mutations: [
            { type: "fitWidth", width: 300, enlarge: false },
            { type: "background", color: "ff0000" },
          ],
        }),
      },
      {
        name: "background half transparent red",
        expected: "checkerboard shines through the red",
        url: url({
          path: source.path,
          mutations: [
            { type: "fitWidth", width: 300, enlarge: false },
            { type: "background", color: "80ff0000" },
          ],
        }),
      },
      {
        name: "padBox 300x300",
        expected: "transparent bars above and below",
        url: url({
          path: source.path,
          mutations: [
            { type: "padBox", width: 300, height: 300, enlarge: true, position: "center" },
          ],
        }),
      },
      {
        name: "padBox 800x800 no enlarge",
        expected: "image at its original 640x360 size, centred on a blue canvas",
        url: url({
          path: source.path,
          mutations: [
            { type: "padBox", width: 800, height: 800, enlarge: false, position: "center" },
            { type: "background", color: "0000ff" },
          ],
        }),
      },
      {
        name: "coverBox 200x200",
        expected: "square crop, checkerboard visible",
        url: url({
          path: source.path,
          mutations: [{ type: "coverBox", width: 200, height: 200, position: "center" }],
        }),
      },
      {
        name: "toJpeg",
        expected: "white where the image was transparent",
        url: url({
          path: source.path,
          mutations: [
            { type: "fitWidth", width: 300, enlarge: false },
            { type: "toJpeg", quality: 85 },
          ],
        }),
      },
      {
        name: "rotate 90",
        expected: "checkerboard visible, rotated",
        url: url({
          path: source.path,
          mutations: [
            { type: "fitWidth", width: 300, enlarge: false },
            { type: "rotate", degrees: 90 },
          ],
        }),
      },
    ],
  }));
}

interface RenderProps {
  title: string;
  sections: Array<Section>;
}

function render(props: RenderProps): string {
  const sections = props.sections.map((section) => {
    const cards = section.cases.map((testCase) => {
      const image = testCase.placeholder
        ? `<img data-placeholder="${escape(testCase.url)}" alt="">`
        : `<img src="${escape(testCase.url)}" loading="lazy" alt="">`;
      const original = testCase.placeholder ? undefined : originalBytes(testCase.url);
      const originalAttribute = original == null ? "" : ` data-original="${original}"`;
      return `<figure>${image}<figcaption><b>${escape(testCase.name)}</b><br>Expected: ${escape(testCase.expected)}<br><a href="${escape(testCase.url)}">${escape(testCase.url)}</a><br><span class="meta" data-for="${escape(testCase.url)}"${originalAttribute}></span><br><span class="sizes"></span></figcaption></figure>`;
    });
    return `<section${section.checkerboard ? ' class="checkerboard"' : ""}><h2>${escape(section.title)}</h2><p>${escape(section.description)}</p><div class="grid">${cards.join("")}</div></section>`;
  });
  return `<!doctype html><meta charset="utf-8"><title>${escape(props.title)} - image optimizer</title>
<style>
body{font:14px system-ui;margin:16px;max-width:1400px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}
img{max-width:100%;display:block}
.checkerboard img{background:repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 0/16px 16px}
figure{margin:0}
figcaption{margin-top:4px;word-break:break-all}
.meta{color:#555}
.sizes{font-weight:600}
.sizes.smaller{color:#0a7d32}
.sizes.larger{color:#b3261e}
</style>
<p><a href="index.html">All test pages</a></p>
<h1>${escape(props.title)}</h1>
<p>Images load through &lt;img&gt;, so the browser asks for WebP. The line under each link shows the Content-Type, size and X-Image-Optimizer header of the response. The bold line compares the stored original with the served image (green: smaller, red: larger).</p>
${sections.join("\n")}
<script>
document.querySelectorAll("img[data-placeholder]").forEach(async (img) => {
  img.src = await (await fetch(img.dataset.placeholder)).text();
  img.style.width = "320px";
});
const kb = (bytes) => (bytes / 1024).toFixed(1) + " KB";
document.querySelectorAll(".meta").forEach(async (meta) => {
  const response = await fetch(meta.dataset.for, { headers: { accept: "image/webp,image/*,*/*" } });
  const size = (await response.arrayBuffer()).byteLength;
  const sizes = meta.parentElement.querySelector(".sizes");
  const original = Number(meta.dataset.original);
  if (original > 0 && response.ok) {
    const change = Math.round(((size - original) / original) * 100);
    sizes.textContent = "original " + kb(original) + " -> current " + kb(size) + " (" + (change > 0 ? "+" : "") + change + "%)";
    sizes.classList.add(size <= original ? "smaller" : "larger");
  }
  meta.textContent = response.status + " " + response.headers.get("content-type") + ", " + kb(size) + ", " + (response.headers.get("x-image-optimizer") ?? "served from the bucket");
});
</script>`;
}

function index(pages: Array<string>): string {
  const links = pages
    .map((page) => `<li><a href="${page}">${page.replace(".html", "")}</a></li>`)
    .join("");
  return `<!doctype html><meta charset="utf-8"><title>Image optimizer test pages</title><body style="font:16px system-ui;margin:24px"><h1>Image optimizer test pages</h1><p>Review every page and compare each image with its expected result, then approve the workflow run.</p><ul>${links}</ul></body>`;
}

function escape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
