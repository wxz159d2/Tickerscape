//! Import checks, docs/contracts/layer-pack.md §1 and §4.

use crate::image::{decode, read_header, Format};
use crate::naming::{classify, FileKind};
use crate::{Canvas, Layer, LayerPack, LayerPackError, Role, Variants, PACK_VERSION};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;

/// Limits from the contract. Tests use smaller sizes.
#[derive(Debug, Clone)]
pub struct Rules {
    pub min_width: u32,
    pub min_height: u32,
    pub min_layers: usize,
    pub max_layers: usize,
    pub max_file_bytes: u64,
    pub max_total_bytes: u64,
    /// Share of background pixels allowed to be less than fully opaque.
    pub background_tolerance: f64,
    /// Share of fully transparent pixels a non-background layer must have.
    pub min_transparent_ratio: f64,
    /// Largest canvas accepted, in pixels; bigger images are not decoded.
    pub max_pixels: u64,
}

impl Default for Rules {
    fn default() -> Self {
        Self {
            min_width: 1920,
            min_height: 1080,
            min_layers: 2,
            max_layers: 8,
            max_file_bytes: 32 * 1024 * 1024,
            max_total_bytes: 128 * 1024 * 1024,
            background_tolerance: 0.001,
            min_transparent_ratio: 0.05,
            max_pixels: crate::image::MAX_PIXELS,
        }
    }
}

/// One problem found during import. The UI turns `code` into a localized message.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum Problem {
    UnrecognizedName {
        file: String,
    },
    NotPng {
        file: String,
        reason: String,
    },
    TooManyPixels {
        file: String,
        width: u32,
        height: u32,
    },
    NotSrgb {
        file: String,
    },
    FileTooLarge {
        file: String,
        bytes: u64,
    },
    PackTooLarge {
        bytes: u64,
    },
    TooFewLayers {
        count: usize,
    },
    TooManyLayers {
        count: usize,
    },
    NoBackground,
    MultipleBackgrounds,
    TooSmall {
        width: u32,
        height: u32,
    },
    SizeMismatch {
        file: String,
        width: u32,
        height: u32,
    },
    BackgroundNotOpaque {
        file: String,
        ratio: f64,
    },
    LayerNotTransparent {
        file: String,
        ratio: f64,
    },
    OrphanFile {
        file: String,
    },
}

/// Result of [`inspect_dir`]: a draft pack with default settings, plus every problem.
#[derive(Debug, Clone, Serialize)]
pub struct ImportReport {
    pub pack: LayerPack,
    pub problems: Vec<Problem>,
}

impl ImportReport {
    pub fn is_valid(&self) -> bool {
        self.problems.is_empty()
    }
}

struct Entry {
    name: String,
    kind: FileKind,
    width: u32,
    height: u32,
}

/// Inspects a folder of layer PNGs. Only I/O failures on the folder itself are
/// errors; everything about the files is reported as a [`Problem`].
pub fn inspect_dir(dir: &Path, rules: &Rules) -> Result<ImportReport, LayerPackError> {
    let io_err = |source| LayerPackError::Io {
        path: dir.display().to_string(),
        source,
    };
    let mut names = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(io_err)? {
        let entry = entry.map_err(io_err)?;
        if !entry.file_type().map_err(io_err)?.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.to_ascii_lowercase().ends_with(".png") {
            let bytes = entry.metadata().map_err(io_err)?.len();
            names.push((name, bytes));
        }
    }
    names.sort_by_key(|(n, _)| n.to_ascii_lowercase());

    let mut problems = Vec::new();
    let mut entries = Vec::new();
    let mut total = 0u64;
    // Alpha statistics per file: (clear, not_opaque, pixels).
    let mut alpha = BTreeMap::new();

    for (name, bytes) in names {
        total += bytes;
        let Some(kind) = classify(&name) else {
            problems.push(Problem::UnrecognizedName { file: name });
            continue;
        };
        if bytes > rules.max_file_bytes {
            problems.push(Problem::FileTooLarge { file: name, bytes });
            continue;
        }
        let path = dir.join(&name);
        let header = match read_header(&path) {
            Ok(h) => h,
            Err(e) => {
                problems.push(Problem::NotPng {
                    file: name,
                    reason: e.to_string(),
                });
                continue;
            }
        };
        if u64::from(header.width) * u64::from(header.height) > rules.max_pixels {
            problems.push(Problem::TooManyPixels {
                file: name,
                width: header.width,
                height: header.height,
            });
            continue;
        }
        if header.non_srgb_profile {
            problems.push(Problem::NotSrgb { file: name.clone() });
        }
        let format = match kind {
            FileKind::Weight { .. } => Format::Gray,
            _ => Format::Rgba,
        };
        let img = match decode(&path, format) {
            Ok(img) => img,
            Err(e) => {
                problems.push(Problem::NotPng {
                    file: name,
                    reason: e.to_string(),
                });
                continue;
            }
        };
        let (clear, not_opaque) = img.alpha_counts();
        alpha.insert(name.clone(), (clear, not_opaque, img.pixel_count()));
        entries.push(Entry {
            name,
            kind,
            width: img.width,
            height: img.height,
        });
    }
    if total > rules.max_total_bytes {
        problems.push(Problem::PackTooLarge { bytes: total });
    }

    let backgrounds: Vec<&Entry> = entries
        .iter()
        .filter(|e| {
            matches!(
                e.kind,
                FileKind::Layer {
                    role: Role::Background,
                    ..
                }
            )
        })
        .collect();
    match backgrounds.len() {
        0 => problems.push(Problem::NoBackground),
        1 => {}
        _ => problems.push(Problem::MultipleBackgrounds),
    }

    let canvas = backgrounds
        .first()
        .copied()
        .or_else(|| {
            entries
                .iter()
                .find(|e| matches!(e.kind, FileKind::Layer { .. }))
        })
        .map(|e| Canvas {
            width: e.width,
            height: e.height,
        })
        .unwrap_or(Canvas {
            width: 0,
            height: 0,
        });
    if canvas.width > 0 && (canvas.width < rules.min_width || canvas.height < rules.min_height) {
        problems.push(Problem::TooSmall {
            width: canvas.width,
            height: canvas.height,
        });
    }

    let mut layers: Vec<Layer> = Vec::new();
    for e in &entries {
        if e.width != canvas.width || e.height != canvas.height {
            problems.push(Problem::SizeMismatch {
                file: e.name.clone(),
                width: e.width,
                height: e.height,
            });
        }
        let FileKind::Layer { id, role } = &e.kind else {
            continue;
        };
        let (clear, not_opaque, pixels) = alpha.get(&e.name).copied().unwrap_or((0, 0, 1));
        let pixels = pixels.max(1) as f64;
        if *role == Role::Background {
            let ratio = not_opaque as f64 / pixels;
            if ratio > rules.background_tolerance {
                problems.push(Problem::BackgroundNotOpaque {
                    file: e.name.clone(),
                    ratio,
                });
            }
        } else {
            let ratio = clear as f64 / pixels;
            if ratio < rules.min_transparent_ratio {
                problems.push(Problem::LayerNotTransparent {
                    file: e.name.clone(),
                    ratio,
                });
            }
        }
        layers.push(Layer {
            id: id.clone(),
            file: e.name.clone(),
            role: *role,
            depth: role.default_depth(),
            pivot: role.default_pivot(),
            variants: None,
            weight: None,
            blend: role.default_blend(),
            motions: Vec::new(),
        });
    }

    for e in &entries {
        let target = match &e.kind {
            FileKind::Layer { .. } => continue,
            FileKind::Variant { id, .. } | FileKind::Weight { id } => {
                layers.iter_mut().find(|l| &l.id == id)
            }
        };
        let Some(layer) = target else {
            problems.push(Problem::OrphanFile {
                file: e.name.clone(),
            });
            continue;
        };
        match &e.kind {
            FileKind::Variant { up, .. } => {
                let v = layer.variants.get_or_insert_with(Variants::default);
                if *up {
                    v.up = Some(e.name.clone());
                } else {
                    v.down = Some(e.name.clone());
                }
            }
            FileKind::Weight { .. } => layer.weight = Some(e.name.clone()),
            FileKind::Layer { .. } => {}
        }
    }
    for layer in &mut layers {
        layer.motions = layer.role.default_motions(layer.weight.is_some());
    }

    if layers.len() < rules.min_layers {
        problems.push(Problem::TooFewLayers {
            count: layers.len(),
        });
    }
    if layers.len() > rules.max_layers {
        problems.push(Problem::TooManyLayers {
            count: layers.len(),
        });
    }
    // Back to front: background first, then by role and name.
    layers.sort_by(|a, b| a.role.cmp(&b.role).then_with(|| a.id.cmp(&b.id)));

    Ok(ImportReport {
        pack: LayerPack {
            version: PACK_VERSION,
            canvas,
            source: None,
            layers,
        },
        problems,
    })
}
