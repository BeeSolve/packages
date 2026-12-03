import { clampRect } from "./geometry";
import { imageLimits } from "./limits";
import type { FitBox, FitHeight, FitWidth, Mutation, Rect, RectFraction, SourceSize } from "./url";
import { integerInRange } from "./urlNumbers";

export const maxRectValue = 999_999_999;

export function isRectMutation(mutation: Mutation): mutation is Rect | RectFraction {
  return mutation.type === "rect" || mutation.type === "rectFraction";
}

export interface ResolveChainProps {
  mutations: ReadonlyArray<Mutation>;
  source: SourceSize | undefined;
}

/**
 * Collapses a chain that contains at least one `rect` into mutations that the optimizer can apply
 * in one pass: one `rect` in coordinates of the original, at most one size mutation.
 */
export function resolveChain(props: ResolveChainProps): Array<Mutation> {
  const indexed = props.mutations.map((mutation, index) => ({ mutation, index }));
  assertChainOrder(props.mutations);
  const lastRect = lastRectIndex(props.mutations);
  const rects = props.mutations.filter(isRectMutation);
  const [onlyRect] = rects;
  const passThrough =
    rects.length === 1 && onlyRect?.type === "rectFraction" ? onlyRect : undefined;
  const canvasUnknown = passThrough != null && props.source == null;

  let state = initialState(props.source);
  let skippedSize = false;
  for (const { mutation, index } of indexed) {
    if (mutation.type === "rect") {
      state = applyRect({ state, rect: mutation });
    } else if (mutation.type === "rectFraction") {
      if (!canvasUnknown) state = applyFraction({ state, rect: mutation });
    } else if (isSize(mutation) && index < lastRect) {
      const keepsFractions = mutation.type !== "coverBox" && mutation.type !== "padBox";
      if (canvasUnknown && keepsFractions) skippedSize = true;
      else state = applySize({ state, mutation, index });
    }
  }

  const finalSize = indexed.find(({ mutation, index }) => isSize(mutation) && index > lastRect);
  if (skippedSize) assertIndependentOfCanvas(finalSize?.mutation);
  const rest = props.mutations.filter((mutation) => !isRectMutation(mutation) && !isSize(mutation));
  const resolvedSize = resolveFinalSize({
    state,
    finalSize: finalSize?.mutation,
    pixelRatio: rest.find((mutation) => mutation.type === "pixelRatio") != null,
  });

  return [
    passThrough ?? originalRect(state),
    ...(resolvedSize == null ? [] : [resolvedSize]),
    ...rest,
  ];
}

function assertIndependentOfCanvas(finalSize: Mutation | undefined): void {
  if (finalSize == null) {
    throw new Error(
      'A size mutation comes before a "rectFraction" and none follows, so the size of the result depends on the size of the original. Pass "source: { width, height }" or add a size mutation after the "rectFraction"',
    );
  }
  if ("enlarge" in finalSize && !finalSize.enlarge) {
    throw new Error(
      `"${finalSize.type}" with enlarge false after a size mutation and a "rectFraction" is limited by the size at that point of the chain. Pass "source: { width, height }" or use enlarge: true`,
    );
  }
}

type SizeMutation = Extract<
  Mutation,
  { type: "fitBox" | "fitWidth" | "fitHeight" | "stretch" | "coverBox" | "padBox" }
>;

interface ChainState {
  left: number;
  top: number;
  scaleX: number;
  scaleY: number;
  width: number | undefined;
  height: number | undefined;
  exact: boolean;
}

function initialState(source: SourceSize | undefined): ChainState {
  if (source == null) {
    return {
      left: 0,
      top: 0,
      scaleX: 1,
      scaleY: 1,
      width: undefined,
      height: undefined,
      exact: false,
    };
  }
  return {
    left: 0,
    top: 0,
    scaleX: 1,
    scaleY: 1,
    width: integerInRange({
      name: "source.width",
      value: source.width,
      min: 1,
      max: maxRectValue,
    }),
    height: integerInRange({
      name: "source.height",
      value: source.height,
      min: 1,
      max: maxRectValue,
    }),
    exact: true,
  };
}

interface ApplyRectProps {
  state: ChainState;
  rect: Rect;
}

function applyRect(props: ApplyRectProps): ChainState {
  const { state, rect } = props;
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
  if (state.width != null && x >= state.width) {
    throw new Error(
      `"rect" x ${x} lies outside the current image, which is ${state.width} pixels wide at that point of the chain`,
    );
  }
  if (state.height != null && y >= state.height) {
    throw new Error(
      `"rect" y ${y} lies outside the current image, which is ${state.height} pixels high at that point of the chain`,
    );
  }
  return {
    left: state.left + x * state.scaleX,
    top: state.top + y * state.scaleY,
    scaleX: state.scaleX,
    scaleY: state.scaleY,
    width: state.width == null ? width : Math.min(width, state.width - x),
    height: state.height == null ? height : Math.min(height, state.height - y),
    exact: state.exact,
  };
}

interface ApplyFractionProps {
  state: ChainState;
  rect: RectFraction;
}

function applyFraction(props: ApplyFractionProps): ChainState {
  const { state, rect } = props;
  if (!state.exact || state.width == null || state.height == null) {
    throw new Error(
      'A "rectFraction" after another "rect" needs the size of the original to resolve the fractions. Pass "source: { width, height }"',
    );
  }
  const pixels = clampRect({
    rect: {
      x: typeof rect.x === "string" ? rect.x : { fraction: rect.x },
      y: typeof rect.y === "string" ? rect.y : { fraction: rect.y },
      width: rect.width === "full" ? "full" : { fraction: rect.width },
      height: rect.height === "full" ? "full" : { fraction: rect.height },
    },
    source: { width: state.width, height: state.height },
  });
  if (pixels == null) {
    throw new Error(
      `"rectFraction" has no pixels inside the image, which is ${state.width}x${state.height} at that point of the chain`,
    );
  }
  return applyRect({ state, rect: { type: "rect", ...pixels } });
}

interface ApplySizeProps {
  state: ChainState;
  mutation: SizeMutation;
  index: number;
}

function applySize(props: ApplySizeProps): ChainState {
  const { state, mutation, index } = props;
  if (mutation.type === "coverBox" || mutation.type === "padBox") {
    throw new Error(
      `"${mutation.type}" at position ${index} is followed by "rect", but it crops or pads the image and can not be undone. Use it as the last size mutation, after the last "rect"`,
    );
  }
  if (!state.exact || state.width == null || state.height == null) {
    throw new Error(
      `"${mutation.type}" at position ${index} is followed by "rect", so the size of the original is needed to map the rect back. Pass "source: { width, height }"`,
    );
  }
  const next = fittedSize({ mutation, width: state.width, height: state.height });
  return {
    left: state.left,
    top: state.top,
    scaleX: (state.scaleX * state.width) / next.width,
    scaleY: (state.scaleY * state.height) / next.height,
    width: next.width,
    height: next.height,
    exact: state.exact,
  };
}

interface FittedSizeProps {
  mutation: SizeMutation;
  width: number;
  height: number;
}

interface Size {
  width: number;
  height: number;
}

function fittedSize(props: FittedSizeProps): Size {
  const { mutation, width, height } = props;
  if (mutation.type === "stretch") {
    return {
      width: dimension({ name: "stretch.width", value: mutation.width }),
      height: dimension({ name: "stretch.height", value: mutation.height }),
    };
  }
  if (mutation.type === "fitBox") {
    const boxWidth = dimension({ name: "fitBox.width", value: mutation.width });
    const boxHeight = dimension({ name: "fitBox.height", value: mutation.height });
    return scaled({
      width,
      height,
      scale: limitScale({
        scale: Math.min(boxWidth / width, boxHeight / height),
        enlarge: mutation.enlarge,
      }),
    });
  }
  if (mutation.type === "fitWidth") {
    const boxWidth = dimension({ name: "fitWidth.width", value: mutation.width });
    return scaled({
      width,
      height,
      scale: limitScale({ scale: boxWidth / width, enlarge: mutation.enlarge }),
    });
  }
  if (mutation.type === "fitHeight") {
    const boxHeight = dimension({ name: "fitHeight.height", value: mutation.height });
    return scaled({
      width,
      height,
      scale: limitScale({ scale: boxHeight / height, enlarge: mutation.enlarge }),
    });
  }
  return { width, height };
}

interface LimitScaleProps {
  scale: number;
  enlarge: boolean;
}

function limitScale(props: LimitScaleProps): number {
  return props.enlarge ? props.scale : Math.min(props.scale, 1);
}

interface ScaledProps extends Size {
  scale: number;
}

function scaled(props: ScaledProps): Size {
  return {
    width: Math.max(1, Math.round(props.width * props.scale)),
    height: Math.max(1, Math.round(props.height * props.scale)),
  };
}

interface ResolveFinalSizeProps {
  state: ChainState;
  finalSize: Mutation | undefined;
  pixelRatio: boolean;
}

function resolveFinalSize(props: ResolveFinalSizeProps): Mutation | undefined {
  const { state, finalSize } = props;
  const unscaled = state.scaleX === 1 && state.scaleY === 1;
  if (finalSize == null) {
    if (unscaled || state.width == null || state.height == null) return undefined;
    return { type: "fitBox", width: state.width, height: state.height, enlarge: true };
  }
  if (!isSize(finalSize)) throw new Error(`Unexpected mutation "${finalSize.type}"`);
  if (unscaled || state.width == null || state.height == null) return finalSize;
  if (finalSize.type === "padBox" && !finalSize.enlarge) {
    throw new Error(
      '"padBox" with enlarge false after a resize and a "rect" can not be collapsed into one URL, because the limit would be the size of the original instead of the size at that point of the chain. Use enlarge: true',
    );
  }
  if (
    finalSize.type !== "fitBox" &&
    finalSize.type !== "fitWidth" &&
    finalSize.type !== "fitHeight"
  ) {
    return finalSize;
  }
  if (finalSize.enlarge) return finalSize;
  if (props.pixelRatio) {
    throw new Error(
      `"pixelRatio" can not be combined with "${finalSize.type}" and enlarge false after a resize and a "rect", because the limit would be the size of the original instead of the size at that point of the chain`,
    );
  }
  return capToCanvas({ mutation: finalSize, width: state.width, height: state.height });
}

interface CapToCanvasProps {
  mutation: FitBox | FitWidth | FitHeight;
  width: number;
  height: number;
}

function capToCanvas(props: CapToCanvasProps): Mutation {
  const { mutation, width, height } = props;
  const next = fittedSize({ mutation, width, height });
  if (mutation.type === "fitBox") {
    return { type: "fitBox", width: next.width, height: next.height, enlarge: true };
  }
  if (mutation.type === "fitWidth") return { type: "fitWidth", width: next.width, enlarge: true };
  return { type: "fitHeight", height: next.height, enlarge: true };
}

function originalRect(state: ChainState): Rect {
  const width = state.width;
  const height = state.height;
  const x = Math.round(state.left);
  const y = Math.round(state.top);
  return {
    type: "rect",
    x,
    y,
    width: width == null ? 1 : Math.max(1, Math.round(state.left + width * state.scaleX) - x),
    height: height == null ? 1 : Math.max(1, Math.round(state.top + height * state.scaleY) - y),
  };
}

function assertChainOrder(mutations: ReadonlyArray<Mutation>): void {
  const lastRect = lastRectIndex(mutations);
  let previousSize: { type: Mutation["type"]; index: number } | undefined;
  let lastSize = -1;
  mutations.forEach((mutation, index) => {
    if (isSize(mutation)) {
      if (previousSize != null) {
        throw new Error(
          `"${previousSize.type}" at position ${previousSize.index} and "${mutation.type}" at position ${index} are not separated by a "rect". Only a "rect" between two size mutations makes a chain, otherwise use only one of them`,
        );
      }
      previousSize = { type: mutation.type, index };
      lastSize = index;
    }
    if (isRectMutation(mutation)) previousSize = undefined;
  });
  mutations.forEach((mutation, index) => {
    if (mutation.type === "rotate" || mutation.type === "flip") {
      if (index < lastRect) {
        throw new Error(
          `"${mutation.type}" at position ${index} comes before a "rect". The optimizer cuts the "rect" before it rotates or flips, so the "rect" coordinates would be wrong. Put "${mutation.type}" after every "rect"`,
        );
      }
      if (hasSizeBefore(mutations, index)) {
        throw new Error(
          `"${mutation.type}" at position ${index} comes after a size mutation. The optimizer rotates and flips before it resizes, so the result would differ from the chain. Put "${mutation.type}" after the last "rect" and before the size mutation`,
        );
      }
    }
    if (mutation.type === "pixelRatio" && index < lastSize) {
      throw new Error(
        `"pixelRatio" at position ${index} comes before a size mutation. It multiplies the final size, put it after the last size mutation`,
      );
    }
  });
}

function hasSizeBefore(mutations: ReadonlyArray<Mutation>, index: number): boolean {
  return mutations.slice(0, index).some(isSize);
}

function lastRectIndex(mutations: ReadonlyArray<Mutation>): number {
  return mutations.map(isRectMutation).lastIndexOf(true);
}

function isSize(mutation: Mutation): mutation is SizeMutation {
  return (
    mutation.type === "fitBox" ||
    mutation.type === "fitWidth" ||
    mutation.type === "fitHeight" ||
    mutation.type === "stretch" ||
    mutation.type === "coverBox" ||
    mutation.type === "padBox"
  );
}

interface DimensionProps {
  name: string;
  value: number;
}

function dimension(props: DimensionProps): number {
  return integerInRange({ ...props, min: 1, max: imageLimits.maxDimension });
}
