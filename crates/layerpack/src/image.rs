//! Minimal PNG reading: size plus the alpha channel, which is all the checks need.

use crate::LayerPackError;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;

pub(crate) struct Decoded {
    pub width: u32,
    pub height: u32,
    pub color: png::ColorType,
    /// 8-bit samples after palette expansion and 16-bit stripping.
    pub pixels: Vec<u8>,
}

impl Decoded {
    /// Counts fully transparent pixels (alpha 0) and not fully opaque ones (alpha < 255).
    pub fn alpha_counts(&self) -> (u64, u64) {
        let step = match self.color {
            png::ColorType::Rgba => 4,
            png::ColorType::GrayscaleAlpha => 2,
            _ => return (0, 0),
        };
        let mut clear = 0;
        let mut not_opaque = 0;
        for px in self.pixels.chunks_exact(step) {
            let a = px[step - 1];
            if a == 0 {
                clear += 1;
            }
            if a < 255 {
                not_opaque += 1;
            }
        }
        (clear, not_opaque)
    }

    pub fn pixel_count(&self) -> u64 {
        u64::from(self.width) * u64::from(self.height)
    }
}

pub(crate) fn decode(path: &Path) -> Result<Decoded, LayerPackError> {
    let file = File::open(path).map_err(|source| LayerPackError::Io {
        path: path.display().to_string(),
        source,
    })?;
    let png_err = |e: png::DecodingError| LayerPackError::Png {
        path: path.display().to_string(),
        reason: e.to_string(),
    };
    let mut decoder = png::Decoder::new(BufReader::new(file));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(png_err)?;
    let mut pixels = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut pixels).map_err(png_err)?;
    pixels.truncate(info.buffer_size());
    Ok(Decoded {
        width: info.width,
        height: info.height,
        color: info.color_type,
        pixels,
    })
}
