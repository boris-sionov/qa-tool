//! Apple TV, through Xcode's `xcrun devicectl` (macOS only).
//! The log comes from Instruments' Logging template (`xcrun xctrace`, see `atv_log_start`).

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime};
use tokio::io::AsyncReadExt;
use tokio::process::{Child, Command};

use super::no_window::NoWindow;
use crate::error::Error;

/// An Apple TV this Mac has paired for development.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AtvDevice {
    pub udid: String,
    pub name: String,
    /// Marketing name, e.g. "Apple TV 4K (4th generation)".
    pub model: String,
    pub os_version: String,
    pub connected: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AtvInfo {
    pub name: String,
    pub model: String,
    pub product_type: String,
    pub os_version: String,
    pub os_build: String,
    pub serial: String,
    pub udid: String,
    pub developer_mode: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AtvApp {
    pub bundle_id: String,
    pub name: String,
    pub version: String,
    pub build: String,
    /// The app bundle's `file://` URL; its running processes' executables start with it.
    pub path: String,
}

/// `devicectl -j` wraps everything in `{"result": …}`.
fn result(json: &str) -> Result<Value, Error> {
    let value: Value = serde_json::from_str(json).map_err(|e| Error::new(format!("Unreadable devicectl output: {e}")))?;
    value.get("result").cloned().ok_or_else(|| Error::new("devicectl output has no result"))
}

fn text(value: &Value, pointer: &str) -> String {
    value.pointer(pointer).and_then(Value::as_str).unwrap_or_default().to_owned()
}

pub(crate) fn parse_devices(json: &str) -> Result<Vec<AtvDevice>, Error> {
    let result = result(json)?;
    let devices = result.get("devices").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(devices
        .iter()
        // A TV whose tunnel is down comes without `reality` and `marketingName`; it is still a real, paired TV.
        .filter(|d| text(d, "/hardwareProperties/deviceType") == "appleTV" && text(d, "/hardwareProperties/reality") != "simulated")
        .map(|d| AtvDevice {
            udid: text(d, "/hardwareProperties/udid"),
            name: text(d, "/deviceProperties/name"),
            model: Some(text(d, "/hardwareProperties/marketingName")).filter(|m| !m.is_empty()).unwrap_or_else(|| "Apple TV".into()),
            os_version: text(d, "/deviceProperties/osVersionNumber"),
            connected: text(d, "/connectionProperties/tunnelState") == "connected",
        })
        .collect())
}

pub(crate) fn parse_info(json: &str) -> Result<AtvInfo, Error> {
    let d = result(json)?;
    Ok(AtvInfo {
        name: text(&d, "/deviceProperties/name"),
        model: text(&d, "/hardwareProperties/marketingName"),
        product_type: text(&d, "/hardwareProperties/productType"),
        os_version: text(&d, "/deviceProperties/osVersionNumber"),
        os_build: text(&d, "/deviceProperties/osBuildUpdate"),
        serial: text(&d, "/hardwareProperties/serialNumber"),
        udid: text(&d, "/hardwareProperties/udid"),
        developer_mode: text(&d, "/deviceProperties/developerModeStatus") == "enabled",
    })
}

pub(crate) fn parse_apps(json: &str) -> Result<Vec<AtvApp>, Error> {
    let result = result(json)?;
    let apps = result.get("apps").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(apps
        .iter()
        .filter(|a| a.get("removable").and_then(Value::as_bool) == Some(true))
        .map(|a| AtvApp {
            bundle_id: text(a, "/bundleIdentifier"),
            name: text(a, "/name"),
            version: text(a, "/version"),
            build: text(a, "/bundleVersion"),
            path: text(a, "/url"),
        })
        .collect())
}

/// `<device>_<kind>_<stamp>.<ext>`, the device name reduced to `[A-Za-z0-9_-]`.
pub(crate) fn capture_name(device: &str, kind: &str, ext: &str, stamp: &str) -> String {
    let device: String = device.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect();
    format!("{device}_{kind}_{stamp}.{ext}")
}

/// What devicectl's stderr means for QA: no Xcode, or its own `ERROR:` line. Only the two ways `xcrun`
/// says Xcode is missing count (no `devicectl` at all, or Command Line Tools as the developer
/// directory); any other `xcrun` failure keeps its own text.
pub(crate) fn xcode_error(stderr: &str) -> Error {
    if stderr.contains("unable to find utility") || stderr.contains("requires Xcode") {
        return Error::new("Apple TV needs Xcode. Install it from the App Store, open it once, then try again.");
    }
    let line = stderr.lines().find(|l| l.contains("ERROR:")).unwrap_or(stderr).trim();
    Error::new(line.trim_start_matches("ERROR:").trim().to_owned())
}

/// Runs `xcrun devicectl <args> -j <temp> -q` and returns the JSON file's contents.
async fn devicectl(args: &[&str], timeout: Duration) -> Result<String, Error> {
    if !cfg!(target_os = "macos") {
        return Err(Error::new("Apple TV needs a Mac with Xcode"));
    }
    let json = std::env::temp_dir().join(format!("qa-atv-{}.json", uuid::Uuid::new_v4()));
    let run = Command::new("xcrun").arg("devicectl").args(args).arg("-j").arg(&json).arg("-q").no_window().kill_on_drop(true).output();
    let out = tokio::time::timeout(timeout, run).await;
    let body = std::fs::read_to_string(&json);
    let _ = std::fs::remove_file(&json);
    let out = out.map_err(|_| Error::new("The Apple TV did not answer in time. Is it awake?"))??;
    if !out.status.success() {
        return Err(xcode_error(&format!("{}{}", String::from_utf8_lossy(&out.stderr), String::from_utf8_lossy(&out.stdout))));
    }
    Ok(body?)
}

const CALL: Duration = Duration::from_secs(30);

#[tauri::command]
pub(crate) async fn atv_list_devices() -> Result<Vec<AtvDevice>, Error> {
    parse_devices(&devicectl(&["list", "devices"], CALL).await?)
}

#[tauri::command]
pub(crate) async fn atv_device_info(udid: String) -> Result<AtvInfo, Error> {
    parse_info(&devicectl(&["device", "info", "details", "-d", &udid], CALL).await?)
}

#[tauri::command]
pub(crate) async fn atv_list_apps(udid: String) -> Result<Vec<AtvApp>, Error> {
    parse_apps(&devicectl(&["device", "info", "apps", "-d", &udid, "--include-all-apps"], CALL).await?)
}

#[tauri::command]
pub(crate) async fn atv_launch(udid: String, bundle_id: String) -> Result<(), Error> {
    devicectl(&["device", "process", "launch", "-d", &udid, "--terminate-existing", &bundle_id], CALL).await.map(|_| ())
}

/// Stops the app at `app_path`; nothing running is not an error.
#[tauri::command]
pub(crate) async fn atv_kill(udid: String, app_path: String) -> Result<(), Error> {
    let processes = devicectl(&["device", "info", "processes", "-d", &udid], CALL).await?;
    let Some(pid) = pid_for_app(&processes, &app_path) else { return Ok(()) };
    let pid = pid.to_string();
    // A bare terminate only sends SIGTERM and returns while the app may still run (seen on gen4):
    // wait for it, and force it the way devicectl's help says when it does not exit.
    let polite = devicectl(&["device", "process", "terminate", "-d", &udid, "--pid", &pid, "--wait-timeout", "5"], CALL).await;
    match after_terminate(&polite) {
        Terminate::Done => Ok(()),
        Terminate::Fail => polite.map(|_| ()),
        Terminate::Force => {
            let forced = devicectl(&["device", "process", "terminate", "-d", &udid, "--pid", &pid, "--kill", "--wait"], CALL).await;
            match after_terminate(&forced) {
                Terminate::Done => Ok(()),
                _ => forced.map(|_| ()),
            }
        }
    }
}

#[derive(Debug, PartialEq)]
pub(crate) enum Terminate {
    Done,
    Force,
    Fail,
}

/// Error 10014: the process was already gone. Error 10015: it still runs after the wait.
pub(crate) fn after_terminate(result: &Result<String, Error>) -> Terminate {
    match result {
        Ok(_) => Terminate::Done,
        Err(e) if e.to_string().contains("error 10014") => Terminate::Done,
        Err(e) if e.to_string().contains("error 10015") => Terminate::Force,
        Err(_) => Terminate::Fail,
    }
}

#[tauri::command]
pub(crate) async fn atv_uninstall(udid: String, bundle_id: String) -> Result<(), Error> {
    devicectl(&["device", "uninstall", "app", "-d", &udid, &bundle_id], CALL).await.map(|_| ())
}

/// Captures the screen into `dir` as a 1080p JPEG and returns its path. The TV sends 16-bit HDR
/// PNGs of ~29 MB; `sips` brings them to ~0.2 MB. The first capture after pairing can fail once
/// (CoreDeviceError 25004), so it is tried twice.
pub(crate) async fn screenshot_into(udid: &str, dir: &Path, name: &str, stamp: &str) -> Result<PathBuf, Error> {
    let png = std::env::temp_dir().join(format!("qa-atv-{}.png", uuid::Uuid::new_v4()));
    let png_arg = png.to_string_lossy().into_owned();
    let args = ["device", "capture", "screenshot", "-d", udid, "--destination", png_arg.as_str()];
    let shot = match devicectl(&args, Duration::from_secs(15)).await {
        Err(_) => devicectl(&args, Duration::from_secs(15)).await,
        ok => ok,
    };
    if let Err(e) = shot {
        let _ = std::fs::remove_file(&png);
        return Err(e);
    }
    let jpg = dir.join(capture_name(name, "screenshot", "jpg", stamp));
    // Async, so the ~1 s conversion does not hold one of the runtime's threads.
    let run = Command::new("sips")
        .args(["-s", "format", "jpeg", "-s", "formatOptions", "90", "-Z", "1920"])
        .arg(&png)
        .arg("--out")
        .arg(&jpg)
        .no_window()
        .kill_on_drop(true)
        .output();
    let converted = tokio::time::timeout(Duration::from_secs(15), run).await;
    let _ = std::fs::remove_file(&png);
    match converted {
        Ok(Ok(out)) if out.status.success() && jpg.exists() => Ok(jpg),
        Ok(Ok(out)) => Err(Error::new(format!("Could not save the screenshot: {}", String::from_utf8_lossy(&out.stderr).trim()))),
        Ok(Err(e)) => Err(e.into()),
        Err(_) => Err(Error::new("Could not save the screenshot: converting it took too long")),
    }
}

#[tauri::command]
pub(crate) async fn atv_screenshot<R: Runtime>(app: AppHandle<R>, udid: String, name: String, stamp: String) -> Result<String, Error> {
    let dir = app.path().download_dir().map_err(|e| Error::new(e.to_string()))?;
    Ok(screenshot_into(&udid, &dir, &name, &stamp).await?.to_string_lossy().into_owned())
}

/// The running log recording: Instruments' Logging template, every process on the TV.
/// Checked on gen4 on 2026-12-17: starts in ~2 s (the very first run took over a minute), 8 s gave
/// ~3,500 lines, stopping and saving takes ~1 s. Apple Configurator's `cfgutil syslog` streamed live
/// but lost a TV paired through Xcode's Device Hub and could not pair it again.
struct LogRecording {
    child: Child,
    trace: PathBuf,
}

static LOG: Mutex<Option<LogRecording>> = Mutex::new(None);

fn take_recording() -> Option<LogRecording> {
    LOG.lock().unwrap().take()
}

/// For the app's exit, where nothing can be awaited: kills a running recording and deletes its trace.
/// Without it `xctrace` outlives the app and keeps writing a trace into the temp folder.
pub(crate) fn discard_recording_now() {
    if let Some(mut rec) = take_recording() {
        let _ = rec.child.start_kill();
        let _ = std::fs::remove_dir_all(&rec.trace);
    }
}

/// Stops the recording with SIGINT, which makes xctrace save the trace, and waits for it.
async fn end_recording(mut rec: LogRecording) -> PathBuf {
    if let Some(pid) = rec.child.id() {
        let _ = std::process::Command::new("kill").args(["-INT", &pid.to_string()]).no_window().status();
    }
    if tokio::time::timeout(Duration::from_secs(60), rec.child.wait()).await.is_err() {
        let _ = rec.child.kill().await;
    }
    rec.trace
}

/// Starts recording the TV's whole log (every app and the system). Nothing older than this moment is kept.
#[tauri::command]
pub(crate) async fn atv_log_start(udid: String) -> Result<(), Error> {
    if let Some(old) = take_recording() {
        let trace = end_recording(old).await;
        let _ = std::fs::remove_dir_all(trace);
    }
    let trace = std::env::temp_dir().join(format!("qa-atv-log-{}.trace", uuid::Uuid::new_v4()));
    let mut child = Command::new("xcrun")
        .args(["xctrace", "record", "--device", &udid, "--template", "Logging", "--all-processes", "--output"])
        .arg(&trace)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .no_window()
        .spawn()?;
    let mut out = tokio::io::BufReader::new(child.stdout.take().ok_or_else(|| Error::new("Could not start Instruments"))?);
    let started = tokio::time::timeout(Duration::from_secs(150), async {
        let mut line = String::new();
        loop {
            line.clear();
            match tokio::io::AsyncBufReadExt::read_line(&mut out, &mut line).await {
                Ok(0) | Err(_) => return false,
                Ok(_) if line.contains("Starting recording") => return true,
                Ok(_) => {}
            }
        }
    })
    .await;
    if started != Ok(true) {
        let mut err = String::new();
        if let Some(mut stderr) = child.stderr.take() {
            let _ = tokio::time::timeout(Duration::from_secs(2), tokio::io::AsyncReadExt::read_to_string(&mut stderr, &mut err)).await;
        }
        let _ = child.kill().await;
        let _ = std::fs::remove_dir_all(&trace);
        return Err(xcode_error(if err.trim().is_empty() { "ERROR: Instruments could not record this Apple TV. Is it awake?" } else { &err }));
    }
    // Keep reading stdout so xctrace never blocks on a full pipe.
    tauri::async_runtime::spawn(async move { let _ = tokio::io::copy(&mut out, &mut tokio::io::sink()).await; });
    *LOG.lock().unwrap() = Some(LogRecording { child, trace });
    Ok(())
}

/// What to keep of the recorded log. The recording takes every process on the TV (a few thousand
/// lines a minute even when idle, far more while video plays), so QA narrows it down when saving.
/// `xctrace export` cannot do this itself: its XPath matches no row by process, because the XML names
/// a process in full only the first time and refers back to it afterwards.
#[derive(Deserialize, Default, Debug, Clone)]
#[serde(default, rename_all = "camelCase")]
pub struct LogFilter {
    /// Process names to keep, as part of the name in any case (`FreeTV` matches `FreeTV (440)`).
    /// None means every process.
    pub processes: Vec<String>,
    /// `all`, `default` (drops Debug and Info) or `error` (Error and Fault only).
    pub min_level: String,
    /// A text the line must contain, in any case; empty keeps everything.
    pub text: String,
    /// Which part of the system logged it: `<subsystem>:<category>`, matched as a start in any case
    /// (`com.apple.cfnetwork:` is all of CFNetwork, `com.apple.cfnetwork:summary` only its per-request
    /// summaries). None means every subsystem.
    pub topics: Vec<String>,
}

impl LogFilter {
    /// Lower-cased once, so the per-row check does not redo it; blank names and topics are dropped.
    fn prepared(&self) -> LogFilter {
        let names = |list: &[String]| list.iter().map(|p| p.trim().to_lowercase()).filter(|p| !p.is_empty()).collect();
        LogFilter {
            processes: names(&self.processes),
            min_level: self.min_level.clone(),
            text: self.text.trim().to_lowercase(),
            topics: names(&self.topics),
        }
    }

    /// Whether `entry` stays; call it on a `prepared()` filter.
    pub(crate) fn keeps(&self, entry: &OslogEntry) -> bool {
        let level = match self.min_level.as_str() {
            "default" => entry.kind != "Debug" && entry.kind != "Info",
            "error" => entry.kind == "Error" || entry.kind == "Fault",
            _ => true,
        };
        level
            && (self.processes.is_empty() || {
                let process = entry.process.to_lowercase();
                self.processes.iter().any(|name| process.contains(name))
            })
            && (self.topics.is_empty() || {
                let topic = entry.topic.to_lowercase();
                self.topics.iter().any(|t| topic.starts_with(t))
            })
            && (self.text.is_empty() || entry.line.to_lowercase().contains(&self.text))
    }
}

/// How much of the log the filter kept.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LogSaved {
    pub kept: usize,
    pub total: usize,
}

/// Stops the recording and writes its log to `path`, one line per message, oldest first, keeping only
/// what `filter` lets through. The file is written here, row by row, so a long session never sits in
/// memory or crosses the IPC as one array. A failed export leaves no half-written file.
#[tauri::command]
pub(crate) async fn atv_log_finish(path: String, filter: LogFilter) -> Result<LogSaved, Error> {
    let rec = take_recording().ok_or_else(|| Error::new("No log is being collected"))?;
    let trace = end_recording(rec).await;
    let written = export_log(&trace, Path::new(&path), &filter.prepared()).await;
    let _ = std::fs::remove_dir_all(&trace);
    if written.is_err() {
        let _ = std::fs::remove_file(&path);
    }
    written
}

/// The most `xctrace export` gets to read and convert a recording.
const EXPORT: Duration = Duration::from_secs(600);

async fn export_log(trace: &Path, out: &Path, filter: &LogFilter) -> Result<LogSaved, Error> {
    let mut child = Command::new("xcrun")
        .args(["xctrace", "export", "--input"])
        .arg(trace)
        .args(["--xpath", r#"/trace-toc/run[@number="1"]/data/table[@schema="os-log"]"#])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .no_window()
        .spawn()?;
    let mut stdout = child.stdout.take().ok_or_else(|| Error::new("Could not read the recorded log"))?;
    let mut stderr = child.stderr.take().ok_or_else(|| Error::new("Could not read the recorded log"))?;
    // Drained beside stdout, so a chatty xctrace cannot fill its pipe and stall.
    let errors = tauri::async_runtime::spawn(async move {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text).await;
        text
    });
    let mut file = std::io::BufWriter::new(std::fs::File::create(out)?);
    let convert = async {
        let (mut parser, mut buf, mut chunk) = (OslogParser::default(), Vec::new(), vec![0u8; 64 * 1024]);
        let mut saved = LogSaved {kept: 0, total: 0};
        loop {
            let n = stdout.read(&mut chunk).await?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
            let mut write: Result<(), std::io::Error> = Ok(());
            drain_rows(&mut buf, &mut parser, |entry| {
                saved.total += 1;
                if filter.keeps(&entry) {
                    saved.kept += 1;
                    if write.is_ok() {
                        write = file.write_all(entry.line.as_bytes()).and_then(|_| file.write_all(b"\n"));
                    }
                }
            });
            write?;
        }
        file.flush()?;
        Ok::<LogSaved, Error>(saved)
    };
    match tokio::time::timeout(EXPORT, convert).await {
        Err(_) => {
            let _ = child.kill().await;
            Err(Error::new("Reading the recorded log took too long"))
        }
        Ok(Err(e)) => {
            let _ = child.kill().await;
            Err(e)
        }
        Ok(Ok(saved)) => {
            if child.wait().await?.success() {
                Ok(saved)
            } else {
                let text = errors.await.unwrap_or_default();
                Err(Error::new(format!("Could not read the recorded log: {}", text.trim())))
            }
        }
    }
}

/// Stops the recording and throws it away (the dialog was closed without saving).
#[tauri::command]
pub(crate) async fn atv_log_stop() -> Result<(), Error> {
    if let Some(rec) = take_recording() {
        let trace = end_recording(rec).await;
        let _ = std::fs::remove_dir_all(trace);
    }
    Ok(())
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

// Compiled once. They used to be built on every call, ~1.9 ms per row: 13 s for a 7,000-line log
// (measured in a release build), and 131 s for 70,000.
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<(/?)([A-Za-z0-9-]+)([^>]*?)(/?)>"#).unwrap());
static ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\bid="([^"]*)""#).unwrap());
static FMT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\bfmt="([^"]*)""#).unwrap());
static REF: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\bref="([^"]*)""#).unwrap());

fn attr(re: &Regex, attrs: &str) -> Option<String> {
    re.captures(attrs).map(|c| unescape(&c[1]))
}

/// Turns `xctrace export`'s os-log rows into one line per message:
/// `<time since start> <process (pid)> [<subsystem>:<category>] <<type>> <message>`.
/// The export writes a value in full once (`id="7" fmt="…"`) and refers back to it later (`ref="7"`),
/// so the parser keeps what it has seen across rows.
#[derive(Default)]
pub(crate) struct OslogParser {
    known: HashMap<String, String>,
}

/// One log message: its line as saved, and the two columns a filter looks at.
#[derive(Debug, PartialEq)]
pub(crate) struct OslogEntry {
    /// `FreeTV (440)`.
    pub process: String,
    /// `Default`, `Info`, `Debug`, `Error` or `Fault`.
    pub kind: String,
    /// `<subsystem>:<category>`, as the line shows it in brackets.
    pub topic: String,
    pub line: String,
}

impl OslogParser {
    /// One row's inside, without its `<row>` / `</row>`.
    pub(crate) fn entry(&mut self, row: &str) -> OslogEntry {
        let mut columns: Vec<String> = Vec::new();
        let mut depth = 0usize;
        for t in TAG.captures_iter(row) {
            let (closing, attrs, self_closing) = (&t[1] == "/", &t[3], &t[4] == "/");
            if closing {
                depth = depth.saturating_sub(1);
                continue;
            }
            let id = attr(&ID, attrs);
            let fmt = attr(&FMT, attrs);
            if let (Some(id), Some(fmt)) = (&id, &fmt) {
                self.known.insert(id.clone(), fmt.clone());
            }
            if depth == 0 {
                let value = fmt.or_else(|| attr(&REF, attrs).and_then(|r| self.known.get(&r).cloned())).unwrap_or_default();
                columns.push(value);
            }
            if !self_closing {
                depth += 1;
            }
        }
        // time, thread, process, type, format string, backtrace, subsystem, category, message
        let col = |i: usize| columns.get(i).map(String::as_str).unwrap_or_default();
        let message = col(8).trim().replace('\n', " ");
        OslogEntry {
            process: col(2).to_owned(),
            kind: col(3).to_owned(),
            topic: format!("{}:{}", col(6), col(7)),
            line: format!("{} {} [{}:{}] <{}> {}", col(0), col(2), col(6), col(7), col(3), message),
        }
    }
}

/// A whole export at once; the app itself streams (`drain_rows`), this is what the tests read.
#[cfg(test)]
pub(crate) fn parse_oslog(xml: &str) -> Vec<String> {
    let mut parser = OslogParser::default();
    xml.split("<row>").skip(1).map(|row| parser.entry(row.split("</row>").next().unwrap_or_default()).line).collect()
}

const ROW_END: &[u8] = b"</row>";

/// Takes every complete `<row>…</row>` off the front of `buf` and hands each row's message to `emit`;
/// a row cut off by the end of a read stays in `buf` until the rest arrives. Bytes, not text, so a
/// multi-byte character split across two reads is not damaged.
pub(crate) fn drain_rows(buf: &mut Vec<u8>, parser: &mut OslogParser, mut emit: impl FnMut(OslogEntry)) {
    while let Some(end) = buf.windows(ROW_END.len()).position(|w| w == ROW_END) {
        let row: Vec<u8> = buf.drain(..end + ROW_END.len()).collect();
        let text = String::from_utf8_lossy(&row[..row.len() - ROW_END.len()]);
        if let Some(start) = text.find("<row>") {
            emit(parser.entry(&text[start + "<row>".len()..]));
        }
    }
}

/// The pid of the app at `app_path`. Matched by the full bundle path, since prod and UAT FreeTV
/// both run as `FreeTV.app/FreeTV`; extensions inside the bundle (`/PlugIns/`) are not the app.
pub(crate) fn pid_for_app(processes_json: &str, app_path: &str) -> Option<u64> {
    let result = result(processes_json).ok()?;
    result.get("runningProcesses")?.as_array()?.iter().find_map(|p| {
        let exe = p.get("executable")?.as_str()?;
        (exe.starts_with(app_path) && !exe.contains("/PlugIns/")).then(|| p.get("processIdentifier")?.as_u64()).flatten()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEVICES: &str = include_str!("apple_tv_fixtures/devices.json");
    const DETAILS: &str = include_str!("apple_tv_fixtures/details.json");
    const APPS: &str = include_str!("apple_tv_fixtures/apps.json");
    const PROCESSES: &str = include_str!("apple_tv_fixtures/processes.json");

    const PROD_PATH: &str = "file:///private/var/containers/Bundle/Application/BF458D01-ECC2-42DE-8A9F-EF6A2B1A7CBD/FreeTV.app/";
    const UAT_PATH: &str = "file:///private/var/containers/Bundle/Application/8C8FB027-A8F6-4349-87DF-089BFA4E5496/FreeTV.app/";
    const TESTFLIGHT_PATH: &str = "file:///private/var/containers/Bundle/Application/4BDA90DF-B0F6-4A0D-9240-55A156ED090D/TestFlight.app/";

    #[test]
    fn devices_keeps_only_apple_tvs() {
        let devices = parse_devices(DEVICES).unwrap();
        assert_eq!(devices.len(), 1);
        let tv = &devices[0];
        assert_eq!(tv.name, "gen4");
        assert_eq!(tv.udid, "00008150-000959240E8A401C");
        assert_eq!(tv.model, "Apple TV 4K (4th generation)");
        assert_eq!(tv.os_version, "27.3");
        assert!(tv.connected);
    }

    #[test]
    fn devices_keeps_a_disconnected_tv() {
        // What devicectl printed for gen4 on 2026-12-17 while its tunnel was down: no `reality`, no `marketingName`.
        let json = r#"{"result":{"devices":[
            {"hardwareProperties":{"deviceType":"appleTV","udid":"00008150-000959240E8A401C"},
             "deviceProperties":{"name":"gen4"},
             "connectionProperties":{"tunnelState":"disconnected","pairingState":"paired"}},
            {"hardwareProperties":{"deviceType":"appleTV","reality":"simulated","udid":"SIM"},"deviceProperties":{"name":"Apple TV 4K"},
             "connectionProperties":{}}]}}"#;
        let devices = parse_devices(json).unwrap();
        assert_eq!(devices.len(), 1, "{devices:?}");
        assert_eq!(devices[0].name, "gen4");
        assert_eq!(devices[0].model, "Apple TV");
        assert!(!devices[0].connected);
    }

    #[test]
    fn kill_reads_the_terminate_result() {
        assert_eq!(after_terminate(&Ok(String::new())), Terminate::Done);
        // What devicectl printed on gen4 for a process that had already exited.
        let gone = xcode_error("ERROR: Failed to send signal 15 to process 999,999. (com.apple.dt.CoreDeviceError error 10014 (0x271E))");
        assert_eq!(after_terminate(&Err(gone)), Terminate::Done);
        let still_running = xcode_error("ERROR: The process did not terminate in time. (com.apple.dt.CoreDeviceError error 10015 (0x271F))");
        assert_eq!(after_terminate(&Err(still_running)), Terminate::Force);
        assert_eq!(after_terminate(&Err(xcode_error("ERROR: The device is not connected"))), Terminate::Fail);
    }

    #[test]
    fn oslog_rows_become_lines() {
        let lines = parse_oslog(include_str!("apple_tv_fixtures/oslog.xml"));
        assert_eq!(lines.len(), 3);
        assert_eq!(
            lines[0],
            "00:00.632.754 backboardd (74) [ASEProcessing:Default] <Default> [1.59.0]     uint32_t getTransferFunction(IOSurfaceRef _Nonnull) : Warning: Unexpected format transfer function 1!"
        );
        // Process, type, subsystem and category are back-references to the first row.
        assert_eq!(lines[1], "00:00.632.761 backboardd (74) [ASEProcessing:Default] <Default> [1.59.0]     ===> getWeightedBlendConfig : ASETrace= 1,091");
        assert!(lines[2].starts_with("00:00.632.872 kernel (0) [ApplePMGR:Default] <Default> ApplePMGR: Device 0x14e Vote Perf Domain 20"), "{}", lines[2]);
        assert!(!lines[2].contains('\n'));
    }

    #[test]
    fn oslog_streams_the_same_lines_whatever_the_read_size() {
        let xml = include_str!("apple_tv_fixtures/oslog.xml");
        let whole = parse_oslog(xml);
        for size in [1, 7, 64, 4096] {
            let (mut parser, mut buf, mut lines) = (OslogParser::default(), Vec::new(), Vec::new());
            for part in xml.as_bytes().chunks(size) {
                buf.extend_from_slice(part);
                drain_rows(&mut buf, &mut parser, |e| lines.push(e.line));
            }
            assert_eq!(lines, whole, "read size {size}");
        }
    }

    fn entry(process: &str, kind: &str, line: &str) -> OslogEntry {
        OslogEntry {process: process.into(), kind: kind.into(), topic: String::new(), line: line.into()}
    }

    fn filter(processes: &[&str], min_level: &str, text: &str) -> LogFilter {
        LogFilter {processes: processes.iter().map(|p| p.to_string()).collect(), min_level: min_level.into(), text: text.into(), ..LogFilter::default()}.prepared()
    }

    fn topic_filter(topics: &[&str]) -> LogFilter {
        LogFilter {topics: topics.iter().map(|t| t.to_string()).collect(), ..LogFilter::default()}.prepared()
    }

    #[test]
    fn filter_topics_match_the_start_of_subsystem_and_category() {
        let at = |topic: &str| OslogEntry {topic: topic.into(), ..entry("FreeTV (1)", "Default", "x")};
        let summary = at("com.apple.CFNetwork:Summary");
        let cf_default = at("com.apple.CFNetwork:Default");
        let tls = at("com.apple.network:boringssl");
        let ui = at("com.apple.UIKit:BackgroundTask");
        let requests = topic_filter(&["com.apple.cfnetwork:summary"]);
        assert!(requests.keeps(&summary) && !requests.keeps(&cf_default) && !requests.keeps(&tls) && !requests.keeps(&ui));
        let network = topic_filter(&["com.apple.cfnetwork:", "com.apple.network:"]);
        assert!(network.keeps(&summary) && network.keeps(&cf_default) && network.keeps(&tls) && !network.keeps(&ui));
        assert!(!network.keeps(&at("com.apple.networkextension:x")), "the colon keeps `network` from matching `networkextension`");
        assert!(topic_filter(&[]).keeps(&ui) && topic_filter(&["  "]).keeps(&ui), "none, or only blanks, keeps everything");
        assert!(!topic_filter(&["com.apple.cfnetwork:"]).keeps(&entry("p (1)", "Default", "x")), "a row with no topic is not network");
    }

    #[test]
    fn rows_know_their_topic() {
        let xml = include_str!("apple_tv_fixtures/oslog.xml");
        let mut parser = OslogParser::default();
        let topics: Vec<String> = xml.split("<row>").skip(1).map(|r| parser.entry(r.split("</row>").next().unwrap()).topic).collect();
        assert_eq!(topics, ["ASEProcessing:Default", "ASEProcessing:Default", "ApplePMGR:Default"]);
        assert_eq!(topic_filter(&["aseprocessing:"]).topics, ["aseprocessing:"]);
    }

    #[test]
    fn filter_keeps_the_named_processes_in_any_case() {
        let freetv = entry("FreeTV (440)", "Default", "x");
        let system = entry("backboardd (74)", "Default", "x");
        assert!(filter(&[], "all", "").keeps(&freetv) && filter(&[], "all", "").keeps(&system));
        assert!(filter(&["freetv"], "all", "").keeps(&freetv));
        assert!(!filter(&["freetv"], "all", "").keeps(&system));
        assert!(filter(&["yes", " FREETV "], "all", "").keeps(&freetv), "any of several, blanks trimmed");
        assert!(filter(&["", "  "], "all", "").keeps(&system), "only blank names filter nothing");
    }

    #[test]
    fn filter_levels() {
        let kinds = ["Default", "Info", "Debug", "Error", "Fault"];
        let kept = |level: &str| kinds.iter().filter(|k| filter(&[], level, "").keeps(&entry("p (1)", k, "x"))).copied().collect::<Vec<_>>();
        assert_eq!(kept("all"), kinds);
        assert_eq!(kept(""), kinds, "no level chosen keeps everything");
        assert_eq!(kept("default"), ["Default", "Error", "Fault"]);
        assert_eq!(kept("error"), ["Error", "Fault"]);
    }

    #[test]
    fn filter_text_looks_at_the_whole_line_in_any_case() {
        let e = entry("FreeTV (440)", "Default", "00:01 FreeTV (440) [net:Default] <Default> Playback FAILED: timeout");
        assert!(filter(&[], "all", "failed").keeps(&e));
        assert!(filter(&[], "all", " timeout ").keeps(&e));
        assert!(!filter(&[], "all", "manifest").keeps(&e));
        assert!(filter(&["freetv"], "error", "failed").keeps(&entry("FreeTV (1)", "Error", "FAILED")));
        assert!(!filter(&["freetv"], "error", "failed").keeps(&e), "all three must agree");
    }

    #[test]
    fn filter_reads_what_the_page_sends() {
        let f: LogFilter = serde_json::from_str(r#"{"processes":["FreeTV"],"minLevel":"error","text":"x"}"#).unwrap();
        assert_eq!((f.processes, f.min_level.as_str(), f.text.as_str()), (vec!["FreeTV".to_string()], "error", "x"));
        let none: LogFilter = serde_json::from_str("{}").unwrap();
        assert!(none.prepared().keeps(&entry("a (1)", "Debug", "x")), "an empty filter keeps everything");
    }

    #[test]
    fn filter_runs_on_the_fixture_rows() {
        let xml = include_str!("apple_tv_fixtures/oslog.xml");
        let mut parser = OslogParser::default();
        let rows: Vec<OslogEntry> = xml.split("<row>").skip(1).map(|r| parser.entry(r.split("</row>").next().unwrap())).collect();
        assert_eq!(rows.iter().map(|r| r.process.as_str()).collect::<Vec<_>>(), ["backboardd (74)", "backboardd (74)", "kernel (0)"]);
        assert_eq!(rows.iter().filter(|r| filter(&["backboardd"], "all", "").keeps(r)).count(), 2);
        assert_eq!(rows.iter().filter(|r| filter(&[], "all", "weighted").keeps(r)).count(), 1);
        assert_eq!(rows.iter().filter(|r| filter(&[], "error", "").keeps(r)).count(), 0, "the fixture holds only Default messages");
    }

    #[test]
    fn oslog_streaming_keeps_a_multibyte_character_cut_by_a_read() {
        let row = "<row><event-time id=\"1\" fmt=\"00:00.1\"/><thread/><process id=\"2\" fmt=\"קרנל (0)\"/><x/><x/><x/><x/><x/><string fmt=\"שלום\"/></row>";
        let (mut parser, mut buf, mut lines) = (OslogParser::default(), Vec::new(), Vec::new());
        for part in row.as_bytes().chunks(3) {
            buf.extend_from_slice(part);
            drain_rows(&mut buf, &mut parser, |e| lines.push(e.line));
        }
        assert_eq!(lines.len(), 1);
        assert!(lines[0].contains("קרנל (0)") && lines[0].ends_with("שלום"), "{lines:?}");
    }

    #[test]
    fn info_reads_gen4() {
        let info = parse_info(DETAILS).unwrap();
        assert_eq!(info.name, "gen4");
        assert_eq!(info.model, "Apple TV 4K (4th generation)");
        assert_eq!(info.product_type, "AppleTV18,1");
        assert_eq!(info.os_version, "27.3");
        assert_eq!(info.os_build, "24K312");
        assert_eq!(info.serial, "D60RXG7NHR");
        assert_eq!(info.udid, "00008150-000959240E8A401C");
        assert!(info.developer_mode);
    }

    #[test]
    fn apps_keeps_removable_only() {
        let apps = parse_apps(APPS).unwrap();
        assert_eq!(apps.len(), 5);
        let prod = apps.iter().find(|a| a.bundle_id == "tv.freetv.ios").unwrap();
        assert_eq!(prod.version, "9.3.0");
        assert_eq!(prod.path, PROD_PATH);
        let uat = apps.iter().find(|a| a.bundle_id == "tv.freetv.ios.uat").unwrap();
        assert_eq!((uat.version.as_str(), uat.build.as_str()), ("9.9.2", "91"));
        assert!(apps.iter().all(|a| a.bundle_id != "com.apple.TVSettings"));
    }

    #[test]
    fn pid_matches_full_path_not_name() {
        let prod = pid_for_app(PROCESSES, PROD_PATH);
        let uat = pid_for_app(PROCESSES, UAT_PATH);
        assert_eq!(prod, Some(402));
        assert_eq!(uat, Some(515));
    }

    #[test]
    fn pid_ignores_app_extensions() {
        // Only TestFlight's service extension runs, not the app itself.
        assert_eq!(pid_for_app(PROCESSES, TESTFLIGHT_PATH), None);
    }

    #[test]
    fn capture_name_sanitizes() {
        assert_eq!(
            capture_name("Boris’s Apple TV", "screenshot", "jpg", "2026-12-17_17-46-04"),
            "Boris_s_Apple_TV_screenshot_2026-12-17_17-46-04.jpg"
        );
    }

    #[test]
    fn missing_xcode_message() {
        let message = xcode_error("xcrun: error: unable to find utility \"devicectl\", not a developer tool or in PATH").to_string();
        assert!(message.contains("Xcode"), "{message}");
        let other = xcode_error("ERROR: The specified device was not found. (Name: gen4)").to_string();
        assert!(other.contains("device was not found"), "{other}");
        // Command Line Tools only: `xcrun` names Xcode itself.
        let tools_only = xcode_error("xcode-select: error: tool 'devicectl' requires Xcode, but active developer directory '/Library/Developer/CommandLineTools' is a command line tools instance").to_string();
        assert!(tools_only.contains("needs Xcode"), "{tools_only}");
        // An `xcrun` failure that is not about a missing Xcode keeps its own text.
        let unrelated = xcode_error("xcrun: error: sandbox denied the request").to_string();
        assert!(!unrelated.contains("needs Xcode") && unrelated.contains("sandbox denied"), "{unrelated}");
    }

    /// Against a real, paired Apple TV: `ATV_DEVICE=gen4 cargo test -p qa-tool live_apple_tv -- --ignored --nocapture`.
    /// Launches and kills FreeTV prod (`tv.freetv.ios`); removes nothing.
    #[tokio::test]
    #[ignore]
    async fn live_apple_tv() {
        let name = std::env::var("ATV_DEVICE").expect("set ATV_DEVICE");
        let tv = atv_list_devices().await.unwrap().into_iter().find(|d| d.name == name).expect("TV not paired");
        let info = atv_device_info(tv.udid.clone()).await.unwrap();
        println!("{info:?}");
        let apps = atv_list_apps(tv.udid.clone()).await.unwrap();
        let prod = apps.iter().find(|a| a.bundle_id == "tv.freetv.ios").expect("FreeTV prod not installed").clone();

        atv_launch(tv.udid.clone(), prod.bundle_id.clone()).await.unwrap();
        tokio::time::sleep(Duration::from_secs(5)).await;
        let dir = std::env::temp_dir();
        let shot = screenshot_into(&tv.udid, &dir, &tv.name, "live-test").await.unwrap();
        let size = std::fs::metadata(&shot).unwrap().len();
        println!("screenshot {} ({size} bytes)", shot.display());
        assert!(size > 10_000 && size < 1_000_000, "{size}");

        atv_kill(tv.udid.clone(), prod.path.clone()).await.unwrap();
        tokio::time::sleep(Duration::from_secs(2)).await;
        let processes = devicectl(&["device", "info", "processes", "-d", &tv.udid], CALL).await.unwrap();
        assert_eq!(pid_for_app(&processes, &prod.path), None, "FreeTV prod still running");

        // Collect logs: launching FreeTV prod logs plenty within 8 s.
        atv_log_start(tv.udid.clone()).await.unwrap();
        atv_launch(tv.udid.clone(), prod.bundle_id.clone()).await.unwrap();
        tokio::time::sleep(Duration::from_secs(8)).await;
        let log_file = std::env::temp_dir().join("qa-atv-live-test-log.txt");
        let started = std::time::Instant::now();
        let only_freetv = LogFilter {processes: vec!["FreeTV".into()], ..LogFilter::default()};
        let saved = atv_log_finish(log_file.to_string_lossy().into_owned(), only_freetv).await.unwrap();
        println!("log written in {:?}: kept {} of {}", started.elapsed(), saved.kept, saved.total);
        atv_kill(tv.udid.clone(), prod.path.clone()).await.unwrap();
        let text = std::fs::read_to_string(&log_file).unwrap();
        let _ = std::fs::remove_file(&log_file);
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), saved.kept);
        assert!(saved.kept > 0 && saved.kept < saved.total, "kept {} of {}", saved.kept, saved.total);
        assert!(lines.iter().all(|l| l.contains(" FreeTV (")), "a line from another process got through");
        println!("first: {:?}", lines.first());
    }

    /// The whole export path on a trace recorded by hand (`xctrace record … --output x.trace`):
    /// `ATV_TRACE=x.trace ATV_PROCESS=yes cargo test -p qa-tool export_a_real_trace -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn export_a_real_trace() {
        let trace = PathBuf::from(std::env::var("ATV_TRACE").expect("set ATV_TRACE"));
        let process = std::env::var("ATV_PROCESS").unwrap_or_else(|_| "yes".into());
        let out = std::env::temp_dir().join("qa-atv-export-test.txt");
        let all = export_log(&trace, &out, &LogFilter::default().prepared()).await.unwrap();
        let one = export_log(&trace, &out, &LogFilter {processes: vec![process.clone()], ..LogFilter::default()}.prepared()).await.unwrap();
        let text = std::fs::read_to_string(&out).unwrap();
        let _ = std::fs::remove_file(&out);
        println!("everything: {all:?}; only {process}: {one:?}");
        assert_eq!(all.kept, all.total);
        assert_eq!(one.total, all.total);
        assert!(one.kept > 0 && one.kept < all.kept);
        assert_eq!(text.lines().count(), one.kept);
        assert!(text.lines().all(|l| l.to_lowercase().contains(&format!(" {} (", process.to_lowercase()))), "another process got through");
    }

    /// A trace recorded while FreeTV ran (it logs its requests under CFNetwork), by hand:
    /// `ATV_TRACE=x.trace ATV_PROCESS=FreeTV cargo test -p qa-tool export_network_from_a_real_trace -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn export_network_from_a_real_trace() {
        let trace = PathBuf::from(std::env::var("ATV_TRACE").expect("set ATV_TRACE"));
        let process = std::env::var("ATV_PROCESS").unwrap_or_else(|_| "FreeTV".into());
        let out = std::env::temp_dir().join("qa-atv-network-test.txt");
        let run = |topics: &[&str]| LogFilter {processes: vec![process.clone()], topics: topics.iter().map(|t| t.to_string()).collect(), ..LogFilter::default()}.prepared();
        let own = export_log(&trace, &out, &run(&[])).await.unwrap();
        let network = export_log(&trace, &out, &run(&["com.apple.cfnetwork:", "com.apple.network:"])).await.unwrap();
        let requests = export_log(&trace, &out, &run(&["com.apple.cfnetwork:summary"])).await.unwrap();
        let text = std::fs::read_to_string(&out).unwrap();
        let _ = std::fs::remove_file(&out);
        println!("{process}: everything {}, network {}, requests {} (of {} rows in the trace)", own.kept, network.kept, requests.kept, own.total);
        assert!(requests.kept > 0 && requests.kept < network.kept && network.kept < own.kept);
        assert!(text.lines().all(|l| l.contains("[com.apple.CFNetwork:Summary]") && l.contains("summary for ")), "a line that is not a CFNetwork summary got through");
        println!("first request: {:?}", text.lines().next());
    }

    #[test]
    fn bad_json_is_an_error() {
        assert!(parse_devices("{").is_err());
        assert!(parse_info("{}").is_err());
    }
}
