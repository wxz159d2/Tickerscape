//! Layer Studio (F13, decision 0006): the `layers.json` format and the import
//! checks from `docs/contracts/layer-pack.md`.
//!
//! The UI hands us a folder of PNGs that an image model (or a person) produced.
//! [`inspect_dir`] classifies the files, checks them and drafts a [`LayerPack`]
//! with default depth and motions; [`export_pack`] writes metadata-free copies
//! plus `layers.json` into a theme folder.

mod clean;
mod image;
mod inspect;
mod naming;
mod types;

pub use clean::{export_pack, write_clean_png};
pub use inspect::{inspect_dir, ImportReport, Problem, Rules};
pub use naming::{classify, FileKind};
pub use types::*;

#[derive(Debug, thiserror::Error)]
pub enum LayerPackError {
    #[error("cannot read {path}: {source}")]
    Io {
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("{path} is not a readable PNG: {reason}")]
    Png { path: String, reason: String },
    #[error("pack has problems and cannot be exported")]
    NotValid,
    #[error("cannot write layers.json: {0}")]
    Json(#[from] serde_json::Error),
}
