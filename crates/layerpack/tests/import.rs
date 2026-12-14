#![allow(clippy::unwrap_used)] // Test helpers; see docs/conventions/rust.md.

use std::fs::File;
use std::io::BufWriter;
use std::path::Path;
use tickerscape_layerpack::*;

const W: u32 = 16;
const H: u32 = 9;

fn rules() -> Rules {
    Rules {
        min_width: W,
        min_height: H,
        ..Rules::default()
    }
}

/// Writes an RGBA PNG whose alpha comes from `alpha(x, y)`.
fn png(dir: &Path, name: &str, w: u32, h: u32, alpha: impl Fn(u32, u32) -> u8) {
    png_with_text(dir, name, w, h, alpha, None);
}

fn png_with_text(
    dir: &Path,
    name: &str,
    w: u32,
    h: u32,
    alpha: impl Fn(u32, u32) -> u8,
    text: Option<(&str, &str)>,
) {
    let file = File::create(dir.join(name)).unwrap();
    let mut enc = png::Encoder::new(BufWriter::new(file), w, h);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    if let Some((k, v)) = text {
        enc.add_text_chunk(k.to_string(), v.to_string()).unwrap();
    }
    let mut data = Vec::new();
    for y in 0..h {
        for x in 0..w {
            data.extend_from_slice(&[(x * 10) as u8, (y * 20) as u8, 90, alpha(x, y)]);
        }
    }
    let mut writer = enc.write_header().unwrap();
    writer.write_image_data(&data).unwrap();
}

fn opaque(_: u32, _: u32) -> u8 {
    255
}

/// Left half transparent, right half opaque.
fn half(x: u32, _: u32) -> u8 {
    if x < W / 2 {
        0
    } else {
        255
    }
}

fn good_pack(dir: &Path) {
    png(dir, "00-background.png", W, H, opaque);
    png(dir, "00-background.up.png", W, H, opaque);
    png(dir, "00-background.down.png", W, H, opaque);
    png(dir, "10-far.png", W, H, half);
    png(dir, "30-subject.png", W, H, half);
    png(dir, "30-subject.weight.png", W, H, opaque);
    png(dir, "20-mid-a.png", W, H, half);
}

#[test]
fn good_pack_drafts_layers_in_order() {
    let dir = tempfile::tempdir().unwrap();
    good_pack(dir.path());
    std::fs::write(dir.path().join("notes.txt"), "ignored").unwrap();

    let report = inspect_dir(dir.path(), &rules()).unwrap();
    assert!(report.is_valid(), "{:?}", report.problems);
    let pack = &report.pack;
    assert_eq!(
        pack.canvas,
        Canvas {
            width: W,
            height: H
        }
    );
    let ids: Vec<&str> = pack.layers.iter().map(|l| l.id.as_str()).collect();
    assert_eq!(ids, ["00-background", "10-far", "20-mid-a", "30-subject"]);

    let bg = &pack.layers[0];
    assert_eq!(bg.depth, 0.0);
    assert!(bg.motions.is_empty());
    let v = bg.variants.as_ref().unwrap();
    assert_eq!(v.up.as_deref(), Some("00-background.up.png"));
    assert_eq!(v.down.as_deref(), Some("00-background.down.png"));

    let subject = &pack.layers[3];
    assert_eq!(subject.weight.as_deref(), Some("30-subject.weight.png"));
    assert!(subject
        .motions
        .iter()
        .any(|m| m.kind == MotionKind::MeshWave));
}

#[test]
fn reports_every_problem() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    // Background with a transparent corner, an opaque "transparent" layer,
    // a layer of the wrong size, an orphan variant and a stray name.
    png(d, "00-background.png", W, H, |x, y| {
        if x == 0 && y == 0 {
            0
        } else {
            255
        }
    });
    png(d, "20-mid.png", W, H, opaque);
    png(d, "30-subject.png", W * 2, H * 2, half);
    png(d, "40-near.up.png", W, H, half);
    png(d, "photo.png", W, H, opaque);

    let report = inspect_dir(d, &rules()).unwrap();
    let codes: Vec<String> = report
        .problems
        .iter()
        .map(|p| {
            serde_json::to_value(p).unwrap()["code"]
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect();
    for expected in [
        "unrecognized_name",
        "background_not_opaque",
        "layer_not_transparent",
        "size_mismatch",
        "orphan_file",
    ] {
        assert!(
            codes.iter().any(|c| c == expected),
            "missing {expected} in {codes:?}"
        );
    }
    assert!(!report.is_valid());
}

#[test]
fn needs_one_background_and_two_layers() {
    let dir = tempfile::tempdir().unwrap();
    png(dir.path(), "10-far.png", W, H, half);
    let report = inspect_dir(dir.path(), &rules()).unwrap();
    assert!(report.problems.contains(&Problem::NoBackground));
    assert!(report
        .problems
        .contains(&Problem::TooFewLayers { count: 1 }));
}

#[test]
fn rejects_small_canvas_and_non_png() {
    let dir = tempfile::tempdir().unwrap();
    png(dir.path(), "00-background.png", 8, 4, opaque);
    png(
        dir.path(),
        "10-far.png",
        8,
        4,
        |x, _| if x < 4 { 0 } else { 255 },
    );
    std::fs::write(dir.path().join("20-mid.png"), b"not a png").unwrap();
    let report = inspect_dir(dir.path(), &rules()).unwrap();
    assert!(report.problems.contains(&Problem::TooSmall {
        width: 8,
        height: 4
    }));
    assert!(report
        .problems
        .iter()
        .any(|p| matches!(p, Problem::NotPng { file, .. } if file == "20-mid.png")));
}

#[test]
fn export_strips_metadata_and_writes_layers_json() {
    let src = tempfile::tempdir().unwrap();
    good_pack(src.path());
    // Overwrite one layer with a text chunk standing in for camera metadata.
    png_with_text(
        src.path(),
        "10-far.png",
        W,
        H,
        half,
        Some(("GPSLatitude", "25.0330 N")),
    );
    let raw = std::fs::read(src.path().join("10-far.png")).unwrap();
    assert!(raw.windows(11).any(|w| w == b"GPSLatitude"));

    let report = inspect_dir(src.path(), &rules()).unwrap();
    let out = tempfile::tempdir().unwrap();
    export_pack(&report, src.path(), out.path()).unwrap();

    let cleaned = std::fs::read(out.path().join("10-far.png")).unwrap();
    assert!(!cleaned.windows(11).any(|w| w == b"GPSLatitude"));
    for f in [
        "00-background.up.png",
        "30-subject.weight.png",
        "20-mid-a.png",
    ] {
        assert!(out.path().join(f).exists(), "{f}");
    }
    let json = std::fs::read_to_string(out.path().join("layers.json")).unwrap();
    let back: LayerPack = serde_json::from_str(&json).unwrap();
    assert_eq!(back, report.pack);
}

/// Writes a PNG with any colour type from raw samples.
fn png_raw(dir: &Path, name: &str, w: u32, h: u32, color: png::ColorType, data: &[u8]) {
    let file = File::create(dir.join(name)).unwrap();
    let mut enc = png::Encoder::new(BufWriter::new(file), w, h);
    enc.set_color(color);
    enc.set_depth(png::BitDepth::Eight);
    enc.write_header().unwrap().write_image_data(data).unwrap();
}

#[test]
fn export_normalizes_to_rgba_and_gray_weights() {
    let src = tempfile::tempdir().unwrap();
    let d = src.path();
    // RGB background, gray+alpha layer, RGBA weight map.
    png_raw(
        d,
        "00-background.png",
        W,
        H,
        png::ColorType::Rgb,
        &vec![200; (W * H * 3) as usize],
    );
    let ga: Vec<u8> = (0..W * H)
        .flat_map(|i| [128, if i % 2 == 0 { 0 } else { 255 }])
        .collect();
    png_raw(
        d,
        "30-subject.png",
        W,
        H,
        png::ColorType::GrayscaleAlpha,
        &ga,
    );
    png(d, "30-subject.weight.png", W, H, opaque);

    let report = inspect_dir(d, &rules()).unwrap();
    assert!(report.is_valid(), "{:?}", report.problems);
    let out = tempfile::tempdir().unwrap();
    export_pack(&report, d, out.path()).unwrap();

    let info = |f: &str| {
        let r = png::Decoder::new(File::open(out.path().join(f)).unwrap())
            .read_info()
            .unwrap();
        let i = r.info();
        (i.color_type, i.bit_depth, i.srgb.is_some())
    };
    assert_eq!(
        info("00-background.png"),
        (png::ColorType::Rgba, png::BitDepth::Eight, true)
    );
    assert_eq!(
        info("30-subject.png"),
        (png::ColorType::Rgba, png::BitDepth::Eight, true)
    );
    assert_eq!(info("30-subject.weight.png").0, png::ColorType::Grayscale);
}

#[test]
fn refuses_huge_dimensions_before_decoding() {
    let dir = tempfile::tempdir().unwrap();
    // Header claims 100000x100000 but holds no pixel data.
    let file = File::create(dir.path().join("00-background.png")).unwrap();
    let mut enc = png::Encoder::new(BufWriter::new(file), 100_000, 100_000);
    enc.set_color(png::ColorType::Rgba);
    drop(enc.write_header().unwrap());
    let report = inspect_dir(dir.path(), &rules()).unwrap();
    assert!(report.problems.contains(&Problem::TooManyPixels {
        file: "00-background.png".into(),
        width: 100_000,
        height: 100_000,
    }));
}

#[test]
fn export_refuses_invalid_pack() {
    let dir = tempfile::tempdir().unwrap();
    png(dir.path(), "10-far.png", W, H, half);
    let report = inspect_dir(dir.path(), &rules()).unwrap();
    let out = tempfile::tempdir().unwrap();
    assert!(matches!(
        export_pack(&report, dir.path(), out.path()),
        Err(LayerPackError::NotValid)
    ));
}
