import * as v from "valibot";

import type { RectValue, SourceRect } from "./geometry";
import { imageLimits } from "./limits";
import {
  canonicalizeQuery,
  cropPositions,
  entropyCrop,
  fitModes,
  flipModes,
  focalPointCrop,
  outputFormats,
  rectXKeywords,
  rectYKeywords,
  queryDefaults,
  rotations,
} from "./query";

const dimension = v.pipe(
  v.string(),
  v.regex(/^\d+$/),
  v.transform(Number),
  v.integer(),
  v.minValue(1),
  v.maxValue(imageLimits.maxDimension),
);

const quality = v.pipe(
  v.string(),
  v.regex(/^\d+$/),
  v.transform(Number),
  v.integer(),
  v.minValue(imageLimits.minQuality),
  v.maxValue(imageLimits.maxQuality),
);

const pixelRatio = v.pipe(
  v.string(),
  v.regex(/^\d+(\.\d+)?$/),
  v.transform(Number),
  v.minValue(imageLimits.minDpr),
  v.maxValue(imageLimits.maxDpr),
);

const sourceRect = v.pipe(
  v.string(),
  v.regex(
    /^(\d+(\.\d+)?|left|center|right),(\d+(\.\d+)?|top|middle|bottom),(\d+(\.\d+)?|full),(\d+(\.\d+)?|full)$/,
  ),
  v.transform(toRect),
);

const focalFraction = v.pipe(
  v.string(),
  v.regex(/^\d(\.\d{1,4})?$/),
  v.transform(Number),
  v.minValue(0),
  v.maxValue(1),
);

const focalZoom = v.pipe(
  v.string(),
  v.regex(/^\d{1,3}(\.\d{1,4})?$/),
  v.transform(Number),
  v.minValue(1),
  v.maxValue(100),
);

const rotation = v.pipe(v.string(), v.transform(Number), v.picklist(rotations));

const flag = v.pipe(
  v.picklist(["0", "1"]),
  v.transform((value) => value === "1"),
);

const background = v.pipe(v.string(), v.regex(/^([0-9a-f]{6}|[0-9a-f]{8})$/), v.transform(toRgba));

const imageParamsSchema = v.object({
  w: v.optional(dimension),
  h: v.optional(dimension),
  dpr: v.optional(pixelRatio, String(queryDefaults.dpr)),
  fit: v.optional(v.picklist(fitModes), queryDefaults.fit),
  q: v.optional(quality, String(queryDefaults.q)),
  fm: v.optional(v.picklist(outputFormats)),
  /**
   * Region of the oriented original, `x,y,w,h`. Integers are pixels, values with a decimal point
   * are fractions of the width or height, `full` (w and h only) is the whole size. Clamped to the image.
   */
  rect: v.optional(sourceRect),
  rot: v.optional(rotation, String(queryDefaults.rot)),
  flip: v.optional(v.picklist(flipModes)),
  crop: v.optional(v.picklist([...cropPositions, focalPointCrop, entropyCrop])),
  /** Focal point `x` as a fraction of the width, with `crop=focalpoint`. Default 0.5. */
  "fp-x": v.optional(focalFraction),
  /** Focal point `y` as a fraction of the height, with `crop=focalpoint`. Default 0.5. */
  "fp-y": v.optional(focalFraction),
  /** Zoom around the focal point, 1 to 100, every full step is 100 percent (imgix semantics). Default 1. */
  "fp-z": v.optional(focalZoom),
  bg: v.optional(background),
  /** Serves the stored bytes unchanged. Can not be combined with other parameters. */
  original: v.optional(flag, queryDefaults.original),
  placeholder: v.optional(flag, queryDefaults.placeholder),
});

export type ImageParams = v.InferOutput<typeof imageParamsSchema>;

/**
 * Parses the query string of an image request. Throws an `Error` whose message is safe to
 * return in a 400 response.
 */
export function parseParams(query: string): ImageParams {
  const canonical = canonicalizeQuery(query);
  if ("error" in canonical) throw new Error(canonical.error);

  const result = v.safeParse(imageParamsSchema, toRecord(canonical.query));
  if (!result.success) {
    throw new Error(`Invalid image parameters: ${v.summarize(result.issues)}`);
  }
  return result.output;
}

function toRecord(query: string): Record<string, string> {
  const record: Record<string, string> = {};
  if (query === "") return record;
  for (const pair of query.split("&")) {
    const separator = pair.indexOf("=");
    record[pair.slice(0, separator)] = pair.slice(separator + 1);
  }
  return record;
}

/** Packs the canonical `rrggbb` or `aarrggbb` colour (imgix puts alpha first) as `0xRRGGBBAA`. */
function toRgba(hex: string): number {
  const alpha = hex.length === 8 ? hex.slice(0, 2) : "ff";
  const color = hex.length === 8 ? hex.slice(2) : hex;
  return Number.parseInt(color + alpha, 16) >>> 0;
}

function toRect(value: string): SourceRect {
  const [x = "0", y = "0", width = "0", height = "0"] = value.split(",");
  return {
    x: toRectValue(x),
    y: toRectValue(y),
    width: toRectValue(width),
    height: toRectValue(height),
  };
}

const rectKeywords = [...rectXKeywords, ...rectYKeywords, "full"] as const;

function toRectValue(token: string): RectValue {
  const keyword = rectKeywords.find((candidate) => candidate === token);
  if (keyword != null) return keyword;
  return token.includes(".") ? { fraction: Number(token) } : Number(token);
}
