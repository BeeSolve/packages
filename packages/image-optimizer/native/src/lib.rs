mod encode;
mod frames;
mod ops;
mod webp_still;

use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::panic::{catch_unwind, AssertUnwindSafe};

use encode::OutFrame;
use ops::Steps;

const MAX_OUTPUT_PIXELS: u64 = 100_000_000;

#[napi(object)]
pub struct Info {
    pub format: String,
    pub width: u32,
    pub height: u32,
    pub frames: u32,
    pub animated: bool,
    pub duration_ms: u32,
    pub loop_count: u32,
}

#[napi(object)]
pub struct CropRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[napi(object)]
pub struct PadCanvas {
    pub width: u32,
    pub height: u32,
    pub anchor_x: f64,
    pub anchor_y: f64,
}

#[napi(object)]
pub struct StepOptions {
    pub rotate: Option<u32>,
    pub flip: Option<String>,
    pub resize_width: Option<u32>,
    pub resize_height: Option<u32>,
    pub crop: Option<CropRect>,
    pub entropy: Option<bool>,
    pub pad: Option<PadCanvas>,
    pub background: Option<u32>,
}

#[napi(object)]
pub struct AnimationOptions {
    pub output: String,
    pub quality: u8,
    pub steps: StepOptions,
    pub frame_index: Option<u32>,
    pub max_frames: u32,
    pub max_source_pixels: f64,
}

/// Reads the header only: format, canvas size, frame count, total duration and loop count of a
/// GIF or WebP. Throws `ERR_FORMAT`, `ERR_DECODE` for input it cannot read.
#[napi]
pub fn inspect(input: Buffer) -> Result<Info> {
    guard(|| {
        let info = frames::inspect(&input)?;
        Ok(Info {
            format: info.format.to_string(),
            width: info.width,
            height: info.height,
            frames: info.frames,
            animated: info.animated,
            duration_ms: info.duration_ms,
            loop_count: info.loop_count,
        })
    })
}

/// Decodes every frame of a GIF or WebP, applies the steps to each, and encodes `gif`, `webp`
/// (animated) or `still` (one frame, the first unless `frameIndex` is set, as PNG). Errors start with `ERR_LIMIT`,
/// `ERR_INVALID`, `ERR_DECODE`, `ERR_ENCODE` or `ERR_FORMAT`.
#[napi]
pub fn transform_animation(input: Buffer, options: AnimationOptions) -> Result<Buffer> {
    guard(|| transform_animation_inner(&input, &options)).map(Buffer::from)
}

#[napi(object)]
pub struct WebpStillSettings {
    pub quality: u8,
    pub partition_limit: u8,
}

/// Encodes a still image given as PNG as lossy WebP. Errors start with `ERR_DECODE`,
/// `ERR_LIMIT`, `ERR_INVALID` or `ERR_ENCODE`.
#[napi]
pub fn encode_webp(input: Buffer, settings: WebpStillSettings) -> Result<Buffer> {
    guard(|| {
        webp_still::encode_webp_still(
            &input,
            &webp_still::WebpStillOptions {
                quality: settings.quality as f32,
                partition_limit: settings.partition_limit as i32,
            },
        )
    })
    .map(Buffer::from)
}

/// Applies the steps to a still image given as PNG and returns PNG.
#[napi]
pub fn compose(input: Buffer, steps: StepOptions) -> Result<Buffer> {
    guard(|| {
        let steps = to_steps(&steps);
        let (rgba, width, height) = encode::decode_png(&input)?;
        let (out_width, out_height) = ops::output_dimensions(&steps, width, height)?;
        let pixels = ops::apply(&steps, &rgba, width, height)?;
        encode::encode_png(&pixels.rgba, out_width, out_height)
    })
    .map(Buffer::from)
}

fn transform_animation_inner(input: &[u8], options: &AnimationOptions) -> std::result::Result<Vec<u8>, String> {
    let info = frames::inspect(input)?;
    if info.frames > options.max_frames {
        return Err(format!("ERR_LIMIT: {} frames, the limit is {}", info.frames, options.max_frames));
    }
    let source_pixels = info.frames as f64 * info.width as f64 * info.height as f64;
    if source_pixels > options.max_source_pixels {
        return Err(format!("ERR_LIMIT: {source_pixels} frame pixels, the limit is {}", options.max_source_pixels));
    }
    ops::check_dimensions(info.width, info.height)?;

    let steps = to_steps(&options.steps);
    let (out_width, out_height) = ops::output_dimensions(&steps, info.width, info.height)?;
    let still = options.output == "still";
    if options.output != "gif" && options.output != "webp" && !still {
        return Err("ERR_INVALID: output must be gif, webp or still".to_string());
    }
    let output_frames = if still { 1 } else { info.frames as u64 };
    if output_frames * out_width as u64 * out_height as u64 > MAX_OUTPUT_PIXELS {
        return Err("ERR_LIMIT: the output has too many frame pixels".to_string());
    }

    let wanted = if still { options.frame_index.unwrap_or(0) } else { 0 };
    if wanted >= info.frames {
        return Err("ERR_INVALID: frameIndex is outside the image".to_string());
    }
    let mut seen = 0u32;
    let mut out_frames: Vec<OutFrame> = Vec::with_capacity(output_frames as usize);
    frames::decode_frames(input, &info, |canvas, delay_ms| {
        if still && seen < wanted {
            seen += 1;
            return Ok(frames::Next::Continue);
        }
        let pixels = ops::apply(&steps, canvas, info.width, info.height)?;
        out_frames.push(OutFrame { rgba: pixels.rgba, delay_ms });
        Ok(if still { frames::Next::Stop } else { frames::Next::Continue })
    })?;
    if out_frames.is_empty() {
        return Err("ERR_DECODE: the image has no frames".to_string());
    }

    if still {
        let first = &out_frames[0];
        return encode::encode_png(&first.rgba, out_width, out_height);
    }
    if options.output == "gif" {
        return encode::encode_gif(&out_frames, out_width, out_height, info.loop_count);
    }
    encode::encode_webp_animation(&out_frames, out_width, out_height, info.loop_count, options.quality)
}

fn to_steps(options: &StepOptions) -> Steps {
    Steps {
        rotate: options.rotate.unwrap_or(0),
        flip: options.flip.clone(),
        resize: match (options.resize_width, options.resize_height) {
            (Some(width), Some(height)) => Some((width, height)),
            _ => None,
        },
        crop: options.crop.as_ref().map(|crop| ops::Rect {
            x: crop.x,
            y: crop.y,
            width: crop.width,
            height: crop.height,
        }),
        entropy: options.entropy.unwrap_or(false),
        pad: options.pad.as_ref().map(|pad| ops::Pad {
            width: pad.width,
            height: pad.height,
            anchor_x: pad.anchor_x,
            anchor_y: pad.anchor_y,
        }),
        background: options.background,
    }
}

fn guard<T>(run: impl FnOnce() -> std::result::Result<T, String>) -> Result<T> {
    match catch_unwind(AssertUnwindSafe(run)) {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(message)) => Err(Error::from_reason(message)),
        Err(_) => Err(Error::from_reason("ERR_INTERNAL: native code panicked")),
    }
}
