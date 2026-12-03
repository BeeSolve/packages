export interface NamedValue {
  name: string;
  value: number;
}

export interface RangeProps extends NamedValue {
  min: number;
  max: number;
}

export function integerInRange(props: RangeProps): number {
  if (!Number.isInteger(props.value) || props.value < props.min || props.value > props.max) {
    throw new Error(`"${props.name}" must be an integer between ${props.min} and ${props.max}`);
  }
  return props.value;
}

/** Largest `width` or `height` fraction of a `rectFraction`. */
export const maxSizeFraction = 999;

export interface PositionTokenProps {
  name: string;
  value: number | string;
  keywords: ReadonlyArray<string>;
}

/**
 * Writes a position (`x` or `y`) as a fraction with 4 decimals, so the URL always has a decimal
 * point, or as one of `keywords`.
 */
export function positionToken(props: PositionTokenProps): string {
  const value = props.value;
  if (typeof value === "string") {
    if (props.keywords.indexOf(value) !== -1) return value;
    throw new Error(`"${props.name}" must be a fraction or one of ${props.keywords.join(", ")}`);
  }
  const rounded = Number(value.toFixed(4));
  if (!Number.isFinite(rounded) || rounded < 0 || rounded >= 1) {
    throw new Error(`"${props.name}" must be a fraction from 0 up to, but not including, 1`);
  }
  return rounded.toFixed(4);
}

export interface SizeFractionProps {
  name: string;
  value: number | "full";
}

/** Writes a size fraction (`width` or `height`) with 4 decimals, or `full`. */
export function sizeFractionToken(props: SizeFractionProps): string {
  if (props.value === "full") return props.value;
  const rounded = Number(props.value.toFixed(4));
  if (!Number.isFinite(rounded) || rounded < 0.0001 || rounded > maxSizeFraction) {
    throw new Error(
      `"${props.name}" must be "full" or a fraction from 0.0001 to ${maxSizeFraction}`,
    );
  }
  return rounded.toFixed(4);
}
