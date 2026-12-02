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

use super::no_window::NoWindow;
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
        // Inside QA Tool's own folder, so uninstalling QA Tool removes Samsung's tools with it.
        super::samsung_tizen::bundled_studio_dir()
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\tizen-studio"))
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
    #[allow(unused_mut)]
    let mut studio = default_studio_dir(os, &home);

    // On Windows the folder is inside Program Files, which only an administrator may write to. The
    // setup program installs these tools while elevated; this is only the fallback for a PC where it
    // was skipped, so say so rather than letting Samsung's installer fail with a bare "access denied".
    if os == "windows" && !tizen_cli(&studio, os).exists() {
        // The folder may already exist (made by the setup) and still be read-only for this user, so
        // writing a file is the test, not creating the folder.
        let probe = studio.join(".qa-tool-write-test");
        let writable = std::fs::create_dir_all(&studio).and_then(|_| std::fs::write(&probe, b"")).is_ok();
        let _ = std::fs::remove_file(&probe);
        if !writable {
            return Err(Error::new(format!(
                "QA Tool cannot write to {}. Run the QA Tool setup again and answer Yes when it asks to install Samsung's tools.",
                studio.display()
            )));
        }
        // Now that the folder exists, spell it without spaces: Tizen Studio does not run from a path
        // with spaces (see `bundled_studio_dir`).
        #[cfg(windows)]
        if let Some(short) = super::samsung_tizen::short_path(&studio) {
            studio = PathBuf::from(short);
        }
    }

    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| Error::new(format!("No cache directory: {e}")))?
        .join("tizen-studio-installer");
    std::fs::create_dir_all(&dir)?;
    let installer = dir.join(&file);

    let started = Instant::now();
    let log_path = dir.join("install.log");
    if tizen_cli(&studio, os).exists() {
        // Only the Windows runtime (below) may be what is missing: do not reinstall Studio over itself.
        send(&on_progress, "installing", "Tizen Studio is already installed", 95);
    } else {
        download(&format!("{BASE_URL}{file}"), &installer, &on_progress).await?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&installer, std::fs::Permissions::from_mode(0o755))?;
        }

        let result = run_installer(&installer, &studio, &log_path, started, &on_progress).await;
        let _ = std::fs::remove_file(&installer);
        result?;
    }

    send(&on_progress, "installing", "Installing the Visual C++ runtime that Device Manager needs", 96);
    ensure_vc_runtime(&app).await?;

    send(&on_progress, "verifying", "Checking the install", 98);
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

// ── Visual C++ 2013 runtime (Windows) ────────────────────────────────────────

/// What `vcredist_x64.exe` exits with when the runtime is there afterwards: 0 installed, 1638 a
/// same or newer one is already installed, 3010 installed but a restart is pending.
fn redist_ok(code: i32) -> bool {
    matches!(code, 0 | 1638 | 3010)
}

/// Whether the 32-bit Visual C++ 2013 runtime (`msvcr120.dll`) is on this computer. Always true off
/// Windows. Device Manager and Samsung's sdb.exe are 32-bit programs, so it is the *x86* runtime that
/// counts: on 64-bit Windows that one lives in `SysWOW64` (`System32` holds the 64-bit one, which
/// does not help them — Device Manager still died with "MSVCR120.dll was not found" while it was there).
pub(crate) fn vc_runtime_installed() -> bool {
    #[cfg(windows)]
    {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let root = Path::new(&root);
        let wow64 = root.join(r"SysWOW64\msvcr120.dll");
        // No SysWOW64 folder = 32-bit Windows, where System32 holds the 32-bit runtime.
        if root.join("SysWOW64").exists() {
            wow64.exists()
        } else {
            root.join(r"System32\msvcr120.dll").exists()
        }
    }
    #[cfg(not(windows))]
    true
}

/// The Microsoft package that installs the runtime `vc_runtime_installed` looks for.
#[cfg(windows)]
const VCREDIST_FILE: &str = "vcredist_x86.exe";

/// Makes sure the Visual C++ 2013 runtime is installed — Tizen Studio's Device Manager is built
/// with it and dies with "MSVCR120.dll was not found" otherwise. Samsung's installer does not add it.
/// The setup program installs it already (`installer-hooks.nsh`); this covers a PC where it is
/// missing anyway (MSI install, runtime removed). Microsoft's own installer ships inside the app, so
/// nothing is downloaded. It needs administrator rights, so a normal run raises one UAC prompt.
pub(crate) async fn ensure_vc_runtime<R: Runtime>(app: &AppHandle<R>) -> Result<(), Error> {
    #[cfg(windows)]
    {
        if vc_runtime_installed() {
            return Ok(());
        }
        let exe = app
            .path()
            .resource_dir()
            .map_err(|e| Error::new(format!("No resource directory: {e}")))?
            .join(VCREDIST_FILE);
        if !exe.exists() {
            return Err(Error::new(format!(
                "The Visual C++ 2013 runtime installer is missing ({}). Reinstall QA Tool.",
                exe.display()
            )));
        }
        let code = run_vcredist(&exe).await?;
        if !redist_ok(code) || !vc_runtime_installed() {
            return Err(Error::new(format!(
                "The Visual C++ 2013 runtime did not install (exit code {code}). Run {} yourself as administrator.",
                exe.display()
            )));
        }
        log::info!("[Tizen install] Visual C++ 2013 runtime installed (exit code {code})");
    }
    #[cfg(not(windows))]
    let _ = app;
    Ok(())
}

/// Runs Microsoft's installer silently and returns its exit code. It needs elevation: started
/// directly it works when this process is already elevated (the per-machine setup), and otherwise
/// fails with Windows error 740, so it is started again through PowerShell's `RunAs` (one UAC prompt).
#[cfg(windows)]
async fn run_vcredist(exe: &Path) -> Result<i32, Error> {
    const ELEVATION_REQUIRED: i32 = 740;
    let args = ["/install", "/quiet", "/norestart"];
    match tokio::process::Command::new(exe).args(args).no_window().status().await {
        Ok(status) => Ok(status.code().unwrap_or(-1)),
        Err(e) if e.raw_os_error() == Some(ELEVATION_REQUIRED) => {
            let script = format!(
                "$p = Start-Process -FilePath '{}' -ArgumentList '/install','/quiet','/norestart' -Verb RunAs -Wait -PassThru; exit $p.ExitCode",
                exe.to_string_lossy().replace('\'', "''"),
            );
            let status = tokio::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script])
                .no_window()
                .status()
                .await
                .map_err(|e| Error::new(format!("Could not start the runtime installer: {e}")))?;
            Ok(status.code().unwrap_or(-1))
        }
        Err(e) => Err(Error::new(format!("Could not start {}: {e}", exe.display()))),
    }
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

/// How long the target folder must stay the same, with the Tizen CLI in it, before the install
/// counts as finished and Samsung's leftover installer process is closed.
const INSTALLER_IDLE: Duration = Duration::from_secs(60);

/// Closes the installer and the Java it started. `kill` alone ends only the launcher on Windows.
async fn close_installer(child: &mut tokio::process::Child) {
    #[cfg(windows)]
    {
        if let Some(pid) = child.id() {
            let _ = tokio::process::Command::new("taskkill")
                .args(["/T", "/F", "/PID", &pid.to_string()])
                .no_window()
                .status()
                .await;
            return;
        }
    }
    let _ = child.kill().await;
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
    cmd.no_window();

    let mut child = cmd
        .spawn()
        .map_err(|e| Error::new(format!("Could not start the installer {}: {e}", installer.display())))?;

    let studio_dir = studio.to_path_buf();
    let mut last_bytes = u64::MAX;
    let mut stable_since: Option<Instant> = None;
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
        // Run without a window, Samsung's installer finishes copying (about a minute) and then
        // never exits: its Java process idles with the files complete (seen 2026-11-29, nine
        // minutes). So "the tools are there and the folder stopped growing for a minute" is done.
        if tizen_cli(studio, std::env::consts::OS).exists() {
            if bytes != last_bytes {
                last_bytes = bytes;
                stable_since = None;
            } else if stable_since.get_or_insert_with(Instant::now).elapsed() >= INSTALLER_IDLE {
                close_installer(&mut child).await;
                return Ok(());
            }
        }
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
        // On Windows it is QA Tool's own folder (next to the program), not a fixed drive path.
        assert!(default_studio_dir("windows", r"C:\Users\x").ends_with("tizen-studio"));
        assert_eq!(default_studio_dir("macos", "/Users/x"), Path::new("/Users/x").join("tizen-studio"));
        // `studio_candidates` is what the check searches; the install must land in one of them.
        let home = "/Users/x";
        for os in ["macos", "linux", "windows"] {
            // The Windows folder is only searched on Windows.
            if os == "windows" && !cfg!(windows) {
                continue;
            }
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
    fn counts_the_exit_codes_that_leave_the_runtime_installed() {
        assert!(redist_ok(0));
        assert!(redist_ok(1638)); // a same or newer runtime is already there
        assert!(redist_ok(3010)); // installed, restart pending
        assert!(!redist_ok(1603));
        assert!(!redist_ok(-1));
    }

    #[test]
    fn only_one_install_runs_at_a_time() {
        let first = RunningGuard::acquire().unwrap();
        assert!(RunningGuard::acquire().is_err());
        drop(first);
        assert!(RunningGuard::acquire().is_ok());
    }
}
