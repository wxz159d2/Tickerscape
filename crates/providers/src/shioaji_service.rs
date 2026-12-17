//! Runs SinoPac's official `shioaji` program in the background with the user's
//! saved key (decision 0013), so nobody has to start it by hand.
//!
//! The program always requires the key for every request (`--auth`), because it
//! also has order endpoints that other programs on the computer could call. It
//! listens on a free loopback port and stops when nothing has used it for a
//! while, or when Tickerscape ends.

use serde::Serialize;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;
use tickerscape_provider::{AdapterError, Secret};
use tickerscape_service::{Guarded, Install, InstallError, Package};
use tokio::time::Instant;

use crate::shioaji::Endpoint;

/// The service stays up this long after its last use, so editing the watchlist
/// or searching again does not log in anew.
const LINGER: Duration = Duration::from_secs(120);
/// Logging in and loading the contract list takes a few seconds.
const START_TIMEOUT: Duration = Duration::from_secs(60);
/// SinoPac allows 1,000 logins a day for all of the user's programs together.
const MAX_STARTS_PER_DAY: usize = 200;
const DAY: Duration = Duration::from_secs(24 * 60 * 60);

/// The release Tickerscape was tested with. Checksums are those GitHub shows
/// for the files of <https://github.com/Sinotrade/Shioaji/releases/tag/v1.8.1>.
fn package() -> Option<Package> {
    let (url, bytes, sha256, exe) = if cfg!(target_os = "windows") {
        (
            "https://github.com/Sinotrade/Shioaji/releases/download/v1.8.1/shioaji-v1.8.1-Windows-x86_64.zip",
            21_705_709,
            "af1ed52db07e76f48856ae3e34de69c4a553d0bb02bded65a5c9de065cf631e1",
            "shioaji.exe",
        )
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        (
            "https://github.com/Sinotrade/Shioaji/releases/download/v1.8.1/shioaji-v1.8.1-macOS-aarch64.tar.gz",
            18_779_168,
            "b651e9dceebe52e40ddb1419a5145a25a370976b0bf883b31d0f1de286a915cf",
            "shioaji",
        )
    } else if cfg!(target_os = "macos") {
        (
            "https://github.com/Sinotrade/Shioaji/releases/download/v1.8.1/shioaji-v1.8.1-macOS-x86_64.tar.gz",
            20_566_606,
            "19675363482346d7bc83c741f404cf6e23755e3cae3764a6d2707de4e71dc2b0",
            "shioaji",
        )
    } else {
        return None;
    };
    Some(Package {
        version: "1.8.1",
        url,
        bytes,
        sha256,
        exe,
    })
}

/// Why the service could not be started. The UI translates these.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(rename_all = "snake_case")]
pub enum StartError {
    #[error("the Shioaji service is not installed")]
    NotInstalled,
    #[error("SinoPac does not accept the API key")]
    InvalidKey,
    #[error("the account has not finished SinoPac's API agreement or test")]
    OnboardingIncomplete,
    /// Often security software that inspects web traffic, such as AdGuard.
    /// It has to let the program at `program_path` through.
    #[error("the Shioaji service cannot reach SinoPac")]
    Unreachable,
    #[error("the Shioaji service was started too often today")]
    TooManyStarts,
    #[error("the Shioaji service did not start")]
    Failed,
}

impl From<StartError> for AdapterError {
    fn from(e: StartError) -> Self {
        match e {
            StartError::NotInstalled => AdapterError::ServiceNotInstalled,
            StartError::InvalidKey => AdapterError::InvalidKey,
            StartError::TooManyStarts => AdapterError::RateLimited,
            StartError::Unreachable => AdapterError::Network(e.to_string()),
            StartError::OnboardingIncomplete | StartError::Failed => {
                AdapterError::Rejected(e.to_string())
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    /// Not needed right now; it starts by itself.
    Stopped,
    Starting,
    Running,
    /// See `problem`.
    Failed,
}

/// What the settings UI shows (`get_shioaji_service`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceState {
    /// Whether SinoPac publishes the program for this computer.
    pub available: bool,
    pub installed: bool,
    pub version: Option<&'static str>,
    pub download_url: Option<&'static str>,
    pub download_bytes: Option<u64>,
    /// The installed program, to allow in security software.
    pub program_path: Option<PathBuf>,
    pub phase: Phase,
    pub problem: Option<StartError>,
}

struct Running {
    process: Guarded,
    base: String,
}

struct Current {
    key: Secret,
    running: Arc<Running>,
}

/// Keeps the service up while something uses it.
pub(crate) struct Lease {
    running: Arc<Running>,
    service: Weak<Service>,
}

impl Drop for Lease {
    fn drop(&mut self) {
        let (running, service) = (self.running.clone(), self.service.clone());
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                tokio::time::sleep(LINGER).await;
                if let Some(service) = service.upgrade() {
                    service.stop_if_unused(running);
                }
            });
        }
    }
}

/// The one Shioaji service Tickerscape manages.
pub struct Service {
    install: Install,
    /// Held while starting, so two callers never start two programs.
    starting: tokio::sync::Mutex<()>,
    current: Mutex<Option<Current>>,
    last: Mutex<(Phase, Option<StartError>)>,
    starts: Mutex<VecDeque<Instant>>,
    http: reqwest::Client,
}

impl Service {
    /// `dir` is where the program is installed.
    pub fn new(dir: PathBuf) -> Self {
        Self::with_package(dir, package())
    }

    fn with_package(dir: PathBuf, package: Option<Package>) -> Self {
        Self {
            install: Install::new(dir, package),
            starting: tokio::sync::Mutex::default(),
            current: Mutex::default(),
            last: Mutex::new((Phase::Stopped, None)),
            starts: Mutex::default(),
            http: crate::shioaji::local_client(),
        }
    }

    pub fn state(&self) -> ServiceState {
        let package = self.install.package();
        let (mut phase, problem) = *lock(&self.last);
        if phase == Phase::Running && !self.is_running() {
            phase = Phase::Stopped;
        }
        ServiceState {
            available: package.is_some(),
            installed: self.is_installed(),
            program_path: self.install.exe(),
            version: package.map(|p| p.version),
            download_url: package.map(|p| p.url),
            download_bytes: package.map(|p| p.bytes),
            phase,
            problem,
        }
    }

    pub fn is_installed(&self) -> bool {
        self.install.exe().is_some()
    }

    /// Downloads SinoPac's program. `progress` gets the bytes received so far.
    pub async fn install(&self, progress: impl Fn(u64) + Send) -> Result<(), InstallError> {
        self.install.install(progress).await?;
        *lock(&self.last) = (Phase::Stopped, None);
        Ok(())
    }

    /// Stops and removes the program. The user's key and account stay as they are.
    pub async fn uninstall(&self) -> Result<(), InstallError> {
        let _starting = self.starting.lock().await;
        self.stop();
        let mut tries = 0;
        loop {
            // Windows keeps the file locked for a moment after the program ends.
            match self.install.remove().await {
                Err(InstallError::Disk(_)) if tries < 20 => {
                    tries += 1;
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
                done => return done,
            }
        }
    }

    /// Ends the service now, whoever is using it.
    pub fn stop(&self) {
        // Streams hold the program too, so dropping our share is not enough.
        if let Some(current) = lock(&self.current).take() {
            current.running.process.stop();
        }
        *lock(&self.last) = (Phase::Stopped, None);
    }

    fn stop_if_unused(&self, running: Arc<Running>) {
        let mut current = lock(&self.current);
        let ours = current
            .as_ref()
            .is_some_and(|c| Arc::ptr_eq(&c.running, &running));
        // One share is `current`'s, the other is our argument.
        if ours && Arc::strong_count(&running) == 2 {
            *current = None;
        }
    }

    fn is_running(&self) -> bool {
        lock(&self.current)
            .as_ref()
            .is_some_and(|c| c.running.process.exited().is_none())
    }

    /// The service logged in with `key`, started if necessary.
    pub(crate) async fn endpoint(self: &Arc<Self>, key: &Secret) -> Result<Endpoint, StartError> {
        if !well_formed(key) {
            return Err(StartError::InvalidKey);
        }
        let _starting = self.starting.lock().await;
        if let Some(endpoint) = self.reuse(key) {
            return Ok(endpoint);
        }
        *lock(&self.last) = (Phase::Starting, None);
        // If the caller gives up, do not stay "starting" forever.
        let mut outcome = Outcome(self, (Phase::Stopped, None));
        match self.start(key).await {
            Ok(running) => {
                outcome.1 = (Phase::Running, None);
                // The previous program, if any, ends with its last user.
                *lock(&self.current) = Some(Current {
                    key: key.clone(),
                    running: Arc::new(running),
                });
            }
            Err(e) => {
                tracing::warn!("{e}");
                outcome.1 = (Phase::Failed, Some(e));
                return Err(e);
            }
        }
        self.reuse(key).ok_or(StartError::Failed)
    }

    /// Returns an endpoint for the already-running managed service matching
    /// `key`, without starting a new process or logging in again.
    pub(crate) fn running_endpoint(self: &Arc<Self>, key: &Secret) -> Option<Endpoint> {
        self.reuse(key)
    }

    fn reuse(self: &Arc<Self>, key: &Secret) -> Option<Endpoint> {
        let current = lock(&self.current);
        let current = current.as_ref()?;
        if current.key != *key || current.running.process.exited().is_some() {
            return None;
        }
        let lease = Lease {
            running: current.running.clone(),
            service: Arc::downgrade(self),
        };
        let base = &current.running.base;
        let endpoint = Endpoint::new(base, self.http.clone());
        Some(endpoint.managed(key.clone(), lease))
    }

    async fn start(&self, key: &Secret) -> Result<Running, StartError> {
        let exe = self.install.exe().ok_or(StartError::NotInstalled)?;
        self.count_start()?;
        let failed = |what: &str, e: std::io::Error| {
            tracing::warn!("{what}: {e}");
            StartError::Failed
        };
        let port = free_port()
            .await
            .map_err(|e| failed("no free local port", e))?;
        let dir = work_dir(self.install.dir())
            .await
            .map_err(|e| failed("cannot prepare the service's folder", e))?;
        let process = launch(&exe, &dir, port, key)
            .map_err(|e| failed("cannot run the Shioaji program", e))?;
        let base = format!("http://127.0.0.1:{port}");
        let endpoint = Endpoint::new(&base, self.http.clone());

        let deadline = Instant::now() + START_TIMEOUT;
        loop {
            if process.exited().is_some() {
                return Err(diagnose(&process.last_words().await));
            }
            // Asked without the key first: should another program have taken
            // the port, ours has ended by now and the check above sees that.
            let answered = endpoint.answers().await;
            if answered && process.exited().is_none() {
                let ready = endpoint.with_key(key.clone()).is_ready().await;
                if ready {
                    return Ok(Running { process, base });
                }
            }
            if connection_timeouts(&process.output()) >= 2 {
                return Err(StartError::Unreachable);
            }
            if Instant::now() > deadline {
                tracing::warn!("the Shioaji service was not ready in time");
                return Err(StartError::Failed);
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }

    fn count_start(&self) -> Result<(), StartError> {
        let mut starts = lock(&self.starts);
        while starts.front().is_some_and(|t| t.elapsed() > DAY) {
            starts.pop_front();
        }
        if starts.len() >= MAX_STARTS_PER_DAY {
            return Err(StartError::TooManyStarts);
        }
        starts.push_back(Instant::now());
        Ok(())
    }
}

/// Records how a start ended, including when it was abandoned halfway.
struct Outcome<'a>(&'a Service, (Phase, Option<StartError>));

impl Drop for Outcome<'_> {
    fn drop(&mut self) {
        *lock(&self.0.last) = self.1;
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `<API key>:<secret>`, both base58.
fn well_formed(key: &Secret) -> bool {
    let part = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric());
    key.expose()
        .split_once(':')
        .is_some_and(|(api, secret)| part(api) && part(secret))
}

async fn free_port() -> std::io::Result<u16> {
    let probe = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    Ok(probe.local_addr()?.port())
}

/// An own folder with an empty `.env`, because the program reads the first
/// `.env` it finds here or in a parent folder.
async fn work_dir(install: &Path) -> std::io::Result<PathBuf> {
    let dir = install.join("run");
    tokio::fs::create_dir_all(&dir).await?;
    tokio::fs::write(dir.join(".env"), "").await?;
    Ok(dir)
}

fn launch(exe: &Path, dir: &Path, port: u16, key: &Secret) -> std::io::Result<Guarded> {
    let (api, secret) = key.expose().split_once(':').unwrap_or_default();
    let address = format!("127.0.0.1:{port}");
    Guarded::spawn(
        exe,
        &["server", "start", "--production", "--auth", "--no-open"],
        dir,
        "SJ_",
        &[
            ("SJ_HTTP_ADDR", &address),
            ("SJ_PRODUCTION", "true"),
            ("SJ_API_KEY", api),
            ("SJ_SEC_KEY", secret),
        ],
    )
}

/// The program retries forever, once every 10 seconds, when SinoPac cannot be reached.
fn connection_timeouts(output: &str) -> usize {
    let failed =
        |line: &&str| line.contains("solClient_session_connect") && line.contains("timed out");
    output.lines().filter(failed).count()
}

/// Recognizes why the program ended. Its output contains the API key, so only
/// the conclusion leaves this function.
fn diagnose(output: &str) -> StartError {
    let text = output.to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| text.contains(w));
    if has(&["not acceptable"]) {
        StartError::OnboardingIncomplete
    } else if has(&["login validation error", "error code: 40"]) {
        StartError::InvalidKey
    } else {
        StartError::Failed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "AbCdEf123456:ZyXwVu987654";

    #[test]
    fn accepts_only_a_key_and_secret_pair() {
        assert!(well_formed(&Secret::new(KEY)));
        for bad in [
            "", ":", "only-one", "abc:", ":abc", "a b:c", "a:b:c", "a:b\n",
        ] {
            assert!(!well_formed(&Secret::new(bad)), "{bad:?}");
        }
    }

    /// Texts printed by Shioaji 1.8.1, with made-up keys.
    #[test]
    fn recognizes_why_the_program_ended() {
        let refused = "Error: Authentication failed: Shioaji error Request #P2P/x/LOGINING/_ error code: 400, detail: key: AbCdEf123456 not exist.";
        assert_eq!(diagnose(refused), StartError::InvalidKey);
        let malformed = "Error: Authentication failed: login validation error: invalid secret_key (expected 32 bytes after base58 decode, got 8)";
        assert_eq!(diagnose(malformed), StartError::InvalidKey);
        assert_eq!(diagnose("address already in use"), StartError::Failed);
        assert_eq!(diagnose(""), StartError::Failed);
        let blocked = "12.438 2026 solClientCondition.c:385 (0000710c) solClient_session_connect for context 0, timed out waiting for wait for context cmd to complete\n";
        assert_eq!(connection_timeouts(&blocked.repeat(2)), 2);
        assert_eq!(connection_timeouts(refused), 0);
    }

    #[test]
    fn states_use_the_contract_codes() {
        let dir = std::env::temp_dir().join("tickerscape-not-installed");
        let state = serde_json::to_value(Service::with_package(dir, None).state()).unwrap();
        assert_eq!(
            state,
            serde_json::json!({
                "available": false, "installed": false, "version": null,
                "downloadUrl": null, "downloadBytes": null, "programPath": null,
                "phase": "stopped", "problem": null
            })
        );
        let codes = [
            (StartError::NotInstalled, "not_installed"),
            (StartError::InvalidKey, "invalid_key"),
            (StartError::OnboardingIncomplete, "onboarding_incomplete"),
            (StartError::Unreachable, "unreachable"),
            (StartError::TooManyStarts, "too_many_starts"),
            (StartError::Failed, "failed"),
        ];
        for (error, code) in codes {
            assert_eq!(serde_json::to_value(error).unwrap(), code);
        }
    }

    #[tokio::test]
    async fn needs_the_program_first() {
        let dir = tempfile::tempdir().unwrap();
        let service = Arc::new(Service::with_package(dir.path().into(), None));
        let refused = service.endpoint(&Secret::new(KEY)).await.err();
        assert_eq!(refused, Some(StartError::NotInstalled));
        assert_eq!(service.state().phase, Phase::Failed);
        assert_eq!(service.state().problem, refused);
    }

    #[tokio::test(start_paused = true)]
    async fn limits_starts_per_day() {
        let service = Service::with_package(std::env::temp_dir(), None);
        for _ in 0..MAX_STARTS_PER_DAY {
            service.count_start().unwrap();
        }
        assert_eq!(service.count_start(), Err(StartError::TooManyStarts));
        tokio::time::advance(DAY + Duration::from_secs(1)).await;
        assert_eq!(service.count_start(), Ok(()));
    }

    /// Downloads the real program (about 20 MB) and starts it with made-up keys:
    /// `cargo test -p tickerscape-providers -- --ignored official_program`.
    #[tokio::test]
    #[ignore = "downloads SinoPac's program"]
    async fn official_program_installs_and_refuses_a_bad_key() {
        let dir = tempfile::tempdir().unwrap();
        let service = Arc::new(Service::new(dir.path().join("shioaji")));
        service.install(|_| {}).await.unwrap();
        assert!(service.is_installed());

        let malformed = service.endpoint(&Secret::new(KEY)).await.err();
        assert_eq!(malformed, Some(StartError::InvalidKey));
        // 32 bytes each, as SinoPac expects, but not a key anybody has.
        let unknown = format!("{}:{}", "7".repeat(44), "8".repeat(44));
        let refused = service.endpoint(&Secret::new(unknown)).await.err();
        // Security software on this computer may keep the program offline.
        assert!(
            matches!(
                refused,
                Some(StartError::InvalidKey | StartError::Unreachable)
            ),
            "{refused:?}"
        );
        println!("made-up key: {refused:?}");

        service.uninstall().await.unwrap();
        assert!(!service.is_installed());
    }
}
