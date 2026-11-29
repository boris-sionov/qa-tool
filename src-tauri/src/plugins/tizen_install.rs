// One-click install of the Tizen Studio CLI — the thing the Samsung requirements dialog otherwise
// only describes.
//
// Samsung's licence forbids redistributing the SDK, so nothing of Samsung's is bundled or hosted by
// us: this downloads the same CLI installer the written guide links to, from download.tizen.org to
// this machine, and runs it with `--accept-license` into the default folder the prerequisites check
// already looks in. The UI asks the user to accept the licence before it calls this.
//
// Run by hand on Windows 11 x64 on 2026-11-29: the installer unpacks its own JDK, installs about
// 422 MB in about 3 minutes and prints almost nothing, so progress here is the size of the target
// folder rather than the installer's output.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime};

use crate::error::Error;

const STUDIO_VERSION: &str = "6.1";
const BASE_URL: &str = "https://download.tizen.org/sdk/Installer/tizen-studio_6.1/";

/// Roughly what the CLI install leaves in the folder (Windows: 422 MB), to turn "bytes so far"
/// into a percentage. It is only a gauge: the bar stops at 95 % until the installer exits.
const EXPECTED_INSTALL_BYTES: u64 = 420 * 1024 * 1024;

/// The whole install, download included, is killed after this long.
const INSTALL_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// Only one install at a time: two installers writing one folder would corrupt it.
static RUNNING: AtomicBool = AtomicBool::new(false);

struct RunningGuard;

impl RunningGuard {
    fn acquire() -> Result<Self, Error> {
        if RUNNING.swap(true, Ordering::SeqCst) {
            return Err(Error::new("A Tizen Studio install is already running."));
        }
        Ok(Self)
    }
}

impl Drop for RunningGuard {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct StudioInstallProgress {
    /// `downloading`, `installing`, `verifying` or `done`.
    pub step: &'static str,
    pub message: String,
    pub percent: u8,
}

/// Samsung's file name for the CLI installer on an OS.
fn installer_file(os: &str) -> Result<String, Error> {
    let (suffix, ext) = match os {
        "windows" => ("windows-64", "exe"),
        "macos" => ("macos-64", "bin"),
        "linux" => ("ubuntu-64", "bin"),
        other => return Err(Error::new(format!("No Tizen Studio installer for {other}"))),
    };
    Ok(format!("web-cli_Tizen_Studio_{STUDIO_VERSION}_{suffix}.{ext}"))
}

/// Where the installers of each OS put Tizen Studio by default — where the prerequisites check
/// (`studio_candidates`) looks.
fn default_studio_dir(os: &str, home: &str) -> PathBuf {
    if os == "windows" {
        PathBuf::from(r"C:\tizen-studio")
    } else {
        Path::new(home).join("tizen-studio")
    }
}

fn tizen_cli(studio: &Path, os: &str) -> PathBuf {
    if os == "windows" {
        studio.join(r"tools\ide\bin\tizen.bat")
    } else {
        studio.join("tools/ide/bin/tizen")
    }
}

/// Download progress as 0–50 %, the install as 50–95 %; the last 5 % is the verification.
fn download_percent(done: u64, total: Option<u64>) -> u8 {
    match total {
        Some(t) if t > 0 => (done.min(t) * 50 / t) as u8,
        _ => 0,
    }
}

fn install_percent(bytes: u64) -> u8 {
    50 + (bytes.min(EXPECTED_INSTALL_BYTES) * 45 / EXPECTED_INSTALL_BYTES) as u8
}

fn megabytes(bytes: u64) -> u64 {
    bytes / (1024 * 1024)
}

/// Total size of the files under `dir`; unreadable entries count as zero.
fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

/// The last few non-empty lines of the installer's output, for an error message.
fn tail(output: &str, lines: usize) -> String {
    let all: Vec<&str> = output.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    all[all.len().saturating_sub(lines)..].join(" | ")
}

fn send(on_progress: &Channel<StudioInstallProgress>, step: &'static str, message: impl Into<String>, percent: u8) {
    let _ = on_progress.send(StudioInstallProgress { step, message: message.into(), percent });
}

/// Downloads Tizen Studio's CLI installer and runs it, returning the folder it installed into.
/// Progress goes to `on_progress`; the UI re-runs the prerequisites check when this returns.
#[tauri::command]
pub(crate) async fn tizen_install_studio<R: Runtime>(
    app: AppHandle<R>,
    on_progress: Channel<StudioInstallProgress>,
) -> Result<String, Error> {
    let _running = RunningGuard::acquire()?;
    let os = std::env::consts::OS;
    let file = installer_file(os)?;
    let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_default();
    let studio = default_studio_dir(os, &home);

    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| Error::new(format!("No cache directory: {e}")))?
        .join("tizen-studio-installer");
    std::fs::create_dir_all(&dir)?;
    let installer = dir.join(&file);

    let started = Instant::now();
    download(&format!("{BASE_URL}{file}"), &installer, &on_progress).await?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&installer, std::fs::Permissions::from_mode(0o755))?;
    }

    let log_path = dir.join("install.log");
    let result = run_installer(&installer, &studio, &log_path, started, &on_progress).await;
    let _ = std::fs::remove_file(&installer);
    result?;

    send(&on_progress, "verifying", "Checking the install", 96);
    if !tizen_cli(&studio, os).exists() {
        return Err(Error::new(format!(
            "The installer finished but {} is missing. Installer output: {}",
            tizen_cli(&studio, os).display(),
            tail(&std::fs::read_to_string(&log_path).unwrap_or_default(), 5),
        )));
    }
    log::info!("[Tizen install] Studio {STUDIO_VERSION} installed to {}", studio.display());
    send(&on_progress, "done", "Tizen Studio installed", 100);
    Ok(studio.to_string_lossy().into_owned())
}

async fn download(url: &str, to: &Path, on_progress: &Channel<StudioInstallProgress>) -> Result<(), Error> {
    send(on_progress, "downloading", "Downloading the Tizen Studio installer", 0);
    let mut response = reqwest::Client::new()
        .get(url)
        .send()
        .await
        .map_err(|e| Error::new(format!("Could not reach {url}: {e}")))?
        .error_for_status()
        .map_err(|e| Error::new(format!("Could not download {url}: {e}")))?;
    let total = response.content_length();

    // Written to a `.part` file so a broken download is never mistaken for the installer.
    let part = to.with_extension("part");
    let mut out = std::fs::File::create(&part)?;
    let mut done = 0u64;
    let mut last_sent = Instant::now();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| Error::new(format!("Download of the installer broke off: {e}")))?
    {
        out.write_all(&chunk)?;
        done += chunk.len() as u64;
        if last_sent.elapsed() >= Duration::from_millis(300) {
            last_sent = Instant::now();
            let message = match total {
                Some(t) => format!("Downloading the Tizen Studio installer — {} of {} MB", megabytes(done), megabytes(t)),
                None => format!("Downloading the Tizen Studio installer — {} MB", megabytes(done)),
            };
            send(on_progress, "downloading", message, download_percent(done, total));
        }
    }
    out.flush()?;
    drop(out);

    if let Some(t) = total {
        if done != t {
            let _ = std::fs::remove_file(&part);
            return Err(Error::new(format!("The installer download is incomplete ({done} of {t} bytes).")));
        }
    }
    std::fs::rename(&part, to)?;
    Ok(())
}

async fn run_installer(
    installer: &Path,
    studio: &Path,
    log_path: &Path,
    started: Instant,
    on_progress: &Channel<StudioInstallProgress>,
) -> Result<(), Error> {
    send(on_progress, "installing", "Installing Tizen Studio", 50);

    let log = std::fs::File::create(log_path)?;
    let mut cmd = tokio::process::Command::new(installer);
    cmd.arg("--accept-license")
        .arg(studio)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log.try_clone()?))
        .stderr(Stdio::from(log))
        .kill_on_drop(true);
    // No console window: this is a GUI app, and the installer needs no terminal.
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

    let mut child = cmd
        .spawn()
        .map_err(|e| Error::new(format!("Could not start the installer {}: {e}", installer.display())))?;

    let studio_dir = studio.to_path_buf();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if started.elapsed() > INSTALL_TIMEOUT {
            let _ = child.kill().await;
            return Err(Error::new("The Tizen Studio install did not finish within 30 minutes."));
        }
        let dir = studio_dir.clone();
        let bytes = tokio::task::spawn_blocking(move || dir_size(&dir)).await.unwrap_or(0);
        send(
            on_progress,
            "installing",
            format!("Installing Tizen Studio — {} MB so far", megabytes(bytes)),
            install_percent(bytes),
        );
        tokio::time::sleep(Duration::from_secs(2)).await;
    };

    if status.success() {
        return Ok(());
    }
    let output = std::fs::read_to_string(log_path).unwrap_or_default();
    let rosetta = if std::env::consts::OS == "macos" && std::env::consts::ARCH == "aarch64" {
        " Tizen Studio is built for Intel Macs — install Rosetta first (softwareupdate --install-rosetta --agree-to-license)."
    } else {
        ""
    };
    Err(Error::new(format!(
        "The Tizen Studio installer failed ({status}): {}.{rosetta}",
        tail(&output, 5),
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_samsungs_cli_installer_per_os() {
        assert_eq!(installer_file("windows").unwrap(), "web-cli_Tizen_Studio_6.1_windows-64.exe");
        assert_eq!(installer_file("macos").unwrap(), "web-cli_Tizen_Studio_6.1_macos-64.bin");
        assert_eq!(installer_file("linux").unwrap(), "web-cli_Tizen_Studio_6.1_ubuntu-64.bin");
        assert!(installer_file("freebsd").is_err());
    }

    #[test]
    fn installs_where_the_prerequisites_check_looks() {
        assert_eq!(default_studio_dir("windows", r"C:\Users\x"), PathBuf::from(r"C:\tizen-studio"));
        assert_eq!(default_studio_dir("macos", "/Users/x"), Path::new("/Users/x").join("tizen-studio"));
        // `studio_candidates` is what the check searches; the install must land in one of them.
        let home = "/Users/x";
        for os in ["macos", "linux", "windows"] {
            // `join` uses the host's separator, `studio_candidates` always writes `/`.
            let dir = default_studio_dir(os, home).to_string_lossy().replace('\\', "/");
            let candidates: Vec<String> = super::super::samsung_tizen::studio_candidates(home)
                .iter()
                .map(|c| c.replace('\\', "/"))
                .collect();
            assert!(candidates.contains(&dir), "{os}: {dir}");
        }
    }

    #[test]
    fn spreads_the_bar_over_download_install_and_check() {
        assert_eq!(download_percent(0, Some(100)), 0);
        assert_eq!(download_percent(50, Some(100)), 25);
        assert_eq!(download_percent(100, Some(100)), 50);
        assert_eq!(download_percent(500, Some(100)), 50);
        assert_eq!(download_percent(10, None), 0);
        assert_eq!(install_percent(0), 50);
        assert_eq!(install_percent(EXPECTED_INSTALL_BYTES), 95);
        assert_eq!(install_percent(EXPECTED_INSTALL_BYTES * 3), 95);
    }

    #[test]
    fn keeps_the_last_lines_of_the_output() {
        assert_eq!(tail("a\n\n  b \nc\nd\n", 2), "c | d");
        assert_eq!(tail("only\n", 5), "only");
        assert_eq!(tail("", 5), "");
    }

    #[test]
    fn measures_a_folder_recursively() {
        let dir = std::env::temp_dir().join(format!("tizen-install-size-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("a/b")).unwrap();
        std::fs::write(dir.join("one"), [0u8; 10]).unwrap();
        std::fs::write(dir.join("a/b/two"), [0u8; 32]).unwrap();
        assert_eq!(dir_size(&dir), 42);
        assert_eq!(dir_size(&dir.join("missing")), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_one_install_runs_at_a_time() {
        let first = RunningGuard::acquire().unwrap();
        assert!(RunningGuard::acquire().is_err());
        drop(first);
        assert!(RunningGuard::acquire().is_ok());
    }
}
