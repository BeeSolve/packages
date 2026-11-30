use fast_image_resize::{images::Image, PixelType, Resizer};
use napi::bindgen_prelude::*;
use napi_derive::napi;

#[napi(object)]
pub struct Options {
    pub width: u32,
    pub height: u32,
    pub webp: bool,
    pub quality: u8,
    pub crop_x: Option<u32>,
    pub crop_y: Option<u32>,
    pub crop_width: Option<u32>,
    pub crop_height: Option<u32>,
    pub background: Option<u32>,
}

struct Frame {
    rgba: Vec<u8>,
    delay_ms: u32,
}

#[napi]
pub fn transform(input: Buffer, options: Options) -> Result<Buffer> {
    let (mut width, mut height, mut frames, repeat) = decode_any(&input).map_err(Error::from_reason)?;
    if let (Some(x), Some(y), Some(crop_width), Some(crop_height)) =
        (options.crop_x, options.crop_y, options.crop_width, options.crop_height)
    {
        if crop_width == 0 || crop_height == 0 || x + crop_width > width || y + crop_height > height {
            return Err(Error::from_reason("crop rectangle outside the image"));
        }
        for frame in frames.iter_mut() {
            frame.rgba = crop_rgba(&frame.rgba, width, x, y, crop_width, crop_height);
        }
        width = crop_width;
        height = crop_height;
    }
    if let Some(background) = options.background {
        for frame in frames.iter_mut() {
            flatten_rgba(&mut frame.rgba, background);
        }
    }
    let resized: Vec<Frame> = frames
        .into_iter()
        .map(|frame| resize(frame, width, height, options.width, options.height))
        .collect::<std::result::Result<_, String>>()
        .map_err(Error::from_reason)?;
    let bytes = encode(&resized, &options, repeat).map_err(Error::from_reason)?;
    Ok(bytes.into())
}

fn crop_rgba(rgba: &[u8], width: u32, x: u32, y: u32, crop_width: u32, crop_height: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity((crop_width * crop_height * 4) as usize);
    for row in y..y + crop_height {
        let start = ((row * width + x) * 4) as usize;
        out.extend_from_slice(&rgba[start..start + (crop_width * 4) as usize]);
    }
    out
}

fn flatten_rgba(rgba: &mut [u8], background: u32) {
    let bg = background.to_be_bytes();
    for pixel in rgba.chunks_exact_mut(4) {
        let alpha = pixel[3] as u32;
        for channel in 0..3 {
            pixel[channel] = ((pixel[channel] as u32 * alpha + bg[channel] as u32 * (255 - alpha)) / 255) as u8;
        }
        pixel[3] = 255;
    }
}

fn is_webp(input: &[u8]) -> bool {
    input.len() >= 12 && &input[0..4] == b"RIFF" && &input[8..12] == b"WEBP"
}

fn webp_loop_count(input: &[u8]) -> u32 {
    let mut offset = 12;
    while offset + 8 <= input.len() {
        let size = u32::from_le_bytes([input[offset + 4], input[offset + 5], input[offset + 6], input[offset + 7]]) as usize;
        if &input[offset..offset + 4] == b"ANIM" && offset + 14 <= input.len() {
            return u16::from_le_bytes([input[offset + 12], input[offset + 13]]) as u32;
        }
        offset += 8 + size + (size & 1);
    }
    0
}

#[cfg(feature = "webp")]
fn decode_webp(input: &[u8]) -> std::result::Result<(u32, u32, Vec<Frame>, gif::Repeat), String> {
    use webp_animation::Decoder;
    let decoder = Decoder::new(input).map_err(|e| format!("{e:?}"))?;
    let (width, height) = decoder.dimensions();
    let mut frames = Vec::new();
    let mut previous_end = 0i32;
    for frame in decoder.into_iter() {
        let end = frame.timestamp();
        frames.push(Frame { rgba: frame.data().to_vec(), delay_ms: (end - previous_end).max(0) as u32 });
        previous_end = end;
    }
    let repeat = match webp_loop_count(input) {
        0 => gif::Repeat::Infinite,
        count => gif::Repeat::Finite(count as u16),
    };
    Ok((width, height, frames, repeat))
}

fn decode_any(input: &[u8]) -> std::result::Result<(u32, u32, Vec<Frame>, gif::Repeat), String> {
    #[cfg(feature = "webp")]
    if is_webp(input) {
        return decode_webp(input);
    }
    decode(input)
}

#[napi]
pub fn pixel(input: Buffer, frame: u32, x: u32, y: u32) -> Result<Vec<u32>> {
    let (width, _height, frames, _repeat) = decode_any(&input).map_err(Error::from_reason)?;
    let selected = frames.get(frame as usize).ok_or_else(|| Error::from_reason("no such frame"))?;
    let start = ((y * width + x) * 4) as usize;
    Ok(selected.rgba[start..start + 4].iter().map(|value| *value as u32).collect())
}

#[napi]
pub fn alpha_stats(input: Buffer, frame: u32) -> Result<Vec<u32>> {
    let (_width, _height, frames, _repeat) = decode_any(&input).map_err(Error::from_reason)?;
    let selected = frames.get(frame as usize).ok_or_else(|| Error::from_reason("no such frame"))?;
    let (mut transparent, mut partial, mut opaque) = (0u32, 0u32, 0u32);
    for pixel in selected.rgba.chunks_exact(4) {
        match pixel[3] {
            0 => transparent += 1,
            255 => opaque += 1,
            _ => partial += 1,
        }
    }
    Ok(vec![transparent, partial, opaque])
}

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

#[napi]
pub fn inspect(input: Buffer) -> Result<Info> {
    if is_webp(&input) {
        return inspect_webp(&input).map_err(Error::from_reason);
    }
    inspect_gif(&input).map_err(Error::from_reason)
}

fn inspect_webp(input: &[u8]) -> std::result::Result<Info, String> {
    let (mut width, mut height, mut animated) = (0u32, 0u32, false);
    let (mut frames, mut duration_ms) = (0u32, 0u32);
    let mut offset = 12;
    while offset + 8 <= input.len() {
        let tag = &input[offset..offset + 4];
        let size = u32::from_le_bytes([input[offset + 4], input[offset + 5], input[offset + 6], input[offset + 7]]) as usize;
        let body = offset + 8;
        if tag == b"VP8X" && body + 10 <= input.len() {
            animated = input[body] & 0x02 != 0;
            width = 1 + u32::from_le_bytes([input[body + 4], input[body + 5], input[body + 6], 0]);
            height = 1 + u32::from_le_bytes([input[body + 7], input[body + 8], input[body + 9], 0]);
        }
        if tag == b"ANMF" && body + 16 <= input.len() {
            frames += 1;
            duration_ms += u32::from_le_bytes([input[body + 12], input[body + 13], input[body + 14], 0]);
        }
        offset = body + size + (size & 1);
    }
    if width == 0 {
        return Err("not an extended WebP".to_string());
    }
    Ok(Info { format: "webp".to_string(), width, height, frames: frames.max(1), animated, duration_ms, loop_count: webp_loop_count(input) })
}

fn inspect_gif(input: &[u8]) -> std::result::Result<Info, String> {
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::Indexed);
    let mut decoder = options.read_info(input).map_err(|e| e.to_string())?;
    let (width, height) = (decoder.width() as u32, decoder.height() as u32);
    let (mut frames, mut duration_ms) = (0u32, 0u32);
    while let Some(frame) = decoder.next_frame_info().map_err(|e| e.to_string())? {
        frames += 1;
        duration_ms += frame.delay as u32 * 10;
    }
    let loop_count = match decoder.repeat() {
        gif::Repeat::Infinite => 0,
        gif::Repeat::Finite(count) => count as u32,
    };
    Ok(Info { format: "gif".to_string(), width, height, frames, animated: frames > 1, duration_ms, loop_count })
}

fn decode(input: &[u8]) -> std::result::Result<(u32, u32, Vec<Frame>, gif::Repeat), String> {
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder = options.read_info(input).map_err(|e| e.to_string())?;
    let width = decoder.width() as u32;
    let height = decoder.height() as u32;
    let mut canvas = vec![0u8; (width * height * 4) as usize];
    let mut frames = Vec::new();
    while let Some(frame) = decoder.read_next_frame().map_err(|e| e.to_string())? {
        let previous = canvas.clone();
        for y in 0..frame.height as u32 {
            for x in 0..frame.width as u32 {
                let source = ((y * frame.width as u32 + x) * 4) as usize;
                if frame.buffer[source + 3] == 0 {
                    continue;
                }
                let target_x = x + frame.left as u32;
                let target_y = y + frame.top as u32;
                if target_x >= width || target_y >= height {
                    continue;
                }
                let target = ((target_y * width + target_x) * 4) as usize;
                canvas[target..target + 4].copy_from_slice(&frame.buffer[source..source + 4]);
            }
        }
        frames.push(Frame { rgba: canvas.clone(), delay_ms: frame.delay as u32 * 10 });
        match frame.dispose {
            gif::DisposalMethod::Background => canvas.iter_mut().for_each(|value| *value = 0),
            gif::DisposalMethod::Previous => canvas = previous,
            _ => {}
        }
    }
    Ok((width, height, frames, decoder.repeat()))
}

fn resize(frame: Frame, width: u32, height: u32, target_width: u32, target_height: u32) -> std::result::Result<Frame, String> {
    let source = Image::from_vec_u8(width, height, frame.rgba, PixelType::U8x4).map_err(|e| e.to_string())?;
    let mut target = Image::new(target_width, target_height, PixelType::U8x4);
    Resizer::new().resize(&source, &mut target, None).map_err(|e| e.to_string())?;
    Ok(Frame { rgba: target.into_vec(), delay_ms: frame.delay_ms })
}

fn encode(frames: &[Frame], options: &Options, repeat: gif::Repeat) -> std::result::Result<Vec<u8>, String> {
    #[cfg(feature = "webp")]
    if options.webp {
        return encode_webp(frames, options, repeat);
    }
    encode_gif(frames, options, repeat)
}

fn encode_gif(frames: &[Frame], options: &Options, repeat: gif::Repeat) -> std::result::Result<Vec<u8>, String> {
    let mut output = Vec::new();
    {
        let mut encoder = gif::Encoder::new(&mut output, options.width as u16, options.height as u16, &[]).map_err(|e| e.to_string())?;
        encoder.set_repeat(repeat).map_err(|e| e.to_string())?;
        for frame in frames {
            let mut rgba = frame.rgba.clone();
            let mut gif_frame = gif::Frame::from_rgba_speed(options.width as u16, options.height as u16, &mut rgba, 10);
            gif_frame.delay = (frame.delay_ms / 10) as u16;
            encoder.write_frame(&gif_frame).map_err(|e| e.to_string())?;
        }
    }
    Ok(output)
}

#[cfg(feature = "webp")]
fn encode_webp(frames: &[Frame], options: &Options, repeat: gif::Repeat) -> std::result::Result<Vec<u8>, String> {
    use webp_animation::{Encoder, EncoderOptions, EncodingConfig, EncodingType, LossyEncodingConfig};
    let config = EncodingConfig {
        quality: options.quality as f32,
        encoding_type: EncodingType::Lossy(LossyEncodingConfig::default()),
        ..Default::default()
    };
    let mut encoder = Encoder::new_with_options(
        (options.width, options.height),
        EncoderOptions {
            anim_params: webp_animation::AnimParams {
                loop_count: match repeat {
                    gif::Repeat::Infinite => 0,
                    gif::Repeat::Finite(count) => count as i32,
                },
            },
            encoding_config: Some(config),
            ..Default::default()
        },
    )
    .map_err(|e| format!("{e:?}"))?;
    let mut timestamp = 0i32;
    for frame in frames {
        encoder.add_frame(&frame.rgba, timestamp).map_err(|e| format!("{e:?}"))?;
        timestamp += frame.delay_ms as i32;
    }
    let data = encoder.finalize(timestamp).map_err(|e| format!("{e:?}"))?;
    Ok(data.to_vec())
}

#[cfg(feature = "pad")]
#[napi(object)]
pub struct PadOptions {
    pub width: u32,
    pub height: u32,
    pub background: u32,
    pub anchor_x: f64,
    pub anchor_y: f64,
}

#[cfg(feature = "pad")]
fn pad_rgba(rgba: &[u8], width: u32, height: u32, options: &PadOptions) -> Vec<u8> {
    let bg = options.background.to_be_bytes();
    let mut out = Vec::with_capacity((options.width * options.height * 4) as usize);
    for _ in 0..options.width * options.height {
        out.extend_from_slice(&bg);
    }
    let offset_x = ((options.width.saturating_sub(width)) as f64 * options.anchor_x).round() as u32;
    let offset_y = ((options.height.saturating_sub(height)) as f64 * options.anchor_y).round() as u32;
    for y in 0..height.min(options.height) {
        for x in 0..width.min(options.width) {
            let source = ((y * width + x) * 4) as usize;
            let target = (((y + offset_y) * options.width + x + offset_x) * 4) as usize;
            let alpha = rgba[source + 3] as u32;
            for channel in 0..3 {
                out[target + channel] = ((rgba[source + channel] as u32 * alpha
                    + out[target + channel] as u32 * (255 - alpha))
                    / 255) as u8;
            }
            out[target + 3] = (alpha + out[target + 3] as u32 * (255 - alpha) / 255) as u8;
        }
    }
    out
}

#[cfg(feature = "padwebp")]
#[napi]
pub fn pad(input: Buffer, options: PadOptions) -> Result<Buffer> {
    use libwebp_sys::*;
    unsafe {
        let mut width = 0;
        let mut height = 0;
        let decoded = WebPDecodeRGBA(input.as_ptr(), input.len(), &mut width, &mut height);
        if decoded.is_null() {
            return Err(Error::from_reason("decode failed"));
        }
        let rgba = std::slice::from_raw_parts(decoded, (width * height * 4) as usize).to_vec();
        WebPFree(decoded as *mut _);
        let out = pad_rgba(&rgba, width as u32, height as u32, &options);
        let mut encoded: *mut u8 = std::ptr::null_mut();
        let size = WebPEncodeLosslessRGBA(
            out.as_ptr(),
            options.width as i32,
            options.height as i32,
            (options.width * 4) as i32,
            &mut encoded,
        );
        if size == 0 {
            return Err(Error::from_reason("encode failed"));
        }
        let bytes = std::slice::from_raw_parts(encoded, size).to_vec();
        WebPFree(encoded as *mut _);
        Ok(bytes.into())
    }
}

#[cfg(feature = "padwebp")]
#[napi(object)]
pub struct CropOptions {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[cfg(feature = "padwebp")]
#[napi]
pub fn crop(input: Buffer, options: CropOptions) -> Result<Buffer> {
    use libwebp_sys::*;
    unsafe {
        let mut width = 0;
        let mut height = 0;
        let decoded = WebPDecodeRGBA(input.as_ptr(), input.len(), &mut width, &mut height);
        if decoded.is_null() {
            return Err(Error::from_reason("decode failed"));
        }
        let rgba = std::slice::from_raw_parts(decoded, (width * height * 4) as usize).to_vec();
        WebPFree(decoded as *mut _);
        if options.width == 0 || options.height == 0 || options.x + options.width > width as u32 || options.y + options.height > height as u32 {
            return Err(Error::from_reason("crop rectangle outside the image"));
        }
        let out = crop_rgba(&rgba, width as u32, options.x, options.y, options.width, options.height);
        let mut encoded: *mut u8 = std::ptr::null_mut();
        let size = WebPEncodeLosslessRGBA(out.as_ptr(), options.width as i32, options.height as i32, (options.width * 4) as i32, &mut encoded);
        if size == 0 {
            return Err(Error::from_reason("encode failed"));
        }
        let bytes = std::slice::from_raw_parts(encoded, size).to_vec();
        WebPFree(encoded as *mut _);
        Ok(bytes.into())
    }
}
