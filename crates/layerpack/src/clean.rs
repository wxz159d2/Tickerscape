//! Re-encoding drops every ancillary PNG chunk (eXIf, tEXt, iTXt, zTXt, tIME…),
//! which removes EXIF and GPS data before files go into a theme pack.

use crate::image::decode;
use crate::{ImportReport, LayerPackError};
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

/// Writes `src` to `dst` as an 8-bit PNG that holds pixels only.
pub fn write_clean_png(src: &Path, dst: &Path) -> Result<(), LayerPackError> {
    let img = decode(src)?;
    let io_err = |source| LayerPackError::Io {
        path: dst.display().to_string(),
        source,
    };
    let file = File::create(dst).map_err(io_err)?;
    let mut enc = png::Encoder::new(BufWriter::new(file), img.width, img.height);
    enc.set_color(img.color);
    enc.set_depth(png::BitDepth::Eight);
    let enc_err = |e: png::EncodingError| LayerPackError::Png {
        path: dst.display().to_string(),
        reason: e.to_string(),
    };
    let mut writer = enc.write_header().map_err(enc_err)?;
    writer.write_image_data(&img.pixels).map_err(enc_err)?;
    writer.finish().map_err(enc_err)?;
    Ok(())
}

/// Copies every file a valid report references into `dst_dir`, cleaned, and
/// writes `layers.json` next to them.
pub fn export_pack(
    report: &ImportReport,
    src_dir: &Path,
    dst_dir: &Path,
) -> Result<(), LayerPackError> {
    if !report.is_valid() {
        return Err(LayerPackError::NotValid);
    }
    std::fs::create_dir_all(dst_dir).map_err(|source| LayerPackError::Io {
        path: dst_dir.display().to_string(),
        source,
    })?;
    for layer in &report.pack.layers {
        let mut files = vec![&layer.file];
        if let Some(v) = &layer.variants {
            files.extend(v.up.iter().chain(v.down.iter()));
        }
        files.extend(layer.weight.iter());
        for f in files {
            write_clean_png(&src_dir.join(f), &dst_dir.join(f))?;
        }
    }
    let json = serde_json::to_string_pretty(&report.pack)?;
    let path = dst_dir.join("layers.json");
    std::fs::write(&path, json).map_err(|source| LayerPackError::Io {
        path: path.display().to_string(),
        source,
    })?;
    Ok(())
}
