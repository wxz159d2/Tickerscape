//! Installs and supervises a program published by a data provider that runs on
//! the user's own computer (decision 0013, e.g. SinoPac Shioaji).
//!
//! - [`Install`] downloads one pinned release and checks its SHA-256.
//! - [`Guarded`] runs a program that cannot outlive Tickerscape, even after a crash.

mod install;
#[cfg(target_os = "windows")]
mod job;
mod process;

pub use install::{Install, InstallError, Package};
pub use process::Guarded;

/// Keeps console programs from flashing a window.
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
