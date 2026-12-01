pub struct Info {
    pub format: &'static str,
    pub width: u32,
    pub height: u32,
    pub frames: u32,
    pub animated: bool,
    pub duration_ms: u32,
    pub loop_count: u32,
}

pub fn is_webp(input: &[u8]) -> bool {
    input.len() >= 12 && &input[0..4] == b"RIFF" && &input[8..12] == b"WEBP"
}

pub fn is_gif(input: &[u8]) -> bool {
    input.len() >= 6 && (&input[0..6] == b"GIF87a" || &input[0..6] == b"GIF89a")
}

/// Reads only headers, never pixel data.
pub fn inspect(input: &[u8]) -> Result<Info, String> {
    if is_webp(input) {
        return inspect_webp(input);
    }
    if is_gif(input) {
        return inspect_gif(input);
    }
    Err("ERR_FORMAT: not a GIF or WebP image".to_string())
}

fn chunk_size(input: &[u8], offset: usize) -> usize {
    u32::from_le_bytes([input[offset + 4], input[offset + 5], input[offset + 6], input[offset + 7]])
        as usize
}

fn webp_loop_count(input: &[u8]) -> u32 {
    let mut offset = 12;
    while offset + 8 <= input.len() {
        let size = chunk_size(input, offset);
        if &input[offset..offset + 4] == b"ANIM" && offset + 14 <= input.len() {
            return u16::from_le_bytes([input[offset + 12], input[offset + 13]]) as u32;
        }
        offset = offset.saturating_add(8 + size + (size & 1));
    }
    0
}

fn inspect_webp(input: &[u8]) -> Result<Info, String> {
    let (mut width, mut height, mut animated) = (0u32, 0u32, false);
    let (mut frames, mut duration_ms) = (0u32, 0u32);
    let mut offset = 12;
    while offset + 8 <= input.len() {
        let tag = &input[offset..offset + 4];
        let size = chunk_size(input, offset);
        let body = offset + 8;
        if tag == b"VP8X" && body + 10 <= input.len() {
            animated = input[body] & 0x02 != 0;
            width = 1 + u32::from_le_bytes([input[body + 4], input[body + 5], input[body + 6], 0]);
            height = 1 + u32::from_le_bytes([input[body + 7], input[body + 8], input[body + 9], 0]);
        }
        if tag == b"ANMF" && body + 16 <= input.len() {
            frames += 1;
            duration_ms =
                duration_ms.saturating_add(u32::from_le_bytes([input[body + 12], input[body + 13], input[body + 14], 0]));
        }
        offset = offset.saturating_add(8 + size + (size & 1));
    }
    if width == 0 {
        return Err("ERR_FORMAT: WebP without a VP8X header".to_string());
    }
    Ok(Info {
        format: "webp",
        width,
        height,
        frames: frames.max(1),
        animated,
        duration_ms,
        loop_count: webp_loop_count(input),
    })
}

fn inspect_gif(input: &[u8]) -> Result<Info, String> {
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::Indexed);
    let mut decoder = options.read_info(input).map_err(|error| format!("ERR_DECODE: {error}"))?;
    let (width, height) = (decoder.width() as u32, decoder.height() as u32);
    let (mut frames, mut duration_ms) = (0u32, 0u32);
    while let Some(frame) =
        decoder.next_frame_info().map_err(|error| format!("ERR_DECODE: {error}"))?
    {
        frames += 1;
        duration_ms = duration_ms.saturating_add(frame.delay as u32 * 10);
    }
    let loop_count = match decoder.repeat() {
        gif::Repeat::Infinite => 0,
        gif::Repeat::Finite(count) => count as u32,
    };
    Ok(Info { format: "gif", width, height, frames, animated: frames > 1, duration_ms, loop_count })
}

pub enum Next {
    Continue,
    Stop,
}

/// Calls `visit` with the fully composited canvas and the delay in milliseconds of every frame.
pub fn decode_frames(
    input: &[u8],
    info: &Info,
    mut visit: impl FnMut(&[u8], u32) -> Result<Next, String>,
) -> Result<(), String> {
    if info.format == "webp" {
        return decode_webp_frames(input, &mut visit);
    }
    decode_gif_frames(input, info, &mut visit)
}

fn decode_webp_frames(
    input: &[u8],
    visit: &mut impl FnMut(&[u8], u32) -> Result<Next, String>,
) -> Result<(), String> {
    let decoder =
        webp_animation::Decoder::new(input).map_err(|error| format!("ERR_DECODE: {error:?}"))?;
    let mut previous_end = 0i32;
    for frame in decoder.into_iter() {
        let end = frame.timestamp();
        let delay = (end - previous_end).max(0) as u32;
        previous_end = end;
        if let Next::Stop = visit(frame.data(), delay)? {
            break;
        }
    }
    Ok(())
}

fn decode_gif_frames(
    input: &[u8],
    info: &Info,
    visit: &mut impl FnMut(&[u8], u32) -> Result<Next, String>,
) -> Result<(), String> {
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder = options.read_info(input).map_err(|error| format!("ERR_DECODE: {error}"))?;
    let (width, height) = (info.width as usize, info.height as usize);
    let mut canvas = vec![0u8; width * height * 4];
    let mut saved: Option<Vec<u8>> = None;
    let mut pending: Option<(gif::DisposalMethod, usize, usize, usize, usize)> = None;

    while let Some(frame) =
        decoder.read_next_frame().map_err(|error| format!("ERR_DECODE: {error}"))?
    {
        if let Some((method, left, top, frame_width, frame_height)) = pending.take() {
            match method {
                gif::DisposalMethod::Background => {
                    clear_rect(&mut canvas, width, height, (left, top, frame_width, frame_height))
                }
                gif::DisposalMethod::Previous => {
                    if let Some(previous) = saved.take() {
                        canvas = previous;
                    }
                }
                _ => {}
            }
        }
        if frame.dispose == gif::DisposalMethod::Previous {
            saved = Some(canvas.clone());
        }
        let (left, top) = (frame.left as usize, frame.top as usize);
        let (frame_width, frame_height) = (frame.width as usize, frame.height as usize);
        for y in 0..frame_height {
            let target_y = top + y;
            if target_y >= height {
                break;
            }
            for x in 0..frame_width {
                let target_x = left + x;
                if target_x >= width {
                    break;
                }
                let from = (y * frame_width + x) * 4;
                if frame.buffer[from + 3] == 0 {
                    continue;
                }
                let to = (target_y * width + target_x) * 4;
                canvas[to..to + 4].copy_from_slice(&frame.buffer[from..from + 4]);
            }
        }
        let delay = frame.delay as u32 * 10;
        pending = Some((frame.dispose, left, top, frame_width, frame_height));
        if let Next::Stop = visit(&canvas, delay)? {
            break;
        }
    }
    Ok(())
}

fn clear_rect(canvas: &mut [u8], width: usize, height: usize, rect: (usize, usize, usize, usize)) {
    let (left, top, rect_width, rect_height) = rect;
    for y in top..(top + rect_height).min(height) {
        let start = (y * width + left) * 4;
        let end = (y * width + (left + rect_width).min(width)) * 4;
        canvas[start..end].fill(0);
    }
}
