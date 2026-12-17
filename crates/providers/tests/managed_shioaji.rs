//! The managed Shioaji service from start to stop, against a stand-in.
//!
//! This file is its own `main`: Tickerscape starts a copy of the compiled test
//! as if it were SinoPac's program, and that copy answers like the real one.

#![allow(clippy::unwrap_used, clippy::expect_used)] // A test.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tickerscape_hub::DataHub;
use tickerscape_provider::{
    AdapterError, AssetId, ProviderAdapter, ProviderTestResult, Quote, Secret,
};
use tickerscape_providers::shioaji::Shioaji;
use tickerscape_providers::shioaji_service::{Phase, Service, StartError};

const GOOD: &str = "GoodKey123:GoodSecret456";

fn main() {
    if std::env::args().nth(1).as_deref() == Some("server") {
        return stand_in::run();
    }
    // `cargo test -- --ignored` and name filters are for the other tests.
    if std::env::args().len() > 1 {
        return;
    }
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(whole_life());
    runtime.block_on(watched_by_the_hub());
    println!("managed Shioaji service: ok");
}

fn install_stand_in(dir: &Path) {
    let version = dir.join("1.8.1");
    std::fs::create_dir_all(&version).unwrap();
    let exe = format!("shioaji{}", std::env::consts::EXE_SUFFIX);
    std::fs::copy(std::env::current_exe().unwrap(), version.join(exe)).unwrap();
}

/// What the stand-in wrote down: one line per start, one per subscription change.
fn journal(dir: &Path) -> Vec<String> {
    let text = std::fs::read_to_string(dir.join("run/journal")).unwrap_or_default();
    text.lines().map(String::from).collect()
}

fn starts(dir: &Path) -> usize {
    journal(dir).iter().filter(|l| *l == "start").count()
}

async fn next(rx: &mut tokio::sync::mpsc::Receiver<Quote>) -> Quote {
    let wait = tokio::time::timeout(Duration::from_secs(20), rx.recv());
    wait.await.expect("no quote").expect("stream ended")
}

async fn whole_life() {
    let home = tempfile::tempdir().unwrap();
    let dir: PathBuf = home.path().join("shioaji");
    let service = Arc::new(Service::new(dir.clone()));
    if !service.state().available {
        return; // SinoPac has no build for this system.
    }
    // Nothing may reach a real service on this computer.
    let adapter = Shioaji::new("http://127.0.0.1:9", service.clone());
    let key = Secret::new(GOOD);
    let asset: AssetId = "TWSE:2330".parse().unwrap();

    assert_eq!(
        adapter.test(Some(&key)).await.unwrap(),
        ProviderTestResult::ServiceNotInstalled
    );
    install_stand_in(&dir);
    assert!(service.state().installed);

    // A refused key is reported, and nothing keeps running.
    let bad = Secret::new("BadKey123:BadSecret456");
    assert_eq!(
        adapter.test(Some(&bad)).await.unwrap(),
        ProviderTestResult::InvalidKey
    );
    assert_eq!(service.state().phase, Phase::Failed);
    assert_eq!(service.state().problem, Some(StartError::InvalidKey));

    // A good key starts it once; streaming then uses the same program.
    let ok = adapter.test(Some(&key)).await.unwrap();
    assert!(
        matches!(ok, ProviderTestResult::Ok { realtime: true, .. }),
        "{ok:?}"
    );
    assert_eq!(service.state().phase, Phase::Running);
    adapter.set_key(Some(key.clone()));
    let before = starts(&dir);
    let (tx, mut rx) = tokio::sync::mpsc::channel(16);
    let stream = adapter
        .subscribe(std::slice::from_ref(&asset), tx)
        .await
        .unwrap();
    assert_eq!(next(&mut rx).await.price.to_string(), "2000", "snapshot");
    assert_eq!(next(&mut rx).await.price.to_string(), "2010", "live");
    assert_eq!(starts(&dir), before, "started again");

    // Trying a wrong key meanwhile leaves the running stream alone.
    assert_eq!(
        adapter.test(Some(&bad)).await.unwrap(),
        ProviderTestResult::InvalidKey
    );
    while rx.try_recv().is_ok() {}
    next(&mut rx).await;

    // A new watchlist: the old stream unsubscribes before the new one subscribes.
    let other: AssetId = "TWSE:2317".parse().unwrap();
    drop(stream);
    let (tx, mut rx) = tokio::sync::mpsc::channel(16);
    let stream = adapter.subscribe(&[asset, other], tx).await.unwrap();
    next(&mut rx).await;
    next(&mut rx).await;
    next(&mut rx).await;
    let mut changes = journal(&dir);
    changes.retain(|line| line != "start");
    changes.dedup(); // A request may be repeated after a lost connection.
    assert_eq!(
        changes,
        [
            "subscribe 2330",
            "unsubscribe 2330",
            "subscribe 2330",
            "subscribe 2317"
        ]
    );

    // Removing the key ends the program at once, even with a stream open.
    adapter.set_key(None);
    assert_eq!(service.state().phase, Phase::Stopped);
    drop(stream);
    service.uninstall().await.unwrap();
    assert!(!service.state().installed);
    let refused = adapter.search("2330").await;
    assert!(matches!(refused, Err(AdapterError::Network(_))));
}

/// The hub's periodic checks never log in. After a wrong key nothing does until
/// the user acts; after a crash the adapter's own stream does, once.
async fn watched_by_the_hub() {
    let home = tempfile::tempdir().unwrap();
    let dir: PathBuf = home.path().join("shioaji");
    let service = Arc::new(Service::new(dir.clone()));
    if !service.state().available {
        return;
    }
    install_stand_in(&dir);
    let adapter = Arc::new(Shioaji::new("http://127.0.0.1:9", service.clone()));
    // Every check finds the stream silent.
    let mut hub = DataHub::with_timeouts(1, 0);
    hub.register(adapter.clone());
    let mut quotes = hub.quotes();
    let watchlist: [AssetId; 1] = ["TWSE:2330".parse().unwrap()];

    adapter.set_key(Some(Secret::new("BadKey123:BadSecret456")));
    assert!(hub.set_watchlist(&watchlist).await.is_empty());
    until(|| service.state().problem == Some(StartError::InvalidKey)).await;
    for _ in 0..20 {
        hub.check_health_and_reconcile(far_future()).await;
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(starts(&dir), 1, "a wrong key was tried again");

    adapter.set_key(Some(Secret::new(GOOD)));
    assert!(hub.set_watchlist(&watchlist).await.is_empty());
    let wait = Duration::from_secs(30);
    let quote = tokio::time::timeout(wait, quotes.recv()).await;
    quote.expect("no quote").unwrap();
    assert_eq!(starts(&dir), 2);

    std::fs::write(dir.join("run/crash"), "").unwrap();
    until(|| !dir.join("run/crash").exists()).await;
    until(|| service.state().phase == Phase::Stopped).await;
    for _ in 0..20 {
        hub.check_health_and_reconcile(far_future()).await;
    }
    assert_eq!(starts(&dir), 2, "a check started the program");
    until(|| starts(&dir) == 3).await;
    while quotes.try_recv().is_ok() {}
    let quote = tokio::time::timeout(wait, quotes.recv()).await;
    quote.expect("did not recover").unwrap();
    // What lets the hub switch back from a backup.
    let health = adapter.probe().await.unwrap();
    assert!(
        matches!(health, ProviderTestResult::Ok { .. }),
        "{health:?}"
    );
    assert_eq!(starts(&dir), 3);

    adapter.set_key(None);
    drop(hub);
    service.uninstall().await.unwrap();
}

/// Long enough from now to make any stream look silent.
fn far_future() -> i64 {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    now.unwrap().as_millis() as i64 + 60_000
}

async fn until(done: impl Fn() -> bool) {
    for _ in 0..1500 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("waited too long");
}

mod stand_in {
    use super::*;

    fn note(line: &str) {
        let file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open("journal");
        writeln!(file.unwrap(), "{line}").unwrap();
    }

    pub fn run() {
        note("start");
        let args: Vec<String> = std::env::args().collect();
        for needed in ["start", "--production", "--auth", "--no-open"] {
            assert!(args.iter().any(|a| a == needed), "{needed} is missing");
        }
        let var = |name| std::env::var(name).unwrap();
        let token = format!("{}:{}", var("SJ_API_KEY"), var("SJ_SEC_KEY"));
        if token != GOOD {
            eprintln!("Error: Authentication failed: error code: 400, detail: key not exist.");
            std::process::exit(1);
        }
        // Output nobody reads must not block the program.
        println!("{}", "x".repeat(200_000));
        let server = TcpListener::bind(var("SJ_HTTP_ADDR")).unwrap();
        for socket in server.incoming().flatten() {
            let token = token.clone();
            std::thread::spawn(move || answer(socket, &token));
        }
    }

    fn answer(mut socket: TcpStream, token: &str) -> Option<()> {
        let mut reader = BufReader::new(socket.try_clone().ok()?);
        let mut request = String::new();
        reader.read_line(&mut request).ok()?;
        let (mut authorized, mut length) = (false, 0);
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).ok()?;
            let Some((name, value)) = line.trim_end().split_once(": ") else {
                break;
            };
            match name.to_ascii_lowercase().as_str() {
                "authorization" => authorized = value == format!("Bearer {token}"),
                "content-length" => length = value.parse().ok()?,
                _ => {}
            }
        }
        let mut body = vec![0; length];
        reader.read_exact(&mut body).ok()?;
        let body = String::from_utf8(body).ok()?;
        let path = request.split(' ').nth(1)?;
        let reply = match path {
            _ if !authorized => {
                let _ = socket.write_all(
                    b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}",
                );
                return None;
            }
            "/api/v1/info" => r#"{"name":"Shioaji API Server","simulation":false}"#.to_string(),
            "/api/v1/health" => r#"{"status":"healthy","token_stale":false}"#.to_string(),
            "/api/v1/data/snapshots" => {
                let rows: Vec<String> = ["2330", "2317"]
                    .iter()
                    .filter(|code| body.contains(**code))
                    .map(|code| format!(r#"{{"datetime":"2026-12-15T14:30:00","code":"{code}","exchange":"TSE","close":2000.0,"change_price":-50.0,"total_volume":1}}"#))
                    .collect();
                format!("[{}]", rows.join(","))
            }
            "/api/v1/stream/subscribe" | "/api/v1/stream/unsubscribe" => {
                let action = path.rsplit('/').next()?;
                let code = if body.contains("2330") {
                    "2330"
                } else {
                    "2317"
                };
                note(&format!("{action} {code}"));
                "{}".to_string()
            }
            "/api/v1/stream/data" => {
                socket
                    .write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n")
                    .ok()?;
                loop {
                    if std::fs::remove_file("crash").is_ok() {
                        std::process::exit(3);
                    }
                    let tick = r#"{"code":"2330","date":"2026-12-15","time":"09:30:01.25","close":"2010","price_chg":"-40","total_volume":5}"#;
                    write!(socket, "event: tick_stk\ndata: {tick}\n\n").ok()?;
                    std::thread::sleep(Duration::from_millis(200));
                }
            }
            _ => panic!("unexpected request {path}"),
        };
        let head = "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\nconnection: close";
        write!(
            socket,
            "{head}\r\ncontent-length: {}\r\n\r\n{reply}",
            reply.len()
        )
        .ok()
    }
}
