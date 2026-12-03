import { imageLimits } from "./limits";
import {
  canonicalizeQuery,
  formatFraction,
  queryDefaults,
  rectXKeywords,
  rectYKeywords,
} from "./query";
import type { RectXKeyword, RectYKeyword } from "./query";
import { isRectMutation, maxRectValue, resolveChain } from "./urlChain";
import { integerInRange, positionToken, sizeFractionToken } from "./urlNumbers";
import type { NamedValue } from "./urlNumbers";

export interface GenerateUrlProps {
  /** Origin of the CloudFront distribution, for example `https://xyz.cloudfront.net`. An empty string produces a root-relative URL. */
  baseUrl: string;
  /** Path of the original below the assets prefix, for example `photos/cat.jpg`. The S3 key is `{assetsPathPrefix}/{path}`. */
  path: string;
  /** Path prefix the distribution routes to the image optimizer. Pass `assets` unless the construct was configured differently. */
  assetsPathPrefix: string;
  /**
   * Mutations to apply. Without a `rect` the array has at most one mutation per group and the
   * order does not matter (processing order is fixed: rotate, flip, size, background, output).
   * With a `rect` the array is a chain that is applied in array order, see {@link Rect}. Pass an
   * empty array for the unmodified original.
   */
  mutations: ReadonlyArray<Mutation>;
  /**
   * Size of the original after EXIF orientation. Only needed when a chain resizes before a
   * `rect`, because the `rect` is then mapped back to the pixels of the original.
   */
  source?: SourceSize;
}

/** Size of the original image in pixels. */
export interface SourceSize {
  width: number;
  height: number;
}

/**
 * Groups, each used at most once (a chain with `rect` may repeat the size group, see {@link Rect}):
 * - rect: `rect`, `rectFraction`
 * - size: `fitBox`, `fitWidth`, `fitHeight`, `stretch`, `coverBox`, `padBox`
 * - pixelRatio: `pixelRatio`, needs a size mutation
 * - rotation: `rotate`
 * - flip: `flip`
 * - background: `background`
 * - output: `toWebp`, `toJpeg`, `toPng`, `auto`, `placeholder`, `original`
 *
 * Optional values fall back to the defaults of the optimizer (`quality` 75). Default values
 * (`quality` 75, `pixelRatio` 1, `enlarge: true`) are never written into the URL, the
 * Lambda applies them, so equivalent mutations always share one cache entry.
 */
export type Mutation =
  | FitBox
  | FitWidth
  | FitHeight
  | Stretch
  | CoverBox
  | PadBox
  | Rect
  | RectFraction
  | PixelRatio
  | Rotate
  | Flip
  | Background
  | ToWebp
  | ToJpeg
  | ToPng
  | Auto
  | Placeholder
  | Original;

/** Fits inside `width` x `height` and keeps the aspect ratio. */
export interface FitBox {
  type: "fitBox";
  width: number;
  height: number;
  /** `false` never makes the image larger than the original, `true` may upscale. */
  enlarge: boolean;
}

/** Resizes to `width` and derives the height from the aspect ratio. */
export interface FitWidth {
  type: "fitWidth";
  width: number;
  enlarge: boolean;
}

/** Resizes to `height` and derives the width from the aspect ratio. */
export interface FitHeight {
  type: "fitHeight";
  height: number;
  enlarge: boolean;
}

/** Stretches to exactly `width` x `height`, the aspect ratio is not kept. */
export interface Stretch {
  type: "stretch";
  width: number;
  height: number;
}

export const positions = [
  "center",
  "top",
  "bottom",
  "left",
  "right",
  "topLeft",
  "topRight",
  "bottomLeft",
  "bottomRight",
] as const;
export type Position = (typeof positions)[number];

/**
 * `coverBox` position that picks the part with the most detail (edge density) of the resized
 * image and keeps the box centred on it, as `crop=entropy`. Needs the native module. Not
 * available for animated images or `padBox`.
 */
export type EntropyPosition = "entropy";

/**
 * Keeps the box centred on a point of the image. The box is moved as far as needed to stay inside
 * the image. Only `coverBox` accepts it. The URL carries `crop=focalpoint&fp-x=..&fp-y=..` and
 * `fp-z` when `zoom` is above 1, with at most 4 decimals.
 */
export interface FocalPoint {
  /** Fraction of the width, 0 is the left edge and 1 the right edge. */
  x: number;
  /** Fraction of the height, 0 is the top edge and 1 the bottom edge. */
  y: number;
  /** 1 to 100, default 1. Every full step is 100 percent zoom, so 2 is 200 percent (imgix `fp-z`). */
  zoom?: number;
}

/**
 * Scales to cover `width` x `height` and cuts off what overflows. `position` is the part of the
 * image that is kept: an edge position, `"entropy"` or a {@link FocalPoint}. The result is always
 * exactly `width` x `height`, a smaller original is enlarged.
 */
export interface CoverBox {
  type: "coverBox";
  width: number;
  height: number;
  position: Position | EntropyPosition | FocalPoint;
}

/**
 * Fits inside `width` x `height`, keeps the aspect ratio and fills the rest of the box with the
 * `background` colour (transparent for WebP and PNG, white for JPEG when none is set). The result
 * is always exactly `width` x `height`. `position` places the image in the box.
 */
export interface PadBox {
  type: "padBox";
  width: number;
  height: number;
  /** `false` never makes the image larger than the original, the box is still filled. */
  enlarge: boolean;
  position: Position;
}

/**
 * Cuts a region out of the image as it is at this point of the array: `x` and `y` are the top
 * left corner, `width` and `height` the size, all in whole pixels of the current image.
 *
 * Without a `rect` the array is order-insensitive. With a `rect` the array is a chain applied in
 * array order. The chain is computed into one URL, so the optimizer touches the pixels once: the
 * `rect` is mapped back to pixels of the original (pass `source` when a size mutation comes
 * before a `rect`) and the last size mutation becomes the final `w` and `h`.
 *
 * Rules of a chain:
 * - Size mutations must be separated by a `rect`. `coverBox` and `padBox` may only come after
 *   the last `rect`.
 * - `rotate` and `flip` must come after every `rect` and before the size mutation, because the
 *   optimizer cuts, rotates, flips and then resizes. Other positions throw.
 * - `pixelRatio` must come after the last size mutation and multiplies the final size. It can
 *   not be combined with `enlarge: false` after a resize and a `rect`.
 * - Mapped coordinates are rounded to whole pixels, so the result can differ by one pixel from
 *   editing the image step by step.
 * - Values are clamped like the `rect` parameter: `x` and `y` must lie inside the image, `width`
 *   and `height` are cut to what remains.
 */
export interface Rect {
  type: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Like {@link Rect}, but `x`, `y`, `width` and `height` are fractions of the image width or height
 * at this point of the chain (`0.5` is the middle, `1` is the whole size), and `width` and
 * `height` may be `"full"`. The URL carries the fractions (`rect=0.25,0.25,0.5,0.5`), which stay
 * valid whatever size the image is resized to before.
 *
 * - A single `rectFraction` needs no `source`, even after a size mutation (`fitBox`, `fitWidth`,
 *   `fitHeight`, `stretch`), because a resize scales each axis and keeps fractions. Without
 *   `source` a size mutation must follow it that does not depend on the canvas (not `enlarge:
 *   false`), because the size of the result is otherwise unknown.
 * - With a second `rect` or `rectFraction` in the chain `source` is needed, because pixels and
 *   fractions of different canvases can not be mixed without sizes. Every `rectFraction` is then
 *   converted to pixels of the original.
 * - `coverBox` and `padBox` before it throw, they crop or pad the canvas.
 * - `x` and `y` must be at least 0 and less than 1, `width` and `height` greater than 0 (4
 *   decimals are kept). `x` also accepts `left`, `center` and `right`, `y` `top`, `middle` and
 *   `bottom` (imgix semantics: `center` and `middle` leave half of the free space on each side,
 *   `right` and `bottom` put the region at the far edge). The keyword stays in the URL. Values outside the image are clamped like {@link Rect}.
 */
export interface RectFraction {
  type: "rectFraction";
  x: number | RectXKeyword;
  y: number | RectYKeyword;
  width: number | "full";
  height: number | "full";
}

/**
 * Colour that fills padding and transparent areas, as hex with 3, 4, 6 or 8 digits and without
 * `#`. With 4 and 8 digits the alpha comes first, like in imgix (`80ff0000` is half transparent red).
 */
export interface Background {
  type: "background";
  color: string;
}

/** Device pixel ratio between 1 and 3, multiplies the size of the size mutation. */
export interface PixelRatio {
  type: "pixelRatio";
  ratio: number;
}

/** Clockwise rotation. */
export interface Rotate {
  type: "rotate";
  degrees: 90 | 180 | 270;
}

export interface Flip {
  type: "flip";
  direction: "horizontal" | "vertical" | "both";
}

/** Always WebP. */
export interface ToWebp {
  type: "toWebp";
  /** 1 to 100. @default 75 */
  quality?: number;
}

/** Always JPEG. */
export interface ToJpeg {
  type: "toJpeg";
  /** 1 to 100. @default 75 */
  quality?: number;
}

/** Always PNG (lossless, no quality). */
export interface ToPng {
  type: "toPng";
}

/** WebP when the browser accepts it, the original format otherwise. */
export interface Auto {
  type: "auto";
  /** 1 to 100. @default 75 */
  quality?: number;
}

/** Replaces the image with a tiny placeholder data URL (`text/plain`). */
export interface Placeholder {
  type: "placeholder";
}

/**
 * Serves the stored bytes unchanged, with the stored content type and without decoding. Unlike
 * an empty array it never re-encodes. It can not be combined with any other mutation. Large
 * files stream through the Lambda, so the function timeout must cover the transfer.
 */
export interface Original {
  type: "original";
}

type Group = "rect" | "size" | "pixelRatio" | "rotation" | "flip" | "background" | "output";

/**
 * Builds the URL of an optimized image. The query string is already in the canonical cache key
 * form, so identical mutations always produce an identical URL.
 */
export function generateUrl(props: GenerateUrlProps): string {
  const base = props.baseUrl.replace(/\/+$/, "");
  const prefixSegments = splitPath({ name: "assetsPathPrefix", value: props.assetsPathPrefix });
  const pathSegments = splitPath({ name: "path", value: props.path });
  if (pathSegments.length === 0) throw new Error('"path" must not be empty');
  const encodedPath = [...prefixSegments, ...pathSegments].map(encodeURIComponent).join("/");

  const query = buildQuery({ mutations: props.mutations, source: props.source });
  return `${base}/${encodedPath}${query === "" ? "" : `?${query}`}`;
}

interface BuildQueryProps {
  mutations: ReadonlyArray<Mutation>;
  source: SourceSize | undefined;
}

function buildQuery(props: BuildQueryProps): string {
  const hasRect = props.mutations.some(isRectMutation);
  assertOriginalAlone(props.mutations);
  const mutations = hasRect
    ? resolveChain({ mutations: props.mutations, source: props.source })
    : props.mutations;
  assertCompatible(mutations);
  const pairs = mutations.flatMap(toPairs);
  const canonical = canonicalizeQuery(pairs.join("&"));
  if ("error" in canonical) throw new Error(canonical.error);
  return canonical.query;
}

function toPairs(mutation: Mutation): Array<string> {
  if (mutation.type === "fitBox") {
    return [
      `w=${dimension({ name: "fitBox.width", value: mutation.width })}`,
      `h=${dimension({ name: "fitBox.height", value: mutation.height })}`,
      ...fitPairs(mutation.enlarge),
    ];
  }
  if (mutation.type === "fitWidth") {
    return [
      `w=${dimension({ name: "fitWidth.width", value: mutation.width })}`,
      ...fitPairs(mutation.enlarge),
    ];
  }
  if (mutation.type === "fitHeight") {
    return [
      `h=${dimension({ name: "fitHeight.height", value: mutation.height })}`,
      ...fitPairs(mutation.enlarge),
    ];
  }
  if (mutation.type === "stretch") {
    return [
      `w=${dimension({ name: "stretch.width", value: mutation.width })}`,
      `h=${dimension({ name: "stretch.height", value: mutation.height })}`,
      "fit=scale",
    ];
  }
  if (mutation.type === "coverBox") {
    return [
      `w=${dimension({ name: "coverBox.width", value: mutation.width })}`,
      `h=${dimension({ name: "coverBox.height", value: mutation.height })}`,
      "fit=crop",
      ...coverPositionPairs(mutation.position),
    ];
  }
  if (mutation.type === "padBox") {
    return [
      `w=${dimension({ name: "padBox.width", value: mutation.width })}`,
      `h=${dimension({ name: "padBox.height", value: mutation.height })}`,
      `fit=${mutation.enlarge ? "fill" : "fillmax"}`,
      `crop=${positionValue(mutation.position)}`,
    ];
  }
  if (mutation.type === "rect") return [rectPair(mutation)];
  if (mutation.type === "rectFraction") return [rectFractionPair(mutation)];
  if (mutation.type === "background") return [`bg=${colorValue(mutation.color)}`];
  if (mutation.type === "pixelRatio") return pixelRatioPairs(mutation.ratio);
  if (mutation.type === "rotate") return [`rot=${mutation.degrees}`];
  if (mutation.type === "flip") return [`flip=${flipValue(mutation.direction)}`];
  if (mutation.type === "toWebp") {
    return ["fm=webp", ...qualityPairs({ name: "toWebp.quality", value: mutation.quality })];
  }
  if (mutation.type === "toJpeg") {
    return ["fm=jpg", ...qualityPairs({ name: "toJpeg.quality", value: mutation.quality })];
  }
  if (mutation.type === "toPng") return ["fm=png"];
  if (mutation.type === "auto") {
    return qualityPairs({ name: "auto.quality", value: mutation.quality });
  }
  if (mutation.type === "placeholder") return ["placeholder=1"];
  if (mutation.type === "original") return ["original=1"];
  return assertUnreachable(mutation);
}

function groupOf(mutation: Mutation): Group {
  if (
    mutation.type === "fitBox" ||
    mutation.type === "fitWidth" ||
    mutation.type === "fitHeight" ||
    mutation.type === "stretch" ||
    mutation.type === "coverBox" ||
    mutation.type === "padBox"
  ) {
    return "size";
  }
  if (mutation.type === "rect" || mutation.type === "rectFraction") return "rect";
  if (mutation.type === "background") return "background";
  if (mutation.type === "pixelRatio") return "pixelRatio";
  if (mutation.type === "rotate") return "rotation";
  if (mutation.type === "flip") return "flip";
  if (
    mutation.type === "toWebp" ||
    mutation.type === "toJpeg" ||
    mutation.type === "toPng" ||
    mutation.type === "auto" ||
    mutation.type === "placeholder" ||
    mutation.type === "original"
  ) {
    return "output";
  }
  return assertUnreachable(mutation);
}

function assertOriginalAlone(mutations: ReadonlyArray<Mutation>): void {
  if (mutations.length < 2) return;
  if (!mutations.some((mutation) => mutation.type === "original")) return;
  const other = mutations.find((mutation) => mutation.type !== "original");
  if (other == null) return;
  throw new Error(`"original" can not be combined with other mutations, remove "${other.type}"`);
}

function assertCompatible(mutations: ReadonlyArray<Mutation>): void {
  const seen: Partial<Record<Group, Mutation["type"]>> = {};
  for (const mutation of mutations) {
    const group = groupOf(mutation);
    const existing = seen[group];
    if (existing != null) {
      throw new Error(
        `"${existing}" and "${mutation.type}" both set the ${group}, use only one of them`,
      );
    }
    seen[group] = mutation.type;
  }
  if (seen.pixelRatio != null && seen.size == null) {
    throw new Error(
      '"pixelRatio" needs a size mutation (fitBox, fitWidth, fitHeight, stretch, coverBox or padBox)',
    );
  }
}

function rectPair(rect: Rect): string {
  const x = integerInRange({ name: "rect.x", value: rect.x, min: 0, max: maxRectValue });
  const y = integerInRange({ name: "rect.y", value: rect.y, min: 0, max: maxRectValue });
  const width = integerInRange({
    name: "rect.width",
    value: rect.width,
    min: 1,
    max: maxRectValue,
  });
  const height = integerInRange({
    name: "rect.height",
    value: rect.height,
    min: 1,
    max: maxRectValue,
  });
  return `rect=${x},${y},${width},${height}`;
}

function rectFractionPair(rect: RectFraction): string {
  const x = positionToken({ name: "rectFraction.x", value: rect.x, keywords: rectXKeywords });
  const y = positionToken({ name: "rectFraction.y", value: rect.y, keywords: rectYKeywords });
  const width = sizeFractionToken({ name: "rectFraction.width", value: rect.width });
  const height = sizeFractionToken({ name: "rectFraction.height", value: rect.height });
  return `rect=${x},${y},${width},${height}`;
}

function fitPairs(enlarge: boolean): Array<string> {
  const fit = enlarge ? "clip" : "max";
  return fit === queryDefaults.fit ? [] : [`fit=${fit}`];
}

function coverPositionPairs(position: Position | EntropyPosition | FocalPoint): Array<string> {
  if (position === "entropy") return ["crop=entropy"];
  if (typeof position === "string") return [`crop=${positionValue(position)}`];
  const zoom = position.zoom ?? 1;
  const pairs = [
    "crop=focalpoint",
    `fp-x=${fraction({ name: "coverBox.position.x", value: position.x, min: 0, max: 1 })}`,
    `fp-y=${fraction({ name: "coverBox.position.y", value: position.y, min: 0, max: 1 })}`,
  ];
  const zoomValue = fraction({ name: "coverBox.position.zoom", value: zoom, min: 1, max: 100 });
  return zoomValue === "1" ? pairs : [...pairs, `fp-z=${zoomValue}`];
}

interface FractionProps extends NamedValue {
  min: number;
  max: number;
}

function fraction(props: FractionProps): string {
  if (!Number.isFinite(props.value) || props.value < props.min || props.value > props.max) {
    throw new Error(`"${props.name}" must be a number between ${props.min} and ${props.max}`);
  }
  return formatFraction(props.value);
}

function positionValue(position: Position): string {
  if (position === "topLeft") return "top,left";
  if (position === "topRight") return "top,right";
  if (position === "bottomLeft") return "bottom,left";
  if (position === "bottomRight") return "bottom,right";
  if (position === "center") return "center";
  if (position === "top") return "top";
  if (position === "bottom") return "bottom";
  if (position === "left") return "left";
  if (position === "right") return "right";
  return assertUnreachable(position);
}

function colorValue(color: string): string {
  if (!/^([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(color)) {
    throw new Error('"background.color" must be hex with 3, 4, 6 or 8 digits and no "#"');
  }
  return color;
}

function flipValue(direction: Flip["direction"]): string {
  if (direction === "horizontal") return "h";
  if (direction === "vertical") return "v";
  if (direction === "both") return "hv";
  return assertUnreachable(direction);
}

interface SplitPathProps {
  name: string;
  value: string;
}

function splitPath(props: SplitPathProps): Array<string> {
  const trimmed = props.value.replace(/^\/+/, "").replace(/\/+$/, "");
  if (trimmed === "") return [];
  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (segment === "") throw new Error(`"${props.name}" must not contain empty segments`);
    if (segment === "." || segment === "..") {
      throw new Error(`"${props.name}" must not contain "." or ".." segments`);
    }
  }
  return segments;
}

function dimension(props: NamedValue): number {
  return integerInRange({ ...props, min: 1, max: imageLimits.maxDimension });
}

interface QualityProps {
  name: string;
  value: number | undefined;
}

function qualityPairs(props: QualityProps): Array<string> {
  if (props.value == null) return [];
  const value = integerInRange({
    name: props.name,
    value: props.value,
    min: imageLimits.minQuality,
    max: imageLimits.maxQuality,
  });
  return value === queryDefaults.q ? [] : [`q=${value}`];
}

function pixelRatioPairs(value: number): Array<string> {
  if (!Number.isFinite(value) || value < imageLimits.minDpr || value > imageLimits.maxDpr) {
    throw new Error(
      `"pixelRatio.ratio" must be between ${imageLimits.minDpr} and ${imageLimits.maxDpr}`,
    );
  }
  return value === queryDefaults.dpr ? [] : [`dpr=${value}`];
}

function assertUnreachable(value: never): never {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
}
