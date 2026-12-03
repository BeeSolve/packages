use fast_image_resize::images::Image as ResizeImage;
use fast_image_resize::{MulDiv, PixelType, Resizer};

pub const MAX_EDGE: u32 = 16_383;
pub const MAX_CANVAS_PIXELS: u64 = 100_000_000;

pub struct Pixels {
    pub rgba: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone)]
pub struct Rect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone)]
pub struct Pad {
    pub width: u32,
    pub height: u32,
    pub anchor_x: f64,
    pub anchor_y: f64,
}

#[derive(Clone, Default)]
pub struct Steps {
    pub rotate: u32,
    pub flip: Option<String>,
    pub resize: Option<(u32, u32)>,
    pub crop: Option<Rect>,
    pub entropy: bool,
    pub pad: Option<Pad>,
    pub background: Option<u32>,
}

pub fn check_dimensions(width: u32, height: u32) -> Result<(), String> {
    if width == 0 || height == 0 || width > MAX_EDGE || height > MAX_EDGE {
        return Err(format!("ERR_INVALID: dimensions {width}x{height} are out of range"));
    }
    if (width as u64) * (height as u64) > MAX_CANVAS_PIXELS {
        return Err(format!("ERR_LIMIT: {width}x{height} has too many pixels"));
    }
    Ok(())
}

/// Dimensions of the image after every step, without touching pixels.
pub fn output_dimensions(steps: &Steps, width: u32, height: u32) -> Result<(u32, u32), String> {
    validate_steps(steps)?;
    let (mut current_width, mut current_height) = (width, height);
    if steps.rotate == 90 || steps.rotate == 270 {
        std::mem::swap(&mut current_width, &mut current_height);
    }
    if let Some((resize_width, resize_height)) = steps.resize {
        check_dimensions(resize_width, resize_height)?;
        current_width = resize_width;
        current_height = resize_height;
    }
    if let Some(crop) = &steps.crop {
        if crop.width == 0
            || crop.height == 0
            || crop.x as u64 + crop.width as u64 > current_width as u64
            || crop.y as u64 + crop.height as u64 > current_height as u64
        {
            return Err("ERR_INVALID: crop rectangle is outside the image".to_string());
        }
        current_width = crop.width;
        current_height = crop.height;
    }
    if let Some(pad) = &steps.pad {
        if pad.width < current_width || pad.height < current_height {
            return Err("ERR_INVALID: pad canvas is smaller than the image".to_string());
        }
        current_width = pad.width;
        current_height = pad.height;
    }
    check_dimensions(current_width, current_height)?;
    Ok((current_width, current_height))
}

fn validate_steps(steps: &Steps) -> Result<(), String> {
    if !matches!(steps.rotate, 0 | 90 | 180 | 270) {
        return Err("ERR_INVALID: rotate must be 0, 90, 180 or 270".to_string());
    }
    if let Some(flip) = &steps.flip {
        if flip != "h" && flip != "v" && flip != "hv" {
            return Err("ERR_INVALID: flip must be h, v or hv".to_string());
        }
    }
    if let Some(pad) = &steps.pad {
        if !(0.0..=1.0).contains(&pad.anchor_x) || !(0.0..=1.0).contains(&pad.anchor_y) {
            return Err("ERR_INVALID: pad anchors must be between 0 and 1".to_string());
        }
    }
    Ok(())
}

pub fn apply(steps: &Steps, source: &[u8], width: u32, height: u32) -> Result<Pixels, String> {
    let mut current = Pixels { rgba: source.to_vec(), width, height };
    if steps.rotate != 0 {
        current = rotate(current, steps.rotate);
    }
    if let Some(flip) = &steps.flip {
        flip_in_place(&mut current, flip);
    }
    if let Some((resize_width, resize_height)) = steps.resize {
        if resize_width != current.width || resize_height != current.height {
            current = resize(current, resize_width, resize_height)?;
        }
    }
    if let Some(crop) = &steps.crop {
        let placed = if steps.entropy { entropy_crop(&current, crop) } else { crop.clone() };
        current = crop_pixels(&current, &placed);
    }
    let background = steps.background.map(|value| value.to_be_bytes());
    if let Some(pad) = &steps.pad {
        current = pad_pixels(&current, pad, background.unwrap_or([0, 0, 0, 0]));
    }
    if let Some(background) = background {
        flatten(&mut current.rgba, background);
    }
    Ok(current)
}

pub fn rotate(source: Pixels, degrees: u32) -> Pixels {
    let (width, height) = (source.width as usize, source.height as usize);
    let mut out = vec![0u8; source.rgba.len()];
    let (out_width, out_height) = if degrees == 180 { (width, height) } else { (height, width) };
    for y in 0..height {
        for x in 0..width {
            let (target_x, target_y) = match degrees {
                90 => (height - 1 - y, x),
                180 => (width - 1 - x, height - 1 - y),
                _ => (y, width - 1 - x),
            };
            let from = (y * width + x) * 4;
            let to = (target_y * out_width + target_x) * 4;
            out[to..to + 4].copy_from_slice(&source.rgba[from..from + 4]);
        }
    }
    Pixels { rgba: out, width: out_width as u32, height: out_height as u32 }
}

fn flip_in_place(pixels: &mut Pixels, flip: &str) {
    let (width, height) = (pixels.width as usize, pixels.height as usize);
    if flip == "h" || flip == "hv" {
        for row in pixels.rgba.chunks_exact_mut(width * 4) {
            for x in 0..width / 2 {
                for channel in 0..4 {
                    row.swap(x * 4 + channel, (width - 1 - x) * 4 + channel);
                }
            }
        }
    }
    if flip == "v" || flip == "hv" {
        let stride = width * 4;
        for y in 0..height / 2 {
            let (top, bottom) = pixels.rgba.split_at_mut((height - 1 - y) * stride);
            top[y * stride..(y + 1) * stride].swap_with_slice(&mut bottom[..stride]);
        }
    }
}

fn resize(source: Pixels, width: u32, height: u32) -> Result<Pixels, String> {
    let mut image = ResizeImage::from_vec_u8(source.width, source.height, source.rgba, PixelType::U8x4)
        .map_err(|error| error.to_string())?;
    let mul_div = MulDiv::default();
    mul_div.multiply_alpha_inplace(&mut image).map_err(|error| error.to_string())?;
    let mut target = ResizeImage::new(width, height, PixelType::U8x4);
    Resizer::new().resize(&image, &mut target, None).map_err(|error| error.to_string())?;
    mul_div.divide_alpha_inplace(&mut target).map_err(|error| error.to_string())?;
    Ok(Pixels { rgba: target.into_vec(), width, height })
}

fn crop_pixels(source: &Pixels, rect: &Rect) -> Pixels {
    let mut out = Vec::with_capacity(rect.width as usize * rect.height as usize * 4);
    for row in rect.y..rect.y + rect.height {
        let start = (row as usize * source.width as usize + rect.x as usize) * 4;
        out.extend_from_slice(&source.rgba[start..start + rect.width as usize * 4]);
    }
    Pixels { rgba: out, width: rect.width, height: rect.height }
}

fn pad_pixels(source: &Pixels, pad: &Pad, background: [u8; 4]) -> Pixels {
    let mut out = Vec::with_capacity(pad.width as usize * pad.height as usize * 4);
    for _ in 0..pad.width as usize * pad.height as usize {
        out.extend_from_slice(&background);
    }
    let offset_x = ((pad.width - source.width) as f64 * pad.anchor_x).round() as usize;
    let offset_y = ((pad.height - source.height) as f64 * pad.anchor_y).round() as usize;
    for y in 0..source.height as usize {
        for x in 0..source.width as usize {
            let from = (y * source.width as usize + x) * 4;
            let to = ((y + offset_y) * pad.width as usize + x + offset_x) * 4;
            let blended = over(
                [source.rgba[from], source.rgba[from + 1], source.rgba[from + 2], source.rgba[from + 3]],
                [out[to], out[to + 1], out[to + 2], out[to + 3]],
            );
            out[to..to + 4].copy_from_slice(&blended);
        }
    }
    Pixels { rgba: out, width: pad.width, height: pad.height }
}

fn flatten(rgba: &mut [u8], background: [u8; 4]) {
    for pixel in rgba.chunks_exact_mut(4) {
        if pixel[3] == 255 {
            continue;
        }
        let blended = over([pixel[0], pixel[1], pixel[2], pixel[3]], background);
        pixel.copy_from_slice(&blended);
    }
}

fn over(source: [u8; 4], destination: [u8; 4]) -> [u8; 4] {
    let source_alpha = source[3] as u32;
    if source_alpha == 255 {
        return source;
    }
    if source_alpha == 0 {
        return destination;
    }
    let destination_alpha = destination[3] as u32;
    let weighted_destination = destination_alpha * (255 - source_alpha) / 255;
    let alpha = source_alpha + weighted_destination;
    if alpha == 0 {
        return [0, 0, 0, 0];
    }
    let mut out = [0u8; 4];
    for channel in 0..3 {
        out[channel] = ((source[channel] as u32 * source_alpha
            + destination[channel] as u32 * weighted_destination)
            / alpha) as u8;
    }
    out[3] = alpha as u8;
    out
}

const ENTROPY_GRID: usize = 16;
const ENTROPY_MAX_SAMPLES: u64 = 1_000_000;

/// Detail centre of the image as fractions of its width and height. The image is split into a
/// grid, each cell is scored by its mean luma gradient (edge density), and the result is the
/// centroid of the cell centres weighted by the squared score. A flat image gives (0.5, 0.5).
pub fn entropy_focal_point(rgba: &[u8], width: u32, height: u32) -> (f64, f64) {
    let (width, height) = (width as usize, height as usize);
    let cells_x = ENTROPY_GRID.min(width);
    let cells_y = ENTROPY_GRID.min(height);
    let step = (((width * height) as f64 / ENTROPY_MAX_SAMPLES as f64).sqrt().ceil() as usize).max(1);
    let luma = |x: usize, y: usize| {
        let at = (y * width + x) * 4;
        77 * rgba[at] as i32 + 150 * rgba[at + 1] as i32 + 29 * rgba[at + 2] as i32
    };
    let mut sums = vec![0u64; cells_x * cells_y];
    let mut counts = vec![0u64; cells_x * cells_y];
    for y in (0..height).step_by(step) {
        let cell_row = y * cells_y / height * cells_x;
        for x in (0..width).step_by(step) {
            let here = luma(x, y);
            let right = if x + step < width { luma(x + step, y) } else { here };
            let below = if y + step < height { luma(x, y + step) } else { here };
            let cell = cell_row + x * cells_x / width;
            sums[cell] += ((here - right).abs() + (here - below).abs()) as u64;
            counts[cell] += 1;
        }
    }
    let (mut total, mut weighted_x, mut weighted_y) = (0.0, 0.0, 0.0);
    for cell in 0..sums.len() {
        if counts[cell] == 0 {
            continue;
        }
        let score = sums[cell] as f64 / counts[cell] as f64;
        let weight = score * score;
        total += weight;
        weighted_x += weight * ((cell % cells_x) as f64 + 0.5) / cells_x as f64;
        weighted_y += weight * ((cell / cells_x) as f64 + 0.5) / cells_y as f64;
    }
    if total == 0.0 {
        return (0.5, 0.5);
    }
    (weighted_x / total, weighted_y / total)
}

fn entropy_crop(source: &Pixels, window: &Rect) -> Rect {
    let (point_x, point_y) = entropy_focal_point(&source.rgba, source.width, source.height);
    Rect {
        x: window_offset(point_x, source.width, window.width),
        y: window_offset(point_y, source.height, window.height),
        width: window.width,
        height: window.height,
    }
}

fn window_offset(point: f64, size: u32, window: u32) -> u32 {
    let free = size.saturating_sub(window) as f64;
    (point * size as f64 - window as f64 / 2.0).clamp(0.0, free).round() as u32
}

pub fn is_opaque(rgba: &[u8]) -> bool {
    rgba.chunks_exact(4).all(|pixel| pixel[3] == 255)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image_with_detail(width: u32, height: u32, detail: Rect) -> Vec<u8> {
        let mut rgba = vec![128u8; (width * height * 4) as usize];
        for y in 0..height {
            for x in 0..width {
                let at = ((y * width + x) * 4) as usize;
                rgba[at + 3] = 255;
                let inside = x >= detail.x
                    && x < detail.x + detail.width
                    && y >= detail.y
                    && y < detail.y + detail.height;
                if inside && (x + y) % 2 == 0 {
                    rgba[at..at + 3].copy_from_slice(&[0, 0, 0]);
                }
            }
        }
        rgba
    }

    #[test]
    fn flat_image_has_its_point_in_the_centre() {
        let rgba = image_with_detail(64, 48, Rect { x: 0, y: 0, width: 0, height: 0 });
        assert_eq!(entropy_focal_point(&rgba, 64, 48), (0.5, 0.5));
    }

    #[test]
    fn detail_in_a_corner_pulls_the_point_there() {
        for (corner_x, corner_y) in [(0, 0), (160, 0), (0, 90), (160, 90)] {
            let detail = Rect { x: corner_x, y: corner_y, width: 40, height: 30 };
            let rgba = image_with_detail(200, 120, detail);
            let (x, y) = entropy_focal_point(&rgba, 200, 120);
            assert_eq!(x < 0.5, corner_x == 0, "x was {x}");
            assert_eq!(y < 0.5, corner_y == 0, "y was {y}");
        }
    }

    #[test]
    fn tiny_images_do_not_panic() {
        assert_eq!(entropy_focal_point(&[0, 0, 0, 255], 1, 1), (0.5, 0.5));
        let rgba = vec![200u8; 3 * 1 * 4];
        entropy_focal_point(&rgba, 3, 1);
    }

    #[test]
    fn window_follows_the_point_and_stays_inside() {
        assert_eq!(window_offset(0.0, 100, 40), 0);
        assert_eq!(window_offset(1.0, 100, 40), 60);
        assert_eq!(window_offset(0.5, 100, 40), 30);
        assert_eq!(window_offset(0.5, 100, 100), 0);
    }
}
