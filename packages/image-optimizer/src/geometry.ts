import type { ImageParams } from "./params";
import { focalPointRanges } from "./query";
import type { FlipMode, RectXKeyword, RectYKeyword, Rotation } from "./query";

export interface Dimensions {
  width: number;
  height: number;
}

export interface CropRect extends Dimensions {
  x: number;
  y: number;
}

export interface PadCanvas extends Dimensions {
  anchorX: number;
  anchorY: number;
}

export interface Geometry {
  /** Box to pass to `Bun.Image#resize` together with `fit` and `withoutEnlargement`. */
  requested: Dimensions;
  /** Dimensions of the image after the resize, before `crop` and `pad`. */
  resize: Dimensions;
  /** Dimensions of the final image after `crop` and `pad`. */
  output: Dimensions;
  /** Region of the oriented original that every other step works on (`rect`), already clamped. */
  sourceRect?: CropRect;
  /** Rectangle cut from the resized image (`fit=crop`). */
  crop?: CropRect;
  /** Canvas the resized image is placed on (`fit=fill` and `fit=fillmax`). */
  pad?: PadCanvas;
  fit: "fill" | "inside";
  withoutEnlargement: boolean;
  rotate: Rotation;
  flip?: FlipMode;
  /** Smallest uniform scale of the oriented source that still covers the final size on both axes. */
  requiredScale: number;
}

export interface ComputeGeometryProps {
  /** Dimensions after EXIF orientation, before the `rot` parameter. */
  source: Dimensions;
  params: ImageParams;
}

/**
 * Computes every size before any pixel work. The result matches the dimensions `Bun.Image`
 * produces for the same `resize` call, which the tests verify against the real library.
 */
export function computeGeometry(props: ComputeGeometryProps): Geometry {
  const { params } = props;
  const sourceRect =
    params.rect == null ? undefined : clampRect({ rect: params.rect, source: props.source });
  if (params.rect != null && sourceRect == null) {
    throw new Error('Parameter "rect" has no pixels inside the image');
  }
  const geometry = shapeGeometry({ source: sourceRect ?? props.source, params });
  return sourceRect == null ? geometry : { ...geometry, sourceRect };
}

/**
 * One coordinate of a `rect`: whole pixels, a fraction of the image width or height, `full`
 * (the whole width or height, only for `width` and `height`), or a position keyword (`left`,
 * `center`, `right` for `x`, `top`, `middle`, `bottom` for `y`).
 */
export type RectValue = number | { fraction: number } | "full" | RectXKeyword | RectYKeyword;

export interface SourceRect {
  x: RectValue;
  y: RectValue;
  width: RectValue;
  height: RectValue;
}

export interface ClampRectProps {
  rect: SourceRect;
  /** Dimensions after EXIF orientation, before `rot`. */
  source: Dimensions;
}

/**
 * Resolves fractions against the source (`Math.round(fraction * size)`) and clamps `rect` to the
 * image: `x` and `y` must lie inside it, `w` and `h` are cut to what remains. The keywords follow
 * imgix: `left` and `top` are 0, `center` and `middle` half of the free space (`size - rect size`,
 * rounded), `right` and `bottom` all of it. Returns `undefined` when no pixel is left.
 */
export function clampRect(props: ClampRectProps): CropRect | undefined {
  const { rect, source } = props;
  const fullWidth = Math.min(
    resolveRectValue({ value: rect.width, size: source.width, free: 0 }),
    source.width,
  );
  const fullHeight = Math.min(
    resolveRectValue({ value: rect.height, size: source.height, free: 0 }),
    source.height,
  );
  const x = resolveRectValue({
    value: rect.x,
    size: source.width,
    free: source.width - fullWidth,
  });
  const y = resolveRectValue({
    value: rect.y,
    size: source.height,
    free: source.height - fullHeight,
  });
  if (x >= source.width || y >= source.height) return undefined;
  const width = Math.min(fullWidth, source.width - x);
  const height = Math.min(fullHeight, source.height - y);
  if (width < 1 || height < 1) return undefined;
  return { x, y, width, height };
}

export interface ScaleRectProps {
  /** Region resolved by `clampRect` against `source`. */
  rect: CropRect;
  /** Dimensions the region was resolved against (the oriented original). */
  source: Dimensions;
  /** Dimensions of the scaled copy of `source` the region is cut from (a size bucket). */
  target: Dimensions;
}

/**
 * Maps a region of the oriented original onto a scaled copy of it. Each edge is rounded to the
 * nearest pixel of the copy, the result stays inside the copy and keeps at least one pixel on
 * each axis. The final resize targets the exact output size, so the rounding only moves an edge
 * by less than one pixel of the copy.
 */
export function scaleRect(props: ScaleRectProps): CropRect {
  const { rect, source, target } = props;
  const horizontal = scaleAxis({
    start: rect.x,
    size: rect.width,
    scale: target.width / source.width,
    limit: target.width,
  });
  const vertical = scaleAxis({
    start: rect.y,
    size: rect.height,
    scale: target.height / source.height,
    limit: target.height,
  });
  return {
    x: horizontal.start,
    y: vertical.start,
    width: horizontal.size,
    height: vertical.size,
  };
}

interface ScaleAxisProps {
  start: number;
  size: number;
  scale: number;
  limit: number;
}

function scaleAxis(props: ScaleAxisProps): { start: number; size: number } {
  const start = Math.min(Math.round(props.start * props.scale), props.limit - 1);
  const end = Math.min(Math.round((props.start + props.size) * props.scale), props.limit);
  return { start, size: Math.max(1, end - start) };
}

interface ResolveRectValueProps {
  value: RectValue;
  size: number;
  /** Space left next to the rect on this axis, for the position keywords. */
  free: number;
}

function resolveRectValue(props: ResolveRectValueProps): number {
  const { value, size, free } = props;
  if (typeof value === "number") return value;
  if (value === "full") return size;
  if (value === "left" || value === "top") return 0;
  if (value === "center" || value === "middle") return Math.round(free / 2);
  if (value === "right" || value === "bottom") return free;
  return Math.round(value.fraction * size);
}

interface ShapeGeometryProps {
  source: Dimensions;
  params: ImageParams;
}

function shapeGeometry(props: ShapeGeometryProps): Geometry {
  const { params } = props;
  const oriented = rotateDimensions({ source: props.source, rotation: params.rot });
  const requested = requestedBox({ oriented, params });
  if (params.fit === "crop") return coverGeometry({ oriented, requested, params });
  if (params.fit === "fill" || params.fit === "fillmax") {
    return padGeometry({ oriented, requested, params });
  }
  const fit = params.fit === "scale" ? "fill" : "inside";
  const withoutEnlargement = params.fit === "max";
  const resize = finalDimensions({ oriented, requested, fit, withoutEnlargement });

  return {
    requested,
    resize,
    output: resize,
    fit,
    withoutEnlargement,
    rotate: params.rot,
    ...(params.flip == null ? {} : { flip: params.flip }),
    requiredScale: Math.max(resize.width / oriented.width, resize.height / oriented.height),
  };
}

interface ShapedGeometryProps {
  oriented: Dimensions;
  requested: Dimensions;
  params: ImageParams;
}

/**
 * `fit=crop`: scale to cover the box, then cut the box out at the anchor given by `crop`. With
 * `crop=focalpoint` the cover scale is multiplied by `fp-z` and the box is centred on the focal
 * point, moved as far as needed to stay inside the image.
 */
function coverGeometry(props: ShapedGeometryProps): Geometry {
  const { oriented, requested, params } = props;
  const zoom =
    params.crop === "focalpoint" ? (params["fp-z"] ?? focalPointRanges["fp-z"].defaultValue) : 1;
  const scale =
    Math.max(requested.width / oriented.width, requested.height / oriented.height) * zoom;
  const resize = {
    width: Math.max(requested.width, Math.round(oriented.width * scale)),
    height: Math.max(requested.height, Math.round(oriented.height * scale)),
  };
  const anchor = cropAnchor({ params, resize, window: requested });
  return {
    requested: resize,
    resize,
    output: requested,
    crop: {
      x: Math.round((resize.width - requested.width) * anchor.x),
      y: Math.round((resize.height - requested.height) * anchor.y),
      width: requested.width,
      height: requested.height,
    },
    fit: "fill",
    withoutEnlargement: false,
    rotate: params.rot,
    ...(params.flip == null ? {} : { flip: params.flip }),
    requiredScale: Math.max(resize.width / oriented.width, resize.height / oriented.height),
  };
}

/**
 * `fit=fill` and `fit=fillmax`: fit inside the box (`fillmax` never enlarges), then place the
 * result on a canvas of the box size at the anchor given by `crop`.
 */
function padGeometry(props: ShapedGeometryProps): Geometry {
  const { oriented, requested, params } = props;
  const fitScale = Math.min(requested.width / oriented.width, requested.height / oriented.height);
  const scale = params.fit === "fillmax" ? Math.min(fitScale, 1) : fitScale;
  const resize = {
    width: Math.min(requested.width, atLeastOne(oriented.width * scale)),
    height: Math.min(requested.height, atLeastOne(oriented.height * scale)),
  };
  const anchor = cropAnchor({ params, resize, window: requested });
  const needsPad = resize.width !== requested.width || resize.height !== requested.height;
  return {
    requested: resize,
    resize,
    output: requested,
    ...(needsPad
      ? {
          pad: {
            width: requested.width,
            height: requested.height,
            anchorX: anchor.x,
            anchorY: anchor.y,
          },
        }
      : {}),
    fit: "fill",
    withoutEnlargement: false,
    rotate: params.rot,
    ...(params.flip == null ? {} : { flip: params.flip }),
    requiredScale: Math.max(resize.width / oriented.width, resize.height / oriented.height),
  };
}

interface CropAnchorProps {
  params: ImageParams;
  /** Size of the image the window is cut from. */
  resize: Dimensions;
  window: Dimensions;
}

/**
 * Position of the window as a fraction of the free space on each axis: 0 is the start edge, 1 the
 * end edge. Edge positions give 0, 0.5 or 1. `crop=focalpoint` centres the window on the point
 * and clamps it, so it never leaves the image.
 */
function cropAnchor(props: CropAnchorProps): { x: number; y: number } {
  const { params } = props;
  if (params.crop === "focalpoint") {
    return {
      x: focalAnchor({
        point: params["fp-x"] ?? focalPointRanges["fp-x"].defaultValue,
        size: props.resize.width,
        window: props.window.width,
      }),
      y: focalAnchor({
        point: params["fp-y"] ?? focalPointRanges["fp-y"].defaultValue,
        size: props.resize.height,
        window: props.window.height,
      }),
    };
  }
  const edges = params.crop == null ? [] : params.crop.split(",");
  return {
    x: edges.includes("left") ? 0 : edges.includes("right") ? 1 : 0.5,
    y: edges.includes("top") ? 0 : edges.includes("bottom") ? 1 : 0.5,
  };
}

interface FocalAnchorProps {
  point: number;
  size: number;
  window: number;
}

function focalAnchor(props: FocalAnchorProps): number {
  const free = props.size - props.window;
  if (free <= 0) return 0.5;
  const offset = props.point * props.size - props.window / 2;
  return Math.min(1, Math.max(0, offset / free));
}

export interface RotateDimensionsProps {
  source: Dimensions;
  rotation: Rotation;
}

/** Dimensions of an image after it was rotated by `rotation`. */
export function rotateDimensions(props: RotateDimensionsProps): Dimensions {
  const swap = props.rotation === 90 || props.rotation === 270;
  return swap
    ? { width: props.source.height, height: props.source.width }
    : { width: props.source.width, height: props.source.height };
}

interface RequestedBoxProps {
  oriented: Dimensions;
  params: ImageParams;
}

function requestedBox(props: RequestedBoxProps): Dimensions {
  const { oriented, params } = props;
  const width = params.w == null ? undefined : Math.round(params.w * params.dpr);
  const height = params.h == null ? undefined : Math.round(params.h * params.dpr);

  if (width != null && height != null) return { width, height };
  if (width != null) {
    return { width, height: atLeastOne((oriented.height * width) / oriented.width) };
  }
  if (height != null) {
    return { width: atLeastOne((oriented.width * height) / oriented.height), height };
  }
  return oriented;
}

interface FinalDimensionsProps {
  oriented: Dimensions;
  requested: Dimensions;
  fit: "fill" | "inside";
  withoutEnlargement: boolean;
}

function finalDimensions(props: FinalDimensionsProps): Dimensions {
  const { oriented, requested } = props;
  if (props.fit === "fill") return requested;

  const scale = Math.min(requested.width / oriented.width, requested.height / oriented.height);
  if (props.withoutEnlargement && scale >= 1) return oriented;
  return {
    width: atLeastOne(oriented.width * scale),
    height: atLeastOne(oriented.height * scale),
  };
}

function atLeastOne(value: number): number {
  return Math.max(1, Math.round(value));
}
