export const supportedQueryKeys = [
  "bg",
  "crop",
  "dpr",
  "fit",
  "flip",
  "fm",
  "fp-x",
  "fp-y",
  "fp-z",
  "h",
  "original",
  "placeholder",
  "q",
  "rect",
  "rot",
  "w",
] as const;
export type SupportedQueryKey = (typeof supportedQueryKeys)[number];

export const fitModes = ["clip", "max", "scale", "crop", "fill", "fillmax"] as const;
export type FitMode = (typeof fitModes)[number];

export const outputFormats = ["webp", "jpg", "png"] as const;
export type OutputFormat = (typeof outputFormats)[number];

export const flipModes = ["h", "v", "hv"] as const;
export type FlipMode = (typeof flipModes)[number];

export const cropPositions = [
  "top",
  "bottom",
  "left",
  "right",
  "top,left",
  "top,right",
  "bottom,left",
  "bottom,right",
] as const;
export type CropPosition = (typeof cropPositions)[number];

export const rectXKeywords = ["left", "center", "right"] as const;
export type RectXKeyword = (typeof rectXKeywords)[number];
export const rectYKeywords = ["top", "middle", "bottom"] as const;
export type RectYKeyword = (typeof rectYKeywords)[number];

export const focalPointCrop = "focalpoint";
export const entropyCrop = "entropy";

export const rotations = [0, 90, 180, 270] as const;
export type Rotation = (typeof rotations)[number];

export function isRotation(value: number): value is Rotation {
  return rotations.some((rotation) => rotation === value);
}

export const queryDefaults = {
  dpr: 1,
  fit: "clip",
  q: 75,
  rot: 0,
  original: "0",
  placeholder: "0",
} as const;

export type CanonicalQueryResult = { query: string } | { error: string };

export const focalPointRanges = {
  "fp-x": { min: 0, max: 1, defaultValue: 0.5 },
  "fp-y": { min: 0, max: 1, defaultValue: 0.5 },
  "fp-z": { min: 1, max: 100, defaultValue: 1 },
} as const;
const focalPointKeys = ["fp-x", "fp-y", "fp-z"] as const;

/**
 * Rounds a fraction or zoom to at most 4 decimals and drops trailing zeros, the canonical form of
 * `fp-x`, `fp-y` and `fp-z` in the cache key and in generated URLs.
 */
export function formatFraction(value: number): string {
  return String(Number(value.toFixed(4)));
}

const unsupportedQueryKeys = ["blur", "fill", "fill-color"];
const unsupportedFitModes = ["min", "clamp", "facearea"];

/**
 * Normalizes a raw query string into the canonical form used as the CloudFront cache key.
 * Keeps only supported keys, lowercases keys, keeps the last value of duplicated keys, drops
 * empty values and values equal to their default, normalizes numbers and sorts by key.
 * Returns an error for known imgix parameters that are not supported and for invalid values.
 */
export function canonicalizeQuery(query: string): CanonicalQueryResult {
  const parsed = parseQuery(query);
  if ("error" in parsed) return parsed;

  const normalized: Record<string, string> = {};
  for (let index = 0; index < supportedQueryKeys.length; index++) {
    const key = supportedQueryKeys[index];
    if (key == null) continue;
    const value = parsed.values[key];
    if (value == null || value === "") continue;
    const result = normalizeValue({ key, value });
    if ("error" in result) return result;
    if (result.value != null) normalized[key] = result.value;
  }

  if (normalized.original != null) {
    const others = Object.keys(normalized).filter((key) => key !== "original");
    if (others.length > 0) {
      return {
        error: `Parameter "original" can not be combined with other parameters, remove ${others.join(", ")}`,
      };
    }
  }

  const focal = focalPointError({ raw: parsed.values, normalized });
  if (focal != null) return { error: focal };

  const shaped = needsBox(normalized.fit);
  if (shaped && (normalized.w == null || normalized.h == null)) {
    return { error: `Parameter "fit=${normalized.fit}" needs both "w" and "h"` };
  }
  if (normalized.crop != null && !shaped) {
    return { error: 'Parameter "crop" needs fit=crop, fit=fill or fit=fillmax' };
  }

  const pairs = Object.keys(normalized)
    .sort()
    .map((key) => `${key}=${normalized[key]}`);
  return { query: pairs.join("&") };
}

interface FocalPointProps {
  raw: Record<string, string>;
  normalized: Record<string, string>;
}

function focalPointError(props: FocalPointProps): string | undefined {
  const raw = props.raw;
  const normalized = props.normalized;
  const given = focalPointKeys.filter((key) => raw[key] != null && raw[key] !== "");
  if (given.length > 0 && normalized.crop !== focalPointCrop) {
    return `"${given[0]}" needs crop=focalpoint`;
  }
  if (normalized.crop === entropyCrop && normalized.fit !== "crop") {
    return '"crop=entropy" needs fit=crop';
  }
  if (normalized.crop !== focalPointCrop) return undefined;
  if (normalized.fit !== "crop") return '"crop=focalpoint" needs fit=crop';
  if (focalPointKeys.every((key) => normalized[key] == null)) delete normalized.crop;
  return undefined;
}

function needsBox(fit: string | undefined): boolean {
  return fit === "crop" || fit === "fill" || fit === "fillmax";
}

function parseQuery(query: string): { values: Record<string, string> } | { error: string } {
  const values: Record<string, string> = {};
  const raw = query.charAt(0) === "?" ? query.slice(1) : query;
  if (raw === "") return { values };

  const parts = raw.split("&");
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if (part == null || part === "") continue;
    const separator = part.indexOf("=");
    const rawKey = separator === -1 ? part : part.slice(0, separator);
    const rawValue = separator === -1 ? "" : part.slice(separator + 1);
    const key = safeDecode(rawKey);
    const value = safeDecode(rawValue);
    if (key == null || value == null) return { error: "Invalid percent-encoding in query string" };
    const lowerKey = key.toLowerCase();
    if (unsupportedQueryKeys.indexOf(lowerKey) !== -1) {
      const hint = lowerKey === "blur" ? "" : ', use "bg" with fit=fill or fit=fillmax';
      return { error: `Parameter "${lowerKey}" is not supported${hint}` };
    }
    values[lowerKey] = value;
  }
  return { values };
}

interface NormalizeProps {
  key: SupportedQueryKey;
  value: string;
}

type NormalizeResult = { value: string | undefined } | { error: string };

function normalizeValue(props: NormalizeProps): NormalizeResult {
  const key = props.key;
  const value = props.value.trim().toLowerCase();

  if (key === "fit") return normalizeFit(value);
  if (key === "bg") return normalizeColor(value);
  if (key === "crop") return normalizeCrop(value);
  if (key === "fp-x" || key === "fp-y" || key === "fp-z") return normalizeFocal({ key, value });
  if (key === "fm" || key === "flip") {
    return normalizeEnum({ key, value, allowed: key === "fm" ? outputFormats : flipModes });
  }
  if (key === "original" || key === "placeholder") return normalizeFlag({ key, value });
  if (key === "rect") return normalizeRect(value);
  if (key === "rot") return normalizeRotation(value);
  if (key === "dpr") {
    return normalizeNumber({ key, value, integer: false, defaultValue: queryDefaults.dpr });
  }
  if (key === "q") {
    return normalizeNumber({ key, value, integer: true, defaultValue: queryDefaults.q });
  }
  if (key === "w" || key === "h") {
    return normalizeNumber({ key, value, integer: true, defaultValue: undefined });
  }
  return assertUnreachable(key);
}

function normalizeColor(raw: string): NormalizeResult {
  const hex = raw.charAt(0) === "#" ? raw.slice(1) : raw;
  if (!/^[0-9a-f]+$/.test(hex) || [3, 4, 6, 8].indexOf(hex.length) === -1) {
    return { error: 'Parameter "bg" must be a hex colour with 3, 4, 6 or 8 digits' };
  }
  let full = hex;
  if (hex.length === 3 || hex.length === 4) {
    full = "";
    for (let index = 0; index < hex.length; index++) {
      full += hex.charAt(index) + hex.charAt(index);
    }
  }
  if (full.length === 8 && full.slice(0, 2) === "ff") full = full.slice(2);
  return { value: full };
}

function normalizeCrop(value: string): NormalizeResult {
  if (value === focalPointCrop || value === entropyCrop) return { value };
  const tokens = value.split(",");
  let vertical = "";
  let horizontal = "";
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]?.trim();
    if (token === "center" || token === "") continue;
    if (token === "top" || token === "bottom") {
      if (vertical !== "" && vertical !== token) return cropError;
      vertical = token;
    } else if (token === "left" || token === "right") {
      if (horizontal !== "" && horizontal !== token) return cropError;
      horizontal = token;
    } else {
      return cropError;
    }
  }
  const parts = [vertical, horizontal].filter((part) => part !== "");
  return { value: parts.length === 0 ? undefined : parts.join(",") };
}

const cropError: { error: string } = {
  error: 'Parameter "crop" supports top, bottom, left, right, center, focalpoint and entropy',
};

function normalizeFit(value: string): NormalizeResult {
  if (unsupportedFitModes.indexOf(value) !== -1) {
    return { error: `Parameter "fit=${value}" is not supported` };
  }
  const result = normalizeEnum({ key: "fit", value, allowed: fitModes });
  if ("error" in result) return result;
  return { value: result.value === queryDefaults.fit ? undefined : result.value };
}

interface EnumProps {
  key: string;
  value: string;
  allowed: ReadonlyArray<string>;
}

function normalizeEnum(props: EnumProps): NormalizeResult {
  if (props.allowed.indexOf(props.value) === -1) {
    return {
      error: `Parameter "${props.key}" must be one of ${props.allowed.join(", ")}`,
    };
  }
  return { value: props.value };
}

interface FlagProps {
  key: SupportedQueryKey;
  value: string;
}

function normalizeFlag(props: FlagProps): NormalizeResult {
  if (props.value === "0") return { value: undefined };
  if (props.value === "1") return { value: props.value };
  return { error: `Parameter "${props.key}" must be 0 or 1` };
}

interface FocalProps {
  key: (typeof focalPointKeys)[number];
  value: string;
}

function normalizeFocal(props: FocalProps): NormalizeResult {
  const range = focalPointRanges[props.key];
  const parsed = Number(props.value);
  if (!/^\d{1,9}(\.\d{1,9})?$/.test(props.value) || parsed < range.min || parsed > range.max) {
    return { error: `"${props.key}" must be ${range.min} to ${range.max}` };
  }
  const canonical = formatFraction(parsed);
  return { value: canonical === String(range.defaultValue) ? undefined : canonical };
}

const rectError: { error: string } = {
  error:
    'Parameter "rect" must be x,y,w,h: integers, decimals, left|center|right (x), top|middle|bottom (y), full (w, h)',
};

function normalizeRect(value: string): NormalizeResult {
  const tokens = value.split(",").map((token, index) => normalizeRectToken({ token, index }));
  if (tokens.length !== 4 || tokens.some((token) => token == null)) return rectError;
  return { value: tokens.join(",") };
}

interface RectTokenProps {
  token: string;
  index: number;
}

function normalizeRectToken(props: RectTokenProps): string | undefined {
  const token = props.token.trim();
  const size = props.index > 1;
  const number = Number(token);
  if (token === "full") return size ? token : undefined;
  const keywords: ReadonlyArray<string> = props.index === 0 ? rectXKeywords : rectYKeywords;
  if (!size && keywords.indexOf(token) !== -1) return token;
  if (/^\d{1,9}$/.test(token)) return size && number < 1 ? undefined : String(number);
  if (!/^\d{1,3}\.\d{1,9}$/.test(token)) return undefined;
  const fraction = number.toFixed(4).replace(/(\.\d)(\d*?)0*$/, "$1$2");
  return size && fraction === "0.0" ? undefined : fraction;
}

function normalizeRotation(value: string): NormalizeResult {
  const result = normalizeNumber({
    key: "rot",
    value,
    integer: true,
    defaultValue: queryDefaults.rot,
  });
  if ("error" in result) return result;
  if (result.value == null) return result;
  if (!isRotation(Number(result.value))) {
    return { error: `Parameter "rot" must be one of ${rotations.join(", ")}` };
  }
  return result;
}

interface NumberProps {
  key: SupportedQueryKey;
  value: string;
  integer: boolean;
  defaultValue: number | undefined;
}

function normalizeNumber(props: NumberProps): NormalizeResult {
  const key = props.key;
  const value = props.value;
  if (!/^\d{1,9}(\.\d{1,9})?$/.test(value)) {
    return { error: `Parameter "${key}" must be a number` };
  }
  const parsed = Number(value);
  if (props.integer && !Number.isInteger(parsed)) {
    return { error: `Parameter "${key}" must be an integer` };
  }
  if (parsed === props.defaultValue) return { value: undefined };
  return { value: String(parsed) };
}

export function safeDecode(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function assertUnreachable(value: never): never {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
}
