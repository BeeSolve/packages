use libwebp_sys as webp;
use std::ffi::c_void;

pub struct WebpStillOptions {
    pub quality: f32,
    pub partition_limit: i32,
}

struct Pixels {
    data: Vec<u8>,
    channels: usize,
    width: u32,
    height: u32,
}

/// Encodes a still PNG (stored or compressed) as lossy WebP with libwebp, keeping an alpha
/// channel when the PNG has one. `partition_limit` is libwebp's `partition_limit` (0 to 100): it
/// lowers the budget for intra 4x4 mode bits up front, so that very large images do not run
/// the encoder pass again and again until the 512 KB mode partition fits (ADR-026).
pub fn encode_webp_still(input: &[u8], options: &WebpStillOptions) -> Result<Vec<u8>, String> {
    let pixels = decode(input)?;
    let mut config = new_config(options)?;
    unsafe { encode(&mut config, &pixels) }
}

fn decode(input: &[u8]) -> Result<Pixels, String> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(input));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|error| format!("ERR_DECODE: {error}"))?;
    let (width, height) = (reader.info().width, reader.info().height);
    crate::ops::check_dimensions(width, height)?;
    if width > webp::WEBP_MAX_DIMENSION as u32 || height > webp::WEBP_MAX_DIMENSION as u32 {
        return Err(format!("ERR_LIMIT: {width}x{height} is too large for WebP"));
    }
    let size = reader
        .output_buffer_size()
        .ok_or_else(|| "ERR_LIMIT: the PNG is too large".to_string())?;
    let mut data = vec![0u8; size];
    let frame = reader.next_frame(&mut data).map_err(|error| format!("ERR_DECODE: {error}"))?;
    data.truncate(frame.buffer_size());
    match frame.color_type {
        png::ColorType::Rgba => Ok(Pixels { data, channels: 4, width, height }),
        png::ColorType::Rgb => Ok(Pixels { data, channels: 3, width, height }),
        png::ColorType::Grayscale => Ok(Pixels {
            data: data.iter().flat_map(|gray| [*gray, *gray, *gray]).collect(),
            channels: 3,
            width,
            height,
        }),
        png::ColorType::GrayscaleAlpha => Ok(Pixels {
            data: data
                .chunks_exact(2)
                .flat_map(|pixel| [pixel[0], pixel[0], pixel[0], pixel[1]])
                .collect(),
            channels: 4,
            width,
            height,
        }),
        png::ColorType::Indexed => Err("ERR_DECODE: unexpected indexed PNG".to_string()),
    }
}

fn new_config(options: &WebpStillOptions) -> Result<webp::WebPConfig, String> {
    unsafe {
        let mut config: webp::WebPConfig = std::mem::zeroed();
        if webp::WebPConfigInit(&mut config) == 0 {
            return Err("ERR_INTERNAL: libwebp version mismatch".to_string());
        }
        config.quality = options.quality;
        config.partition_limit = options.partition_limit;
        if webp::WebPValidateConfig(&config) == 0 {
            return Err("ERR_INVALID: invalid WebP encoder settings".to_string());
        }
        Ok(config)
    }
}

struct Output {
    writer: webp::WebPMemoryWriter,
}

impl Drop for Output {
    fn drop(&mut self) {
        unsafe { webp::WebPMemoryWriterClear(&mut self.writer) }
    }
}

struct Picture {
    picture: webp::WebPPicture,
}

impl Drop for Picture {
    fn drop(&mut self) {
        unsafe { webp::WebPPictureFree(&mut self.picture) }
    }
}

extern "C" fn write_memory(
    data: *const u8,
    size: usize,
    picture: *const webp::WebPPicture,
) -> i32 {
    unsafe { webp::WebPMemoryWrite(data, size, picture) }
}

unsafe fn encode(config: &mut webp::WebPConfig, pixels: &Pixels) -> Result<Vec<u8>, String> {
    let mut holder = Picture { picture: std::mem::zeroed() };
    if webp::WebPPictureInitInternal(&mut holder.picture, webp::WEBP_ENCODER_ABI_VERSION) == 0 {
        return Err("ERR_INTERNAL: libwebp version mismatch".to_string());
    }
    holder.picture.use_argb = 1;
    holder.picture.width = pixels.width as i32;
    holder.picture.height = pixels.height as i32;
    let stride = (pixels.width as usize * pixels.channels) as i32;
    let imported = if pixels.channels == 4 {
        webp::WebPPictureImportRGBA(&mut holder.picture, pixels.data.as_ptr(), stride)
    } else {
        webp::WebPPictureImportRGB(&mut holder.picture, pixels.data.as_ptr(), stride)
    };
    if imported == 0 {
        return Err("ERR_ENCODE: libwebp could not import the pixels".to_string());
    }
    if webp::WebPPictureARGBToYUVA(&mut holder.picture, 0) == 0 {
        return Err("ERR_ENCODE: libwebp could not convert the pixels".to_string());
    }

    let mut output = Output { writer: std::mem::zeroed() };
    webp::WebPMemoryWriterInit(&mut output.writer);
    holder.picture.writer = Some(write_memory);
    holder.picture.custom_ptr = &mut output.writer as *mut _ as *mut c_void;
    if webp::WebPEncode(config, &mut holder.picture) == 0 {
        return Err(format!(
            "ERR_ENCODE: libwebp failed with error code {}",
            holder.picture.error_code as i32
        ));
    }
    Ok(std::slice::from_raw_parts(output.writer.mem, output.writer.size).to_vec())
}
