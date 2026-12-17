//! A child process that ends with Tickerscape.
//!
//! Windows ties it to a job object. Elsewhere a small `sh` script sits in
//! between and watches a pipe from Tickerscape: when a line arrives or the pipe
//! closes, for whatever reason, the script stops the program.

use std::io;
use std::path::Path;
use std::process::{ExitStatus, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::{Child, Command};
use tokio::task::JoinHandle;

/// How much of the program's latest output is kept.
const TAIL: usize = 8 * 1024;

#[cfg(not(target_os = "windows"))]
const LEASH: &str = r#"
exec 3<&0
"$0" "$@" </dev/null 3<&- &
program=$!
(
  read -r _ <&3
  kill "$program"
  sleep 3
  kill -9 "$program"
) >/dev/null 2>&1 &
exec 3<&-
wait "$program"
"#;

/// Dropping this ends the program.
pub struct Guarded {
    child: Mutex<Child>,
    output: Arc<Mutex<Vec<u8>>>,
    readers: Vec<JoinHandle<()>>,
    #[cfg(target_os = "windows")]
    job: Mutex<Option<crate::job::Job>>,
    #[cfg(not(target_os = "windows"))]
    leash: Mutex<Option<tokio::process::ChildStdin>>,
}

impl Guarded {
    /// Starts `exe` without a window. Variables whose name starts with
    /// `own_prefix` are not inherited, so only those in `env` apply.
    pub fn spawn(
        exe: &Path,
        args: &[&str],
        dir: &Path,
        own_prefix: &str,
        env: &[(&str, &str)],
    ) -> io::Result<Self> {
        let mut command = Self::command(exe);
        command.args(args).current_dir(dir);
        for (name, _) in std::env::vars_os() {
            if name.to_string_lossy().starts_with(own_prefix) {
                command.env_remove(name);
            }
        }
        command.envs(env.iter().copied());
        command.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = command.spawn()?;

        let output = Arc::new(Mutex::new(Vec::new()));
        let mut readers = Vec::new();
        if let Some(pipe) = child.stdout.take() {
            readers.push(tokio::spawn(keep_tail(pipe, output.clone())));
        }
        if let Some(pipe) = child.stderr.take() {
            readers.push(tokio::spawn(keep_tail(pipe, output.clone())));
        }
        Ok(Self {
            #[cfg(target_os = "windows")]
            job: {
                let handle = child
                    .raw_handle()
                    .ok_or_else(|| io::Error::other("exited"))?;
                match crate::job::Job::holding(handle) {
                    Ok(job) => Mutex::new(Some(job)),
                    Err(e) => {
                        // Never leave an unguarded program behind.
                        let _ = child.start_kill();
                        return Err(e);
                    }
                }
            },
            #[cfg(not(target_os = "windows"))]
            leash: Mutex::new(child.stdin.take()),
            child: Mutex::new(child),
            output,
            readers,
        })
    }

    #[cfg(target_os = "windows")]
    fn command(exe: &Path) -> Command {
        let mut command = Command::new(exe);
        command
            .creation_flags(crate::CREATE_NO_WINDOW)
            .stdin(Stdio::null());
        command
    }

    #[cfg(not(target_os = "windows"))]
    fn command(exe: &Path) -> Command {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", LEASH]).arg(exe).stdin(Stdio::piped());
        command
    }

    /// Ends the program now. Dropping does the same.
    pub fn stop(&self) {
        #[cfg(target_os = "windows")]
        drop(
            self.job
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take(),
        );
        #[cfg(not(target_os = "windows"))]
        {
            let leash = self
                .leash
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take();
            // Closing the pipe is not enough on macOS: a program started at the
            // same moment can inherit our end and keep it open.
            if let Some(Ok(pipe)) = leash.map(|l| l.into_owned_fd()) {
                let _ = io::Write::write_all(&mut std::fs::File::from(pipe), b"\n");
            }
        }
    }

    /// The exit status once the program has ended by itself.
    pub fn exited(&self) -> Option<ExitStatus> {
        let mut child = self.child.lock().unwrap_or_else(PoisonError::into_inner);
        child.try_wait().ok().flatten()
    }

    /// The latest output. It may contain secrets: look for known texts in it,
    /// but never log or show it.
    pub fn output(&self) -> String {
        let output = self.output.lock().unwrap_or_else(PoisonError::into_inner);
        String::from_utf8_lossy(&output).into_owned()
    }

    /// [`Self::output`] of a program that has ended, complete to the last line.
    pub async fn last_words(mut self) -> String {
        for reader in self.readers.drain(..) {
            let _ = tokio::time::timeout(Duration::from_secs(1), reader).await;
        }
        self.output()
    }
}

impl Drop for Guarded {
    fn drop(&mut self) {
        self.stop();
    }
}

async fn keep_tail(mut pipe: impl AsyncRead + Unpin, output: Arc<Mutex<Vec<u8>>>) {
    let mut buffer = [0; 4096];
    // Reading to the end matters: a full pipe would block the program.
    while let Ok(n) = pipe.read(&mut buffer).await {
        if n == 0 {
            return;
        }
        let mut output = output.lock().unwrap_or_else(PoisonError::into_inner);
        output.extend_from_slice(&buffer[..n]);
        let excess = output.len().saturating_sub(TAIL);
        output.drain(..excess);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `(program, arguments)` that run a command line.
    fn shell(line: &str) -> (&'static Path, Vec<String>) {
        if cfg!(target_os = "windows") {
            let exe = Path::new(r"C:\Windows\System32\cmd.exe");
            (exe, vec!["/d".into(), "/c".into(), line.into()])
        } else {
            (Path::new("/bin/sh"), vec!["-c".into(), line.into()])
        }
    }

    fn run(line: &str, dir: &Path, env: &[(&str, &str)]) -> Guarded {
        let (exe, args) = shell(line);
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        Guarded::spawn(exe, &args, dir, "TSTEST_", env).unwrap()
    }

    async fn exit_code(p: &Guarded) -> Option<i32> {
        for _ in 0..100 {
            if let Some(status) = p.exited() {
                return status.code();
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("still running");
    }

    #[tokio::test]
    async fn reports_exit_code_and_output() {
        let dir = tempfile::tempdir().unwrap();
        std::env::set_var("TSTEST_INHERITED", "leaked");
        let line = if cfg!(target_os = "windows") {
            "echo [%TSTEST_GIVEN%] [%TSTEST_INHERITED%]& echo problem 1>&2& exit 7"
        } else {
            "echo \"[$TSTEST_GIVEN] [$TSTEST_INHERITED]\"; echo problem >&2; exit 7"
        };
        let p = run(line, dir.path(), &[("TSTEST_GIVEN", "passed on")]);
        assert_eq!(exit_code(&p).await, Some(7));
        let text = p.last_words().await;
        assert!(text.contains("[passed on]"), "{text}");
        assert!(text.contains("problem"), "{text}");
        assert!(!text.contains("leaked"), "{text}");
    }

    /// Appends to a file several times a second until it is stopped.
    fn ticking() -> &'static str {
        if cfg!(target_os = "windows") {
            "for /l %i in (1,1,100) do @(echo x>> ticks& ping -n 2 127.0.0.1 >nul)"
        } else {
            "while true; do echo x >> ticks; sleep 0.2; done"
        }
    }

    async fn assert_stops(ticks: &Path, stop: impl FnOnce()) {
        let size = || std::fs::metadata(ticks).map_or(0, |m| m.len());
        for _ in 0..100 {
            if size() > 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(size() > 0, "never started");
        stop();
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let before = size();
        tokio::time::sleep(Duration::from_millis(2500)).await;
        assert_eq!(size(), before, "still running");
    }

    #[tokio::test]
    async fn dropping_stops_the_program() {
        let dir = tempfile::tempdir().unwrap();
        let p = run(ticking(), dir.path(), &[]);
        assert!(p.exited().is_none());
        assert_stops(&dir.path().join("ticks"), || drop(p)).await;
    }

    #[tokio::test]
    async fn stops_on_request() {
        let dir = tempfile::tempdir().unwrap();
        let p = run(ticking(), dir.path(), &[]);
        assert_stops(&dir.path().join("ticks"), || p.stop()).await;
        assert!(p.exited().is_some());
        p.stop();
    }

    /// On macOS another program can inherit our end of the pipe by accident.
    #[cfg(not(target_os = "windows"))]
    #[tokio::test]
    async fn stops_even_if_another_program_holds_the_pipe() {
        let dir = tempfile::tempdir().unwrap();
        let p = run(ticking(), dir.path(), &[]);
        let copy = {
            use std::os::fd::AsFd;
            let leash = p.leash.lock().unwrap();
            leash
                .as_ref()
                .unwrap()
                .as_fd()
                .try_clone_to_owned()
                .unwrap()
        };
        assert_stops(&dir.path().join("ticks"), || drop(p)).await;
        drop(copy);
    }

    /// Runs this test binary again as a stand-in for Tickerscape, kills it the
    /// hard way, and checks that the program it started is gone too.
    #[tokio::test]
    async fn a_crash_stops_the_program_too() {
        const ROLE: &str = "TICKERSCAPE_TEST_CRASH_DIR";
        if let Some(dir) = std::env::var_os(ROLE) {
            let _program = run(ticking(), Path::new(&dir), &[]);
            tokio::time::sleep(Duration::from_secs(60)).await;
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let mut app = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "process::tests::a_crash_stops_the_program_too"])
            .env(ROLE, dir.path())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        assert_stops(&dir.path().join("ticks"), || {
            app.kill().unwrap();
            app.wait().unwrap();
        })
        .await;
    }
}
