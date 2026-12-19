import { negotiateFormat } from "./accept";
import { selectBucket } from "./buckets";
import { clampRect, computeGeometry, rotateDimensions, scaleRect } from "./geometry";
import type { CropRect, Dimensions, Geometry } from "./geometry";
import { intermediateKey } from "./intermediates";
import type { IntermediateStore } from "./intermediates";
import { nativeErrorKind, nativeErrorMessage } from "./native";
import type { Native, NativeSteps } from "./native";
import type { ImageParams } from "./params";
import { entropyCrop } from "./query";
import type { FlipMode, OutputFormat } from "./query";
import { pendingScanResponse, textResponse } from "./responses";
import type { ImageSource, SourceStat } from "./source";

export interface PipelineConfig {
  cacheTtlSeconds: number;
  sizeBuckets: ReadonlyArray<number>;
  maxSourceBytes: number;
  maxPixels: number;
  maxOutputPixels: number;
  minSourceToBucketRatio: number;
  maxAnimationFrames: number;
  maxAnimationPixels: number;
}

export interface ProcessImageProps {
  source: ImageSource;
  store: IntermediateStore;
  key: string;
  /** Key of the unscanned copy. When `key` is missing and this exists the answer is "pending scan". */
  pendingKey?: string | undefined;
  params: ImageParams;
  accept: string | undefined;
  config: PipelineConfig;
  /** Animated images, crop, pad and background need it. Without it animations are passed through. */
  native?: Native | undefined;
}

export const passthroughReasons = ["unsupported-format", "not-smaller"] as const;
export type PassthroughReason = (typeof passthroughReasons)[number];

export type Outcome =
  | { kind: "optimized" }
  | { kind: "placeholder" }
  | { kind: "original" }
  | { kind: "passthrough"; reason: PassthroughReason; format: string };

export const outcomeHeaderName = "X-Image-Optimizer";

const sniffLengths = [16 * 1024, 128 * 1024, 1024 * 1024];
const intermediateQuality = 95;
/**
 * Stills reach the native module as stored (uncompressed) PNG. The default zlib level spent more
 * than 90 percent of a `rect` miss on compressing bytes that never leave the process (ADR-025).
 */
const transportCompressionLevel = 0;
const placeholderLongestEdge = 64;
/**
 * From this many output pixels a WebP still is encoded by the native module with a
 * `partition_limit` instead of `Bun.Image` (ADR-026). From about this size libwebp restarts its
 * encoder pass several times until the 512 KB mode partition fits, and the encode takes 4 to 8
 * times longer than the pixel count suggests. Below it the default settings give smaller files
 * of the same quality, so they stay.
 */
const nativeWebpMinPixels = 40_000_000;
/** Mode partition bits of 512 KB, with the margin that matched the measurements (ADR-026). */
const modePartitionBits = 3_770_000;
const whiteBackground = 0xffffffff;

const contentTypes: Record<OutputFormat | "gif", string> = {
  webp: "image/webp",
  jpg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
};

const passthroughContentTypes: Record<string, string> = {
  gif: "image/gif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  tiff: "image/tiff",
  heic: "image/heic",
  avif: "image/avif",
  "animated-webp": "image/webp",
};

/** Builds the value of the `X-Image-Optimizer` response header. */
export function outcomeHeader(outcome: Outcome): string {
  if (outcome.kind === "optimized") return "optimized";
  if (outcome.kind === "placeholder") return "placeholder";
  if (outcome.kind === "original") return "original";
  if (outcome.kind === "passthrough") {
    return `passthrough; reason=${outcome.reason}; format=${outcome.format.replace(/[^a-z0-9-]/g, "")}`;
  }
  return assertUnreachable(outcome);
}

/**
 * libwebp `partition_limit` for a WebP of `pixels` pixels. It spends the 512 KB mode partition on
 * the whole picture up front, the limit libwebp reaches by itself after repeated restarts, so the
 * encoder runs once. Gives 61 at 25 million pixels, 69 at 40 million and 76 at 64 million.
 */
export function partitionLimitFor(pixels: number): number {
  return Math.min(100, Math.max(0, Math.round(100 * (1 - Math.sqrt(modePartitionBits / pixels)))));
}

async function missingResponse(props: {
  source: ImageSource;
  pendingKey: string | undefined;
}): Promise<Response> {
  if (props.pendingKey == null) return textResponse(404, "Not Found");
  const pending = await props.source.stat(props.pendingKey);
  return pending == null ? textResponse(404, "Not Found") : pendingScanResponse();
}

/**
 * Reads the original from the source, decides between passthrough and processing, and returns
 * the response. Missing keys return 404 (202 while the unscanned copy at `pendingKey` exists),
 * sources over a limit or undecodable ones return 422.
 */
export async function processImage(props: ProcessImageProps): Promise<Response> {
  const { source, key, config } = props;
  const stat = await source.stat(key);
  if (stat == null) return missingResponse({ source, pendingKey: props.pendingKey });
  if (props.params.original) return originalResponse({ source, key, stat, config });

  const sniffed = await sniff({ source, key, stat, maxPixels: config.maxPixels });
  if (sniffed.kind === "rejected") return textResponse(422, sniffed.message);
  if (sniffed.kind === "unsupported") {
    return passthroughResponse({ source, key, stat, format: sniffed.format, config });
  }
  if (sniffed.kind === "animation" && props.native == null) {
    const format = sniffed.format === "webp" ? "animated-webp" : "gif";
    return passthroughResponse({ source, key, stat, format, config });
  }
  if (stat.size > config.maxSourceBytes) {
    return textResponse(422, sourceBytesMessage(config.maxSourceBytes));
  }

  try {
    if (sniffed.kind === "animation") {
      return await renderAnimation({ ...props, stat, format: sniffed.format });
    }
    return await renderImage({ ...props, stat, original: sniffed });
  } catch (error) {
    const code = errorCode(error);
    if (code === "ERR_IMAGE_TOO_MANY_PIXELS") {
      return textResponse(422, sourcePixelsMessage(config.maxPixels));
    }
    if (code === "ERR_IMAGE_DECODE_FAILED") return textResponse(422, "Image cannot be decoded");
    const kind = nativeErrorKind(error);
    if (kind === "limit" || kind === "decode" || kind === "format") {
      return textResponse(422, nativeErrorMessage(error));
    }
    if (kind === "invalid") return textResponse(400, nativeErrorMessage(error));
    throw error;
  }
}

type ProcessableFormat = "jpeg" | "png" | "webp";

type Sniffed =
  | { kind: "image"; format: ProcessableFormat; width: number; height: number; alpha: boolean }
  | { kind: "animation"; format: "gif" | "webp" }
  | { kind: "unsupported"; format: string }
  | { kind: "rejected"; message: string };

interface SniffProps {
  source: ImageSource;
  key: string;
  stat: SourceStat;
  maxPixels: number;
}

async function sniff(props: SniffProps): Promise<Sniffed> {
  for (const length of sniffLengths) {
    const bytes = await props.source.readRange({ key: props.key, length });
    if (isAnimatedWebp(bytes)) return { kind: "animation", format: "webp" };
    try {
      const metadata = await new Bun.Image(bytes, { maxPixels: props.maxPixels }).metadata();
      if (isProcessableFormat(metadata.format)) {
        return {
          kind: "image",
          format: metadata.format,
          width: metadata.width,
          height: metadata.height,
          alpha: mayHaveAlpha({ bytes, format: metadata.format }),
        };
      }
      if (metadata.format === "gif") return { kind: "animation", format: "gif" };
      return { kind: "unsupported", format: metadata.format };
    } catch (error) {
      const code = errorCode(error);
      if (code === "ERR_IMAGE_UNKNOWN_FORMAT") {
        return { kind: "unsupported", format: sniffTextFormat(bytes) };
      }
      if (code === "ERR_IMAGE_FORMAT_UNSUPPORTED") return { kind: "unsupported", format: "other" };
      if (code === "ERR_IMAGE_TOO_MANY_PIXELS") {
        return { kind: "rejected", message: sourcePixelsMessage(props.maxPixels) };
      }
      if (code !== "ERR_IMAGE_DECODE_FAILED") throw error;
      if (bytes.length >= props.stat.size) {
        return { kind: "rejected", message: "Image cannot be decoded" };
      }
    }
  }
  return { kind: "rejected", message: "Image header is too large" };
}

/**
 * `Bun.Image` reads the header of an animated WebP but cannot decode its frames, so animated
 * WebP is passed through like GIF. The VP8X chunk carries the animation flag.
 */
function isAnimatedWebp(bytes: Uint8Array): boolean {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (bytes.length < 21) return false;
  if (ascii(0, 4) !== "RIFF" || ascii(8, 12) !== "WEBP" || ascii(12, 16) !== "VP8X") return false;
  return ((bytes[20] ?? 0) & 0x02) !== 0;
}

interface AlphaProps {
  bytes: Uint8Array;
  format: ProcessableFormat;
}

/**
 * Reads the header for an alpha channel. PNG palette images and lossless WebP are treated as
 * possibly transparent, since their transparency is not in the first bytes.
 */
function mayHaveAlpha(props: AlphaProps): boolean {
  const { bytes, format } = props;
  if (format === "jpeg") return false;
  if (format === "png") {
    const colorType = bytes[25];
    return colorType === 3 || colorType === 4 || colorType === 6;
  }
  const chunk = String.fromCharCode(...bytes.subarray(12, 16));
  if (chunk === "VP8X") return ((bytes[20] ?? 0) & 0x10) !== 0;
  if (chunk === "VP8L") return ((bytes[24] ?? 0) & 0x10) !== 0;
  return false;
}

function isProcessableFormat(format: Bun.Image.Format): format is ProcessableFormat {
  return format === "jpeg" || format === "png" || format === "webp";
}

function sniffTextFormat(bytes: Uint8Array): string {
  const text = new TextDecoder().decode(bytes.subarray(0, 1024));
  return text.includes("<svg") ? "svg" : "unknown";
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error == null || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

interface PassthroughProps {
  source: ImageSource;
  key: string;
  stat: SourceStat;
  format: string;
  config: PipelineConfig;
}

interface OriginalProps {
  source: ImageSource;
  key: string;
  stat: SourceStat;
  config: PipelineConfig;
}

/**
 * Streams the stored bytes with the stored content type. Nothing is sniffed or decoded, so no
 * source limit applies and the response does not depend on `Accept`.
 */
function originalResponse(props: OriginalProps): Response {
  return new Response(props.source.stream(props.key), {
    headers: {
      "Content-Type": props.stat.contentType,
      "Cache-Control": `public, max-age=${props.config.cacheTtlSeconds}`,
      "X-Content-Type-Options": "nosniff",
      [outcomeHeaderName]: outcomeHeader({ kind: "original" }),
    },
  });
}

interface BytesPassthroughProps {
  bytes: Uint8Array;
  format: "gif" | "webp";
  config: PipelineConfig;
}

function notSmallerResponse(props: BytesPassthroughProps): Response {
  return new Response(props.bytes.slice(), {
    headers: responseHeaders({
      contentType: contentTypes[props.format],
      outcome: { kind: "passthrough", reason: "not-smaller", format: props.format },
      cacheTtlSeconds: props.config.cacheTtlSeconds,
    }),
  });
}

/**
 * The content type follows the sniffed format when it is known, so a GIF stored under a `.jpg`
 * key is not served as `image/jpeg`. Unknown content keeps the type stored in S3.
 */
function passthroughResponse(props: PassthroughProps): Response {
  return new Response(props.source.stream(props.key), {
    headers: responseHeaders({
      contentType: passthroughContentTypes[props.format] ?? props.stat.contentType,
      outcome: { kind: "passthrough", reason: "unsupported-format", format: props.format },
      cacheTtlSeconds: props.config.cacheTtlSeconds,
    }),
  });
}

interface ResponseHeadersProps {
  contentType: string;
  outcome: Outcome;
  cacheTtlSeconds: number;
}

function responseHeaders(props: ResponseHeadersProps): Record<string, string> {
  return {
    "Content-Type": props.contentType,
    "Cache-Control": `public, max-age=${props.cacheTtlSeconds}`,
    Vary: "Accept",
    "X-Content-Type-Options": "nosniff",
    [outcomeHeaderName]: outcomeHeader(props.outcome),
  };
}

interface RenderProps extends ProcessImageProps {
  stat: SourceStat;
  original: Extract<Sniffed, { kind: "image" }>;
}

async function renderImage(props: RenderProps): Promise<Response> {
  const { params, config, original, native } = props;
  const sourceDimensions = { width: original.width, height: original.height };
  if (params.rect != null && clampRect({ rect: params.rect, source: sourceDimensions }) == null) {
    return textResponse(
      400,
      `Parameter "rect" has no pixels inside the image, which is ${sourceDimensions.width}x${sourceDimensions.height}`,
    );
  }
  const geometry = previewGeometry({ source: sourceDimensions, params });
  const tooLarge = zoomedTooLarge({ geometry, params, maxPixels: config.maxPixels });
  if (tooLarge != null) return tooLarge;
  const tooManyOutputPixels = outputTooLarge({
    geometry,
    params,
    maxOutputPixels: config.maxOutputPixels,
  });
  if (tooManyOutputPixels != null) return tooManyOutputPixels;

  const format = outputFormat({ params, accept: props.accept, original: original.format });
  const background = params.bg ?? (format === "jpg" ? whiteBackground : undefined);
  const flatten = background != null && original.alpha && native != null;
  const padBackground = geometry.pad == null ? undefined : background;
  const needsCompose = geometry.crop != null || geometry.pad != null || flatten;
  if ((needsCompose || geometry.sourceRect != null) && native == null) {
    return textResponse(
      501,
      "Crop, rect and fill need the native image module, which is not available",
    );
  }

  const input = await selectInput({ ...props, sourceDimensions, geometry });
  if (input.kind === "rejected") return textResponse(422, input.message);

  const region =
    geometry.sourceRect == null
      ? undefined
      : scaleRect({
          rect: geometry.sourceRect,
          source: sourceDimensions,
          target: input.dimensions,
        });
  const decoded = new Bun.Image(input.bytes, { maxPixels: config.maxPixels });
  const image =
    region != null && !coversImage({ rect: region, image: input.dimensions }) && native != null
      ? await compose({
          image: decoded,
          native,
          maxPixels: config.maxPixels,
          steps: { crop: region },
        })
      : decoded;
  const imageDimensions = region ?? input.dimensions;
  applyOrientation({ image, geometry });
  const rotated = rotateDimensions({ source: imageDimensions, rotation: geometry.rotate });
  if (rotated.width !== geometry.resize.width || rotated.height !== geometry.resize.height) {
    image.resize(geometry.resize.width, geometry.resize.height, { fit: "fill" });
  }

  const composed =
    needsCompose && native != null
      ? await compose({
          image,
          native,
          maxPixels: config.maxPixels,
          steps: {
            crop: geometry.crop,
            entropy: params.crop === entropyCrop ? true : undefined,
            pad: geometry.pad,
            background: flatten ? background : padBackground,
          },
        })
      : image;

  if (params.placeholder) return placeholderResponse({ image: composed, config });

  const body = await encodeStill({
    image: composed,
    format,
    quality: params.q,
    pixels: geometry.output.width * geometry.output.height,
    native,
  });
  return new Response(body, {
    headers: responseHeaders({
      contentType: contentTypes[format],
      outcome: { kind: "optimized" },
      cacheTtlSeconds: config.cacheTtlSeconds,
    }),
  });
}

interface PreviewGeometryProps {
  source: Dimensions;
  params: ImageParams;
}

/**
 * Geometry of the requested image. For a placeholder it is the geometry of a copy of the
 * request scaled down to `placeholderLongestEdge`, so crop and pad keep their shape.
 */
function previewGeometry(props: PreviewGeometryProps): Geometry {
  const { source, params } = props;
  const geometry = computeGeometry({ source, params });
  if (!params.placeholder) return geometry;

  const longest = Math.max(geometry.output.width, geometry.output.height);
  if (longest <= placeholderLongestEdge) return geometry;
  const factor = placeholderLongestEdge / longest;
  return computeGeometry({
    source,
    params: {
      ...params,
      dpr: 1,
      w: Math.max(1, Math.round(geometry.output.width * factor)),
      h: Math.max(1, Math.round(geometry.output.height * factor)),
    },
  });
}

interface ZoomedTooLargeProps {
  geometry: Geometry;
  params: ImageParams;
  maxPixels: number;
}

function zoomedTooLarge(props: ZoomedTooLargeProps): Response | undefined {
  const { geometry, params } = props;
  if (params.crop !== "focalpoint") return undefined;
  if (geometry.resize.width * geometry.resize.height <= props.maxPixels) return undefined;
  return textResponse(
    400,
    `Parameter "fp-z" is too large for this image, the zoomed image would have more than ${props.maxPixels} pixels`,
  );
}

interface OutputTooLargeProps {
  geometry: Geometry;
  params: ImageParams;
  maxOutputPixels: number;
}

/**
 * The size of the response follows from the request, not from the stored original, so an
 * output over the limit is a 400 like `fp-z` (a source over `maxPixels` is a 422). A placeholder
 * is 64 pixels on the longest edge whatever the request asks for, so it is never limited.
 */
function outputTooLarge(props: OutputTooLargeProps): Response | undefined {
  if (props.params.placeholder) return undefined;
  const pixels = props.geometry.output.width * props.geometry.output.height;
  if (pixels <= props.maxOutputPixels) return undefined;
  return textResponse(
    400,
    `Output would have ${pixels} pixels, more than the limit of ${props.maxOutputPixels} set by maxOutputPixels`,
  );
}

interface ComposeProps {
  image: Bun.Image;
  native: Native;
  maxPixels: number;
  steps: NativeSteps;
}

async function compose(props: ComposeProps): Promise<Bun.Image> {
  const png = await props.image.png({ compressionLevel: transportCompressionLevel }).bytes();
  const composed = props.native.compose({ input: png, steps: props.steps });
  return new Bun.Image(composed, { maxPixels: props.maxPixels });
}

interface PlaceholderProps {
  image: Bun.Image;
  config: PipelineConfig;
}

async function placeholderResponse(props: PlaceholderProps): Promise<Response> {
  const png = await props.image.png().bytes();
  const dataUrl = await new Bun.Image(png).placeholder();
  return new Response(dataUrl, {
    headers: responseHeaders({
      contentType: "text/plain; charset=utf-8",
      outcome: { kind: "placeholder" },
      cacheTtlSeconds: props.config.cacheTtlSeconds,
    }),
  });
}

interface RenderAnimationProps extends ProcessImageProps {
  stat: SourceStat;
  format: "gif" | "webp";
}

type AnimationOutput =
  | { native: "gif" | "webp"; final: "gif" | "webp" }
  | { native: "still"; final: OutputFormat };

async function renderAnimation(props: RenderAnimationProps): Promise<Response> {
  const { params, config, source, key } = props;
  const native = props.native;
  if (native == null) throw new Error("renderAnimation needs the native module");

  const bytes = await source.read(key);
  if (bytes.length > config.maxSourceBytes) {
    return textResponse(422, sourceBytesMessage(config.maxSourceBytes));
  }
  const info = native.inspect(bytes);
  if (info.width * info.height > config.maxPixels) {
    return textResponse(422, sourcePixelsMessage(config.maxPixels));
  }

  if (params.rect != null) {
    return textResponse(400, 'Parameter "rect" is not supported for animated images');
  }
  if (params.crop === entropyCrop) {
    return textResponse(400, 'Parameter "crop=entropy" is not supported for animated images');
  }
  const geometry = previewGeometry({ source: info, params });
  const tooLarge = zoomedTooLarge({ geometry, params, maxPixels: config.maxPixels });
  if (tooLarge != null) return tooLarge;
  const tooManyOutputPixels = outputTooLarge({
    geometry,
    params,
    maxOutputPixels: config.maxOutputPixels,
  });
  if (tooManyOutputPixels != null) return tooManyOutputPixels;
  const output = animationOutput({
    params,
    accept: props.accept,
    format: props.format,
    frames: info.frames,
  });
  const background = params.bg ?? (output.final === "jpg" ? whiteBackground : undefined);
  const result = native.transformAnimation({
    input: bytes,
    output: output.native,
    quality: params.q,
    maxFrames: config.maxAnimationFrames,
    maxSourcePixels: config.maxAnimationPixels,
    steps: {
      rotate: geometry.rotate === 0 ? undefined : geometry.rotate,
      flip: geometry.flip,
      resizeWidth: geometry.resize.width,
      resizeHeight: geometry.resize.height,
      crop: geometry.crop,
      pad: geometry.pad,
      background,
    },
  });

  if (output.native === "still") {
    const image = new Bun.Image(result, { maxPixels: config.maxPixels });
    if (params.placeholder) return placeholderResponse({ image, config });
    const body = await encodeStill({
      image,
      format: output.final,
      quality: params.q,
      pixels: geometry.output.width * geometry.output.height,
      native,
    });
    return optimizedResponse({ body, contentType: contentTypes[output.final], config });
  }

  const unchanged =
    geometry.output.width === info.width &&
    geometry.output.height === info.height &&
    geometry.rotate === 0 &&
    geometry.flip == null &&
    background == null;
  if (unchanged && output.final === props.format && result.length >= bytes.length) {
    return notSmallerResponse({ bytes, format: props.format, config });
  }
  return optimizedResponse({
    body: new Blob([result.slice()]),
    contentType: contentTypes[output.final],
    config,
  });
}

interface AnimationOutputProps {
  params: ImageParams;
  accept: string | undefined;
  format: "gif" | "webp";
  frames: number;
}

/**
 * WebP when asked for or accepted, the original format otherwise. A single frame is written as
 * a regular still, which is smaller than an animation container with one frame.
 */
function animationOutput(props: AnimationOutputProps): AnimationOutput {
  const { params } = props;
  if (params.placeholder) return { native: "still", final: "png" };
  if (params.fm === "jpg" || params.fm === "png") return { native: "still", final: params.fm };
  const wantsWebp =
    params.fm === "webp" || (params.fm == null && negotiateFormat(props.accept) === "webp");
  if (wantsWebp) {
    return props.frames > 1
      ? { native: "webp", final: "webp" }
      : { native: "still", final: "webp" };
  }
  return { native: props.format, final: props.format };
}

interface OptimizedResponseProps {
  body: Blob;
  contentType: string;
  config: PipelineConfig;
}

function optimizedResponse(props: OptimizedResponseProps): Response {
  return new Response(props.body, {
    headers: responseHeaders({
      contentType: props.contentType,
      outcome: { kind: "optimized" },
      cacheTtlSeconds: props.config.cacheTtlSeconds,
    }),
  });
}

interface SelectInputProps extends RenderProps {
  sourceDimensions: Dimensions;
  geometry: Geometry;
}

type Input =
  | { kind: "input"; bytes: Uint8Array; dimensions: Dimensions }
  | { kind: "rejected"; message: string };

/**
 * With `rect`, `geometry.requiredScale` is the scale of the region, not of the whole image, so a
 * small output of a large region is cut from a small intermediate (ADR-025).
 */
async function selectInput(props: SelectInputProps): Promise<Input> {
  const { source, key, config, sourceDimensions } = props;
  const bucket = selectBucket({
    source: sourceDimensions,
    requiredScale: props.geometry.requiredScale,
    sizeBuckets: config.sizeBuckets,
    minSourceToBucketRatio: config.minSourceToBucketRatio,
  });

  if (bucket == null) {
    const bytes = await readOriginal({ source, key, maxSourceBytes: config.maxSourceBytes });
    if (bytes == null) return oversized(config.maxSourceBytes);
    return { kind: "input", bytes, dimensions: sourceDimensions };
  }

  const dimensions = scaleToLongestEdge({ dimensions: sourceDimensions, longestEdge: bucket });
  const name = intermediateKey({ sourceKey: key, sourceEtag: props.stat.etag, bucket });
  const stored = await props.store.get(name);
  if (stored != null) return { kind: "input", bytes: stored, dimensions };

  const bytes = await readOriginal({ source, key, maxSourceBytes: config.maxSourceBytes });
  if (bytes == null) return oversized(config.maxSourceBytes);
  const intermediate = await new Bun.Image(bytes, { maxPixels: config.maxPixels })
    .resize(dimensions.width, dimensions.height, { fit: "fill" })
    .webp({ quality: intermediateQuality })
    .bytes();
  await props.store.put(name, intermediate).catch((error: unknown) => {
    console.error(`Could not store intermediate ${name}`, error);
  });
  return { kind: "input", bytes: intermediate, dimensions };
}

interface CoversImageProps {
  rect: CropRect;
  image: Dimensions;
}

function coversImage(props: CoversImageProps): boolean {
  const { rect, image } = props;
  return rect.x === 0 && rect.y === 0 && rect.width === image.width && rect.height === image.height;
}

function oversized(maxSourceBytes: number): Input {
  return { kind: "rejected", message: sourceBytesMessage(maxSourceBytes) };
}

export function sourceBytesMessage(maxSourceBytes: number): string {
  return `Image is larger than ${maxSourceBytes} bytes, the limit set by maxSourceBytes`;
}

function sourcePixelsMessage(maxPixels: number): string {
  return `Image has more than ${maxPixels} pixels, the limit set by maxPixels`;
}

interface ReadOriginalProps {
  source: ImageSource;
  key: string;
  maxSourceBytes: number;
}

async function readOriginal(props: ReadOriginalProps): Promise<Uint8Array | undefined> {
  const bytes = await props.source.read(props.key);
  return bytes.length > props.maxSourceBytes ? undefined : bytes;
}

interface ScaleProps {
  dimensions: Dimensions;
  longestEdge: number;
}

function scaleToLongestEdge(props: ScaleProps): Dimensions {
  const scale = props.longestEdge / Math.max(props.dimensions.width, props.dimensions.height);
  return {
    width: Math.max(1, Math.round(props.dimensions.width * scale)),
    height: Math.max(1, Math.round(props.dimensions.height * scale)),
  };
}

interface OrientationProps {
  image: Bun.Image;
  geometry: Geometry;
}

function applyOrientation(props: OrientationProps): void {
  const { image, geometry } = props;
  if (geometry.rotate !== 0) image.rotate(geometry.rotate);
  if (geometry.flip == null) return;
  flipOperations(geometry.flip).forEach((operation) => operation(image));
}

function flipOperations(flip: FlipMode): Array<(image: Bun.Image) => Bun.Image> {
  if (flip === "h") return [(image) => image.flop()];
  if (flip === "v") return [(image) => image.flip()];
  if (flip === "hv") return [(image) => image.flop(), (image) => image.flip()];
  return assertUnreachable(flip);
}

interface OutputFormatProps {
  params: ImageParams;
  accept: string | undefined;
  original: ProcessableFormat;
}

function outputFormat(props: OutputFormatProps): OutputFormat {
  if (props.params.fm != null) return props.params.fm;
  if (negotiateFormat(props.accept) === "webp") return "webp";
  if (props.original === "jpeg") return "jpg";
  return props.original;
}

interface EncodeStillProps extends EncodeProps {
  pixels: number;
  native: Native | undefined;
}

async function encodeStill(props: EncodeStillProps): Promise<Blob> {
  const { native } = props;
  if (props.format !== "webp" || native == null || props.pixels < nativeWebpMinPixels) {
    return encode(props).blob();
  }
  const png = await props.image.png({ compressionLevel: transportCompressionLevel }).bytes();
  const webp = native.encodeWebp({
    input: png,
    quality: props.quality,
    partitionLimit: partitionLimitFor(props.pixels),
  });
  return new Blob([webp.slice()]);
}

interface EncodeProps {
  image: Bun.Image;
  format: OutputFormat;
  quality: number;
}

function encode(props: EncodeProps): Bun.Image {
  if (props.format === "webp") return props.image.webp({ quality: props.quality });
  if (props.format === "jpg") return props.image.jpeg({ quality: props.quality });
  if (props.format === "png") return props.image.png();
  return assertUnreachable(props.format);
}

function assertUnreachable(value: never): never {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
}
