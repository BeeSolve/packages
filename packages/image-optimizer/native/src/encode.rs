use crate::ops::is_opaque;

pub struct OutFrame {
    pub rgba: Vec<u8>,
    pub delay_ms: u32,
}

pub fn encode_gif(
    frames: &[OutFrame],
    width: u32,
    height: u32,
    loop_count: u32,
) -> Result<Vec<u8>, String> {
    let mut output = Vec::new();
    let opaque = frames.iter().all(|frame| is_opaque(&frame.rgba));
    {
        let mut encoder = gif::Encoder::new(&mut output, width as u16, height as u16, &[])
            .map_err(|error| error.to_string())?;
        encoder
            .set_repeat(if loop_count == 0 {
                gif::Repeat::Infinite
            } else {
                gif::Repeat::Finite(loop_count as u16)
            })
            .map_err(|error| error.to_string())?;
        for (index, frame) in frames.iter().enumerate() {
            let delay = ((frame.delay_ms + 5) / 10) as u16;
            let previous = if opaque && index > 0 { Some(&frames[index - 1].rgba) } else { None };
            let gif_frame = match previous {
                Some(previous) => difference_frame(frame, previous, width, height, delay),
                None => full_frame(frame, width, height, delay, opaque),
            };
            encoder.write_frame(&gif_frame).map_err(|error| error.to_string())?;
        }
    }
    Ok(output)
}

fn full_frame(
    frame: &OutFrame,
    width: u32,
    height: u32,
    delay: u16,
    opaque: bool,
) -> gif::Frame<'static> {
    let mut rgba = frame.rgba.clone();
    let mut gif_frame = gif::Frame::from_rgba_speed(width as u16, height as u16, &mut rgba, 10);
    gif_frame.delay = delay;
    gif_frame.dispose =
        if opaque { gif::DisposalMethod::Keep } else { gif::DisposalMethod::Background };
    gif_frame
}

fn difference_frame(
    frame: &OutFrame,
    previous: &[u8],
    width: u32,
    height: u32,
    delay: u16,
) -> gif::Frame<'static> {
    let (width, height) = (width as usize, height as usize);
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (width, height, 0usize, 0usize);
    let mut changed = false;
    for y in 0..height {
        for x in 0..width {
            let at = (y * width + x) * 4;
            if frame.rgba[at..at + 4] != previous[at..at + 4] {
                changed = true;
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
            }
        }
    }
    if !changed {
        let mut pixel = [0u8, 0, 0, 0];
        let mut gif_frame = gif::Frame::from_rgba_speed(1, 1, &mut pixel, 30);
        gif_frame.delay = delay;
        return gif_frame;
    }
    let (rect_width, rect_height) = (max_x - min_x + 1, max_y - min_y + 1);
    let mut rgba = Vec::with_capacity(rect_width * rect_height * 4);
    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let at = (y * width + x) * 4;
            if frame.rgba[at..at + 4] == previous[at..at + 4] {
                rgba.extend_from_slice(&[0, 0, 0, 0]);
            } else {
                rgba.extend_from_slice(&frame.rgba[at..at + 4]);
            }
        }
    }
    let mut gif_frame =
        gif::Frame::from_rgba_speed(rect_width as u16, rect_height as u16, &mut rgba, 10);
    gif_frame.left = min_x as u16;
    gif_frame.top = min_y as u16;
    gif_frame.delay = delay;
    gif_frame.dispose = gif::DisposalMethod::Keep;
    gif_frame
}

pub fn encode_webp_animation(
    frames: &[OutFrame],
    width: u32,
    height: u32,
    loop_count: u32,
    quality: u8,
) -> Result<Vec<u8>, String> {
    use webp_animation::{
        AnimParams, Encoder, EncoderOptions, EncodingConfig, EncodingType, LossyEncodingConfig,
    };
    let config = EncodingConfig {
        quality: quality as f32,
        encoding_type: EncodingType::Lossy(LossyEncodingConfig::default()),
        ..Default::default()
    };
    let mut encoder = Encoder::new_with_options(
        (width, height),
        EncoderOptions {
            anim_params: AnimParams { loop_count: loop_count as i32 },
            encoding_config: Some(config),
            ..Default::default()
        },
    )
    .map_err(|error| format!("ERR_ENCODE: {error:?}"))?;
    let mut timestamp = 0i32;
    for frame in frames {
        encoder
            .add_frame(&frame.rgba, timestamp)
            .map_err(|error| format!("ERR_ENCODE: {error:?}"))?;
        timestamp += frame.delay_ms as i32;
    }
    let data = encoder.finalize(timestamp).map_err(|error| format!("ERR_ENCODE: {error:?}"))?;
    Ok(data.to_vec())
}

/// Stills travel between Bun and this module as uncompressed PNG (stored deflate blocks, no
/// filter): the bytes never leave the process, and any compression costs more time than the
/// copy it saves (ADR-025).
pub fn encode_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::NoCompression);
        let mut writer =
            encoder.write_header().map_err(|error| format!("ERR_ENCODE: {error}"))?;
        writer.write_image_data(rgba).map_err(|error| format!("ERR_ENCODE: {error}"))?;
    }
    Ok(out)
}

pub fn decode_png(input: &[u8]) -> Result<(Vec<u8>, u32, u32), String> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(input));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|error| format!("ERR_DECODE: {error}"))?;
    let (width, height) = (reader.info().width, reader.info().height);
    crate::ops::check_dimensions(width, height)?;
    let size = reader
        .output_buffer_size()
        .ok_or_else(|| "ERR_LIMIT: the PNG is too large".to_string())?;
    let mut buffer = vec![0u8; size];
    let frame = reader.next_frame(&mut buffer).map_err(|error| format!("ERR_DECODE: {error}"))?;
    let samples = &buffer[..frame.buffer_size()];
    let rgba = match frame.color_type {
        png::ColorType::Rgba => samples.to_vec(),
        png::ColorType::Rgb => samples
            .chunks_exact(3)
            .flat_map(|pixel| [pixel[0], pixel[1], pixel[2], 255])
            .collect(),
        png::ColorType::Grayscale => {
            samples.iter().flat_map(|gray| [*gray, *gray, *gray, 255]).collect()
        }
        png::ColorType::GrayscaleAlpha => samples
            .chunks_exact(2)
            .flat_map(|pixel| [pixel[0], pixel[0], pixel[0], pixel[1]])
            .collect(),
        png::ColorType::Indexed => return Err("ERR_DECODE: unexpected indexed PNG".to_string()),
    };
    Ok((rgba, width, height))
}
