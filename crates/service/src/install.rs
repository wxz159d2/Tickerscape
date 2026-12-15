//! Downloads one pinned release from the provider's own site.

use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::sync::Mutex;

/// One downloadable release, pinned to a version Tickerscape was tested with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Package {
    pub version: &'static str,
    pub url: &'static str,
    pub bytes: u64,
    /// Lower-case hexadecimal.
    pub sha256: &'static str,
    /// The program inside the archive.
    pub exe: &'static str,
}

#[derive(Debug, thiserror::Error)]
pub enum InstallError {
    #[error("not available for this computer")]
    Unsupported,
    #[error("download failed: {0}")]
    Download(String),
    #[error("the downloaded file is not the expected one")]
    Checksum,
    #[error("cannot write to the app's folder: {0}")]
    Disk(#[from] io::Error),
}

/// Where a package lives: `<dir>/<version>/<exe>`.
pub struct Install {
    dir: PathBuf,
    package: Option<Package>,
    http: reqwest::Client,
    busy: Mutex<()>,
}

impl Install {
    /// `package` is `None` where the provider has no build for this computer.
    pub fn new(dir: PathBuf, package: Option<Package>) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_default();
        Self {
            dir,
            package,
            http,
            busy: Mutex::new(()),
        }
    }

    pub fn package(&self) -> Option<&Package> {
        self.package.as_ref()
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// The installed program, if any.
    pub fn exe(&self) -> Option<PathBuf> {
        let package = self.package.as_ref()?;
        let exe = self.dir.join(package.version).join(package.exe);
        exe.is_file().then_some(exe)
    }

    /// Downloads, checks and unpacks the package. `progress` gets the number
    /// of bytes received so far. Nothing is kept if any step fails.
    pub async fn install(&self, progress: impl Fn(u64) + Send) -> Result<(), InstallError> {
        let package = self.package.as_ref().ok_or(InstallError::Unsupported)?;
        let _busy = self.busy.lock().await;
        if self.exe().is_some() {
            return Ok(());
        }
        let work = self.dir.join("download");
        remove_dir(&work).await?;
        let unpacked = work.join("unpacked");
        tokio::fs::create_dir_all(&unpacked).await?;
        let done = async {
            let archive = work.join("archive");
            self.download(package, &archive, progress).await?;
            unpack(&archive, &unpacked).await?;
            if !unpacked.join(package.exe).is_file() {
                return Err(InstallError::Checksum);
            }
            let target = self.dir.join(package.version);
            remove_dir(&target).await?;
            // One step, so a program that is there is always complete.
            tokio::fs::rename(&unpacked, &target).await?;
            Ok(())
        }
        .await;
        if let Err(e) = remove_dir(&work).await {
            tracing::warn!("cannot remove {}: {e}", work.display());
        }
        done
    }

    /// Removes every installed version. Stop the program first.
    pub async fn remove(&self) -> Result<(), InstallError> {
        let _busy = self.busy.lock().await;
        Ok(remove_dir(&self.dir).await?)
    }

    async fn download(
        &self,
        package: &Package,
        to: &Path,
        progress: impl Fn(u64) + Send,
    ) -> Result<(), InstallError> {
        let failed = |e: reqwest::Error| InstallError::Download(e.to_string());
        let response = self.http.get(package.url).send().await.map_err(failed)?;
        let response = response.error_for_status().map_err(failed)?;
        let mut body = response.bytes_stream();
        let mut file = tokio::fs::File::create(to).await?;
        let (mut hash, mut received) = (Sha256::new(), 0);
        while let Some(chunk) = body.next().await {
            let chunk = chunk.map_err(failed)?;
            received += chunk.len() as u64;
            if received > package.bytes {
                return Err(InstallError::Checksum);
            }
            hash.update(&chunk);
            file.write_all(&chunk).await?;
            progress(received);
        }
        file.sync_all().await?;
        let sum: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if sum != package.sha256 {
            tracing::warn!("{} has SHA-256 {sum}, refused", package.url);
            return Err(InstallError::Checksum);
        }
        Ok(())
    }
}

/// Windows 10 and later and macOS ship a `tar` that reads both .zip and .tar.gz.
async fn unpack(archive: &Path, to: &Path) -> Result<(), InstallError> {
    #[cfg(target_os = "windows")]
    let mut command = {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        // The full path: another `tar` earlier in PATH may not read .zip.
        let mut command = Command::new(Path::new(&root).join(r"System32\tar.exe"));
        command.creation_flags(crate::CREATE_NO_WINDOW);
        command
    };
    #[cfg(not(target_os = "windows"))]
    let mut command = Command::new("/usr/bin/tar");
    let done = command
        .arg("-xf")
        .arg(archive)
        .arg("-C")
        .arg(to)
        .kill_on_drop(true)
        .output()
        .await?;
    if done.status.success() {
        return Ok(());
    }
    let reason = String::from_utf8_lossy(&done.stderr).trim().to_string();
    Err(io::Error::other(format!("cannot unpack: {reason}")).into())
}

async fn remove_dir(dir: &Path) -> io::Result<()> {
    match tokio::fs::remove_dir_all(dir).await {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use tokio::io::AsyncReadExt;

    /// A .tar.gz holding `hello.txt`, as a file the tests serve themselves.
    async fn archive(dir: &Path) -> Vec<u8> {
        std::fs::write(dir.join("hello.txt"), "hello").unwrap();
        let file = dir.join("a.tar.gz");
        let tar = if cfg!(target_os = "windows") {
            r"C:\Windows\System32\tar.exe"
        } else {
            "/usr/bin/tar"
        };
        let made = Command::new(tar)
            .arg("-czf")
            .arg(&file)
            .arg("-C")
            .arg(dir)
            .arg("hello.txt")
            .status()
            .await
            .unwrap();
        assert!(made.success());
        std::fs::read(file).unwrap()
    }

    /// Serves `body` over HTTP for as long as the test runs.
    async fn serve(body: Vec<u8>) -> &'static str {
        let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/a.tar.gz", server.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = server.accept().await {
                let _ = socket.read(&mut [0; 2048]).await;
                let head = format!(
                    "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all(head.as_bytes()).await;
                let _ = socket.write_all(&body).await;
                let _ = socket.shutdown().await;
            }
        });
        url.leak()
    }

    fn sha256(data: &[u8]) -> &'static str {
        let sum = Sha256::digest(data);
        let hex: String = sum.iter().map(|b| format!("{b:02x}")).collect();
        hex.leak()
    }

    /// Retries, because security software on some computers resets a few local
    /// connections at random.
    async fn install(i: &Install, progress: &AtomicU64) -> Result<(), InstallError> {
        for _ in 0..5 {
            let done = i.install(|n| progress.store(n, Ordering::Relaxed)).await;
            if !matches!(done, Err(InstallError::Download(_))) {
                return done;
            }
        }
        panic!("the local server cannot be reached");
    }

    #[tokio::test]
    async fn installs_only_the_expected_file() {
        let source = tempfile::tempdir().unwrap();
        let body = archive(source.path()).await;
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join("service");
        let mut package = Package {
            version: "1.2.3",
            url: serve(body.clone()).await,
            bytes: body.len() as u64,
            sha256: sha256(b"something else"),
            exe: "hello.txt",
        };

        let progress = AtomicU64::new(0);
        let wrong = Install::new(dir.clone(), Some(package.clone()));
        let refused = install(&wrong, &progress).await;
        assert!(
            matches!(refused, Err(InstallError::Checksum)),
            "{refused:?}"
        );
        assert!(wrong.exe().is_none());
        assert!(!dir.join("download").exists(), "leftovers");

        package.sha256 = sha256(&body);
        package.bytes -= 1;
        let too_long = Install::new(dir.clone(), Some(package.clone()));
        let refused = install(&too_long, &progress).await;
        assert!(
            matches!(refused, Err(InstallError::Checksum)),
            "{refused:?}"
        );

        package.bytes += 1;
        let right = Install::new(dir.clone(), Some(package));
        install(&right, &progress).await.unwrap();
        assert_eq!(progress.load(Ordering::Relaxed), body.len() as u64);
        let exe = right.exe().unwrap();
        assert_eq!(std::fs::read_to_string(exe).unwrap(), "hello");
        assert!(!dir.join("download").exists(), "leftovers");

        right.remove().await.unwrap();
        assert!(right.exe().is_none());
        right.remove().await.unwrap();
    }

    #[tokio::test]
    async fn says_when_there_is_no_build() {
        let i = Install::new(std::env::temp_dir().join("unused"), None);
        let refused = i.install(|_| {}).await;
        assert!(matches!(refused, Err(InstallError::Unsupported)));
    }
}
