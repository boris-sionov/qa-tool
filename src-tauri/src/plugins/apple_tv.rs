//! Apple TV, through Xcode's `xcrun devicectl` (macOS only).
//! The log comes from Instruments' Logging template (`xcrun xctrace`, see `atv_log_start`).

use std::path::{Path, PathBuf};
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime};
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

/// What devicectl's stderr means for QA: no Xcode, or its own `ERROR:` line.
pub(crate) fn xcode_error(stderr: &str) -> Error {
    if stderr.contains("unable to find utility") || stderr.contains("xcrun: error") {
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
    let converted = std::process::Command::new("sips")
        .args(["-s", "format", "jpeg", "-s", "formatOptions", "90", "-Z", "1920"])
        .arg(&png)
        .arg("--out")
        .arg(&jpg)
        .no_window()
        .output();
    let _ = std::fs::remove_file(&png);
    match converted {
        Ok(out) if out.status.success() && jpg.exists() => Ok(jpg),
        Ok(out) => Err(Error::new(format!("Could not save the screenshot: {}", String::from_utf8_lossy(&out.stderr).trim()))),
        Err(e) => Err(e.into()),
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

/// Stops the recording and returns its log as text lines, oldest first.
#[tauri::command]
pub(crate) async fn atv_log_finish() -> Result<Vec<String>, Error> {
    let rec = take_recording().ok_or_else(|| Error::new("No log is being collected"))?;
    let trace = end_recording(rec).await;
    let export = Command::new("xcrun")
        .args(["xctrace", "export", "--input"])
        .arg(&trace)
        .args(["--xpath", r#"/trace-toc/run[@number="1"]/data/table[@schema="os-log"]"#])
        .no_window()
        .output()
        .await;
    let _ = std::fs::remove_dir_all(&trace);
    let export = export?;
    if !export.status.success() {
        return Err(Error::new(format!("Could not read the recorded log: {}", String::from_utf8_lossy(&export.stderr).trim())));
    }
    Ok(parse_oslog(&String::from_utf8_lossy(&export.stdout)))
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

/// Turns `xctrace export`'s os-log table into one line per message:
/// `<time since start> <process (pid)> [<subsystem>:<category>] <<type>> <message>`.
/// The export writes a value in full once (`id="7" fmt="…"`) and refers back to it later (`ref="7"`).
pub(crate) fn parse_oslog(xml: &str) -> Vec<String> {
    let tag = regex::Regex::new(r#"<(/?)([A-Za-z0-9-]+)([^>]*?)(/?)>"#).unwrap();
    let attr = |attrs: &str, name: &str| {
        regex::Regex::new(&format!(r#"\b{name}="([^"]*)""#)).unwrap().captures(attrs).map(|c| unescape(&c[1]))
    };
    let mut known: HashMap<String, String> = HashMap::new();
    let mut lines = Vec::new();
    for row in xml.split("<row>").skip(1) {
        let row = row.split("</row>").next().unwrap_or_default();
        let mut columns: Vec<String> = Vec::new();
        let mut depth = 0usize;
        for t in tag.captures_iter(row) {
            let (closing, attrs, self_closing) = (&t[1] == "/", &t[3], &t[4] == "/");
            if closing {
                depth = depth.saturating_sub(1);
                continue;
            }
            let id = attr(attrs, "id");
            let fmt = attr(attrs, "fmt");
            if let (Some(id), Some(fmt)) = (&id, &fmt) {
                known.insert(id.clone(), fmt.clone());
            }
            if depth == 0 {
                let value = fmt.or_else(|| attr(attrs, "ref").and_then(|r| known.get(&r).cloned())).unwrap_or_default();
                columns.push(value);
            }
            if !self_closing {
                depth += 1;
            }
        }
        // time, thread, process, type, format string, backtrace, subsystem, category, message
        let col = |i: usize| columns.get(i).map(String::as_str).unwrap_or_default();
        let message = col(8).trim().replace('\n', " ");
        lines.push(format!("{} {} [{}:{}] <{}> {}", col(0), col(2), col(6), col(7), col(3), message));
    }
    lines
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
        let lines = atv_log_finish().await.unwrap();
        atv_kill(tv.udid.clone(), prod.path.clone()).await.unwrap();
        let freetv = lines.iter().filter(|l| l.contains(" FreeTV (")).count();
        println!("log: {} lines, {freetv} from FreeTV; first: {:?}", lines.len(), lines.iter().find(|l| l.contains(" FreeTV (")));
        assert!(freetv > 0, "no FreeTV lines in {} log lines", lines.len());
    }

    #[test]
    fn bad_json_is_an_error() {
        assert!(parse_devices("{").is_err());
        assert!(parse_info("{}").is_err());
    }
}
