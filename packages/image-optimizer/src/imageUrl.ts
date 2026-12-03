import { generateUrl } from "./url";
import type {
  Auto,
  Background,
  CoverBox,
  FitBox,
  FitHeight,
  FitWidth,
  Flip,
  GenerateUrlProps,
  Mutation,
  PadBox,
  PixelRatio,
  Rect,
  RectFraction,
  Rotate,
  Stretch,
  ToJpeg,
  ToWebp,
} from "./url";

export type ImageUrlProps = Omit<GenerateUrlProps, "mutations">;

/** Props of a mutation without its `type`. */
export type MutationProps<T extends Mutation> = Omit<T, "type">;

/**
 * Immutable builder over the same `Mutation` array that `generateUrl` takes. Every method returns
 * a new builder, so a partial chain can be reused. `url()` gives the same URL as `generateUrl`
 * with the collected array.
 */
export interface ImageUrlBuilder {
  fitBox(props: MutationProps<FitBox>): ImageUrlBuilder;
  fitWidth(props: MutationProps<FitWidth>): ImageUrlBuilder;
  fitHeight(props: MutationProps<FitHeight>): ImageUrlBuilder;
  stretch(props: MutationProps<Stretch>): ImageUrlBuilder;
  coverBox(props: MutationProps<CoverBox>): ImageUrlBuilder;
  padBox(props: MutationProps<PadBox>): ImageUrlBuilder;
  rect(props: MutationProps<Rect>): ImageUrlBuilder;
  rectFraction(props: MutationProps<RectFraction>): ImageUrlBuilder;
  pixelRatio(props: MutationProps<PixelRatio>): ImageUrlBuilder;
  rotate(props: MutationProps<Rotate>): ImageUrlBuilder;
  flip(props: MutationProps<Flip>): ImageUrlBuilder;
  background(props: MutationProps<Background>): ImageUrlBuilder;
  toWebp(props?: MutationProps<ToWebp>): ImageUrlBuilder;
  toJpeg(props?: MutationProps<ToJpeg>): ImageUrlBuilder;
  toPng(): ImageUrlBuilder;
  auto(props?: MutationProps<Auto>): ImageUrlBuilder;
  placeholder(): ImageUrlBuilder;
  /** Serves the stored bytes unchanged. `url()` throws when another mutation is present. */
  original(): ImageUrlBuilder;
  /** The collected mutations, in call order. */
  mutations(): Array<Mutation>;
  url(): string;
}

/**
 * Starts a fluent chain, for example
 * `imageUrl({ baseUrl, path, assetsPathPrefix, source }).fitBox({ width: 500, height: 500, enlarge: true }).rect({ x: 0, y: 100, width: 500, height: 300 }).fitBox({ width: 250, height: 150, enlarge: false }).url()`.
 */
export function imageUrl(props: ImageUrlProps): ImageUrlBuilder {
  return builder({ props, collected: [] });
}

interface BuilderState {
  props: ImageUrlProps;
  collected: ReadonlyArray<Mutation>;
}

function builder(state: BuilderState): ImageUrlBuilder {
  const next = (mutation: Mutation): ImageUrlBuilder =>
    builder({ props: state.props, collected: [...state.collected, mutation] });
  return {
    fitBox: (props) => next({ type: "fitBox", ...props }),
    fitWidth: (props) => next({ type: "fitWidth", ...props }),
    fitHeight: (props) => next({ type: "fitHeight", ...props }),
    stretch: (props) => next({ type: "stretch", ...props }),
    coverBox: (props) => next({ type: "coverBox", ...props }),
    padBox: (props) => next({ type: "padBox", ...props }),
    rect: (props) => next({ type: "rect", ...props }),
    rectFraction: (props) => next({ type: "rectFraction", ...props }),
    pixelRatio: (props) => next({ type: "pixelRatio", ...props }),
    rotate: (props) => next({ type: "rotate", ...props }),
    flip: (props) => next({ type: "flip", ...props }),
    background: (props) => next({ type: "background", ...props }),
    toWebp: (props) => next({ type: "toWebp", ...props }),
    toJpeg: (props) => next({ type: "toJpeg", ...props }),
    toPng: () => next({ type: "toPng" }),
    auto: (props) => next({ type: "auto", ...props }),
    placeholder: () => next({ type: "placeholder" }),
    original: () => next({ type: "original" }),
    mutations: () => [...state.collected],
    url: () => generateUrl({ ...state.props, mutations: state.collected }),
  };
}
