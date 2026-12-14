//! PNG reading for the import checks. Every image is normalized to 8-bit RGBA
//! (or 8-bit grayscale for weight maps), so export always matches the contract.

use crate::LayerPackError;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;

/// 8K (7680×4320). Larger images are refused before any pixel buffer is allocated.
pub(crate) const MAX_PIXELS: u64 = 7680 * 4320;

pub(crate) struct Header {
    pub width: u32,
    pub height: u32,
    /// Has an ICC profile but no sRGB chunk, i.e. probably not sRGB.
    pub non_srgb_profile: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Format {
    Rgba,
    Gray,
}

pub(crate) struct Decoded {
    pub width: u32,
    pub height: u32,
    pub format: Format,
    pub pixels: Vec<u8>,
}

impl Decoded {
    /// Counts fully transparent pixels (alpha 0) and not fully opaque ones (alpha < 255).
    pub fn alpha_counts(&self) -> (u64, u64) {
        if self.format != Format::Rgba {
            return (0, 0);
        }
        let mut clear = 0;
        let mut not_opaque = 0;
        for px in self.pixels.as_chunks::<4>().0.iter() {
            if px[3] == 0 {
                clear += 1;
            }
            if px[3] < 255 {
                not_opaque += 1;
            }
        }
        (clear, not_opaque)
    }

    pub fn pixel_count(&self) -> u64 {
        u64::from(self.width) * u64::from(self.height)
    }
}

fn open(path: &Path) -> Result<png::Decoder<BufReader<File>>, LayerPackError> {
    let file = File::open(path).map_err(|source| LayerPackError::Io {
        path: path.display().to_string(),
        source,
    })?;
    // The byte limit is a second guard behind the explicit pixel check.
    let limits = png::Limits {
        bytes: (MAX_PIXELS * 8) as usize,
    };
    Ok(png::Decoder::new_with_limits(BufReader::new(file), limits))
}

fn png_err(path: &Path, e: impl std::fmt::Display) -> LayerPackError {
    LayerPackError::Png {
        path: path.display().to_string(),
        reason: e.to_string(),
    }
}

/// Reads the size from IHDR, then the colour chunks, without touching pixel data.
pub(crate) fn read_header(path: &Path) -> Result<Header, LayerPackError> {
    let mut decoder = open(path)?;
    let (width, height) = {
        let info = decoder.read_header_info().map_err(|e| png_err(path, e))?;
        (info.width, info.height)
    };
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Ok(Header {
            width,
            height,
            non_srgb_profile: false,
        });
    }
    let reader = decoder.read_info().map_err(|e| png_err(path, e))?;
    let info = reader.info();
    Ok(Header {
        width,
        height,
        non_srgb_profile: info.icc_profile.is_some() && info.srgb.is_none(),
    })
}

/// Decodes to RGBA, or to grayscale when `format` is [`Format::Gray`].
pub(crate) fn decode(path: &Path, format: Format) -> Result<Decoded, LayerPackError> {
    let mut decoder = open(path)?;
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|e| png_err(path, e))?;
    let (w, h) = (reader.info().width, reader.info().height);
    if u64::from(w) * u64::from(h) > MAX_PIXELS {
        return Err(png_err(path, "image has too many pixels"));
    }
    let mut raw = vec![0; reader.output_buffer_size()];
    let frame = reader.next_frame(&mut raw).map_err(|e| png_err(path, e))?;
    raw.truncate(frame.buffer_size());

    use png::ColorType as C;
    let luma = |r: u8, g: u8, b: u8| {
        ((u32::from(r) * 299 + u32::from(g) * 587 + u32::from(b) * 114) / 1000) as u8
    };
    let pixels: Vec<u8> = match (frame.color_type, format) {
        (C::Rgba, Format::Rgba) => raw,
        (C::Rgb, Format::Rgba) => raw
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect(),
        (C::GrayscaleAlpha, Format::Rgba) => raw
            .as_chunks::<2>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[0], p[0], p[1]])
            .collect(),
        (C::Grayscale, Format::Rgba) => raw.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        (C::Grayscale, Format::Gray) => raw,
        (C::GrayscaleAlpha, Format::Gray) => raw.as_chunks::<2>().0.iter().map(|p| p[0]).collect(),
        (C::Rgb, Format::Gray) => raw
            .as_chunks::<3>()
            .0
            .iter()
            .map(|p| luma(p[0], p[1], p[2]))
            .collect(),
        (C::Rgba, Format::Gray) => raw
            .as_chunks::<4>()
            .0
            .iter()
            .map(|p| luma(p[0], p[1], p[2]))
            .collect(),
        (other, _) => return Err(png_err(path, format!("unsupported colour type {other:?}"))),
    };
    Ok(Decoded {
        width: w,
        height: h,
        format,
        pixels,
    })
}
