//! Persists and loads the user's active Layer Studio pack (W18 / A11).
//!
//! Export reuses `tickerscape_layerpack::inspect_dir` and `export_pack`, which
//! validate every PNG and strip EXIF/GPS metadata before writing into the app
//! data directory (`<app_data_dir>/layer-pack/active/`).

use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tickerscape_layerpack::{export_pack, inspect_dir, ImportReport, LayerPack, Rules};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveLayerPack {
    pub pack: LayerPack,
    /// Map from layer filename (e.g. `00-background.png`) to `data:image/png;base64,...`.
    pub files: BTreeMap<String, String>,
}

pub fn active_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("layer-pack").join("active")
}

pub fn has_active(data_dir: &Path) -> bool {
    active_dir(data_dir).join("layers.json").is_file()
}

/// Validates `src_dir` with `tickerscape_layerpack::inspect_dir`. If valid,
/// exports metadata-stripped PNGs + `layers.json` into a staging folder and
/// swaps it into `<data_dir>/layer-pack/active/` so restarts keep the pack.
pub fn save_active(data_dir: &Path, src_dir: &Path) -> Result<ImportReport, String> {
    save_active_with_rules(data_dir, src_dir, &Rules::default())
}

fn save_active_with_rules(
    data_dir: &Path,
    src_dir: &Path,
    rules: &Rules,
) -> Result<ImportReport, String> {
    let report = inspect_dir(src_dir, rules).map_err(|e| e.to_string())?;
    if !report.is_valid() {
        return Ok(report);
    }

    let root = data_dir.join("layer-pack");
    let staging = root.join("staging");
    let active = root.join("active");

    if staging.exists() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    export_pack(&report, src_dir, &staging).map_err(|e| e.to_string())?;
    swap_staging_into_active(&root, &staging, &active, |from, to| {
        std::fs::rename(from, to)
    })?;

    Ok(report)
}

/// Atomically swaps `staging` into `active` by moving any existing `active` to
/// `backup` first. If activating `staging` fails (e.g. locked file on Windows),
/// `backup` is restored so the user's previous layer pack is never lost.
fn swap_staging_into_active<F>(
    root: &Path,
    staging: &Path,
    active: &Path,
    mut rename_fn: F,
) -> Result<(), String>
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    let backup = root.join("backup");
    if backup.exists() {
        let _ = std::fs::remove_dir_all(&backup);
    }
    let had_active = active.exists();
    if had_active {
        rename_fn(active, &backup).map_err(|e| format!("cannot back up active pack: {e}"))?;
    }
    if let Err(err) = rename_fn(staging, active) {
        if had_active {
            let _ = std::fs::rename(&backup, active);
        }
        return Err(format!("cannot activate layer pack: {err}"));
    }
    if had_active {
        let _ = std::fs::remove_dir_all(&backup);
    }
    Ok(())
}

/// Loads the saved active layer pack and encodes its referenced PNG files as
/// `data:image/png;base64,...` URIs for delivery into the sandboxed theme iframe.
pub fn load_active(data_dir: &Path) -> Result<Option<ActiveLayerPack>, String> {
    let dir = active_dir(data_dir);
    let manifest_path = dir.join("layers.json");
    if !manifest_path.is_file() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(&manifest_path)
        .map_err(|e| format!("cannot read saved layers.json: {e}"))?;
    let pack: LayerPack =
        serde_json::from_str(&raw).map_err(|e| format!("damaged saved layers.json: {e}"))?;

    let mut files = BTreeMap::new();
    for layer in &pack.layers {
        let mut names = vec![layer.file.as_str()];
        if let Some(variants) = &layer.variants {
            if let Some(up) = &variants.up {
                names.push(up.as_str());
            }
            if let Some(down) = &variants.down {
                names.push(down.as_str());
            }
        }
        if let Some(weight) = &layer.weight {
            names.push(weight.as_str());
        }
        for name in names {
            if files.contains_key(name) {
                continue;
            }
            if !is_safe_filename(name) {
                return Err(format!("unsafe layer filename: {name}"));
            }
            let bytes = std::fs::read(dir.join(name))
                .map_err(|e| format!("missing layer file {name}: {e}"))?;
            files.insert(
                name.to_string(),
                format!("data:image/png;base64,{}", encode_base64(&bytes)),
            );
        }
    }

    Ok(Some(ActiveLayerPack { pack, files }))
}

fn is_safe_filename(name: &str) -> bool {
    !name.is_empty()
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && Path::new(name).file_name().and_then(|n| n.to_str()) == Some(name)
}

/// Minimal RFC-4648 base64 encoder so we need zero additional crate dependencies.
fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = if chunk.len() > 1 {
            u32::from(chunk[1])
        } else {
            0
        };
        let b2 = if chunk.len() > 2 {
            u32::from(chunk[2])
        } else {
            0
        };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Minimal uncompressed RGBA 8-bit PNG writer for tests (no extra crate dependency).
    fn write_test_png(path: &Path, width: u32, height: u32, rgba: [u8; 4], transparent_half: bool) {
        fn crc32(data: &[u8]) -> u32 {
            let mut crc = 0xffff_ffffu32;
            for &b in data {
                crc ^= u32::from(b);
                for _ in 0..8 {
                    let mask = (crc & 1).wrapping_neg();
                    crc = (crc >> 1) ^ (0xedb8_8320 & mask);
                }
            }
            !crc
        }
        fn push_chunk(out: &mut Vec<u8>, kind: &[u8; 4], payload: &[u8]) {
            out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
            let start = out.len();
            out.extend_from_slice(kind);
            out.extend_from_slice(payload);
            let crc = crc32(&out[start..]);
            out.extend_from_slice(&crc.to_be_bytes());
        }
        fn adler32(data: &[u8]) -> u32 {
            let (mut s1, mut s2) = (1u32, 0u32);
            for &b in data {
                s1 = (s1 + u32::from(b)) % 65521;
                s2 = (s2 + s1) % 65521;
            }
            (s2 << 16) | s1
        }

        let mut raw = Vec::with_capacity(((width * 4 + 1) * height) as usize);
        for y in 0..height {
            raw.push(0); // filter type None
            for _ in 0..width {
                if transparent_half && y < height / 2 {
                    raw.extend_from_slice(&[0, 0, 0, 0]);
                } else {
                    raw.extend_from_slice(&rgba);
                }
            }
        }
        // Single stored zlib block (raw.len() <= 65535 for test images).
        let len = raw.len() as u16;
        let mut zlib = Vec::with_capacity(raw.len() + 11);
        zlib.extend_from_slice(&[0x78, 0x01, 0x01]);
        zlib.extend_from_slice(&len.to_le_bytes());
        zlib.extend_from_slice(&(!len).to_le_bytes());
        zlib.extend_from_slice(&raw);
        zlib.extend_from_slice(&adler32(&raw).to_be_bytes());

        let mut png = Vec::new();
        png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);
        let mut ihdr = Vec::with_capacity(13);
        ihdr.extend_from_slice(&width.to_be_bytes());
        ihdr.extend_from_slice(&height.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]); // 8-bit RGBA
        push_chunk(&mut png, b"IHDR", &ihdr);
        push_chunk(&mut png, b"IDAT", &zlib);
        push_chunk(&mut png, b"IEND", &[]);
        std::fs::write(path, png).unwrap();
    }

    #[test]
    fn encodes_rfc4648_base64() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn saves_valid_pack_and_survives_reload_while_rejecting_invalid_dir() {
        let base =
            std::env::temp_dir().join(format!("tickerscape-layer-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let src = base.join("src");
        let data = base.join("data");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(&data).unwrap();

        let small_rules = Rules {
            min_width: 8,
            min_height: 8,
            ..Rules::default()
        };

        // 1. Invalid dir (only 1 layer -> too_few_layers) must not save anything.
        write_test_png(
            &src.join("00-background.png"),
            8,
            8,
            [20, 30, 40, 255],
            false,
        );
        let bad = save_active_with_rules(&data, &src, &small_rules).unwrap();
        assert!(!bad.is_valid());
        assert!(!has_active(&data));
        assert!(load_active(&data).unwrap().is_none());

        // 2. Add a transparent subject layer -> valid pack exports & reloads cleanly.
        write_test_png(&src.join("30-subject.png"), 8, 8, [200, 100, 50, 255], true);
        let ok = save_active_with_rules(&data, &src, &small_rules).unwrap();
        assert!(ok.is_valid(), "problems: {:?}", ok.problems);
        assert!(has_active(&data));

        // Even after deleting the original source folder, active pack still loads (survives restart).
        std::fs::remove_dir_all(&src).unwrap();
        let loaded = load_active(&data)
            .unwrap()
            .expect("active pack should load");
        assert_eq!(loaded.pack.layers.len(), 2);
        assert!(loaded
            .files
            .get("00-background.png")
            .unwrap()
            .starts_with("data:image/png;base64,"));
        assert!(loaded
            .files
            .get("30-subject.png")
            .unwrap()
            .starts_with("data:image/png;base64,"));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn rolls_back_previous_active_pack_when_activation_fails() {
        let base =
            std::env::temp_dir().join(format!("tickerscape-layer-rollback-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let root = base.join("layer-pack");
        let active = root.join("active");
        let staging = root.join("staging");
        std::fs::create_dir_all(&active).unwrap();
        std::fs::create_dir_all(&staging).unwrap();
        std::fs::write(active.join("layers.json"), r#"{"old":true}"#).unwrap();
        std::fs::write(staging.join("layers.json"), r#"{"new":true}"#).unwrap();

        let mut calls = 0usize;
        let res = swap_staging_into_active(&root, &staging, &active, |from, to| {
            calls += 1;
            if calls == 1 {
                std::fs::rename(from, to)
            } else {
                Err(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "simulated lock",
                ))
            }
        });
        assert!(res.is_err());
        assert_eq!(
            std::fs::read_to_string(active.join("layers.json")).unwrap(),
            r#"{"old":true}"#
        );

        let _ = std::fs::remove_dir_all(&base);
    }
}
