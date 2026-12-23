use futures::future::join_all;
use tauri::{AppHandle, Runtime};
use tauri_plugin_shell::ShellExt;

use crate::error::Error;

// ---------------------------------------------------------------------------
// Data types
// ---------------------------------------------------------------------------

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct AdbDevice {
    pub serial: String,
    pub state: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct AdbPackageInfo {
    pub id: String,
    pub name: String,
    #[serde(rename = "versionName")]
    pub version_name: String,
}

// ---------------------------------------------------------------------------
// App name / sort helpers (Android TV)
// ---------------------------------------------------------------------------

fn app_name(package_id: &str) -> Option<&'static str> {
    match package_id {
        #[cfg(not(feature = "lite"))]
        "tv.freetv.androidtv" => Some("FreeTV"),
        #[cfg(not(feature = "lite"))]
        "tv.freetv.androidtv.uat" | "tv.freetv.portal.preprod" => Some("FreeTV UAT"),
        "il.co.stingtv.atv" | "com.stingtv.androidtv" => Some("StingTV"),
        "il.co.stingtv.staging" | "com.stingtv.androidtv.staging" => Some("StingTV Staging"),
        "il.co.yes.yesplus" | "com.yes.yestv" | "tv.yes.androidtv" => Some("Yes+"),
        "il.co.partnertv.atv" | "tv.partner.androidtv" => Some("PartnerTV"),
        "il.co.partnertv.atv.staging" | "tv.partner.androidtv.staging" => {
            Some("PartnerTV Staging")
        }
        "com.cellcom.cellcom_tv" | "tv.cellcom.androidtv" => Some("CellcomTV"),
        "tv.cellcom.androidtv.stg" => Some("CellcomTV STG"),
        "com.hot.stb" | "il.co.hotnet.stb" => Some("Hot"),
        "com.hot.nexttv" | "il.co.hot.nexttv" => Some("NextTV"),
        "com.disney.disneyplus" => Some("Disney+"),
        "com.warnermedia.max" | "com.hbo.hbomax" => Some("HBO"),
        "com.netflix.mediaclient" => Some("Netflix"),
        "com.amazon.venezia" => Some("Amazon"),
        "com.apple.appletv" => Some("Apple TV+"),
        // Ids seen on our test sets whose brand the derived name would miss.
        "com.netflix.ninja" => Some("Netflix"),
        "com.disneyplus.mea" => Some("Disney+ MEA"),
        "com.wbd.stream" => Some("HBO Max"),
        "com.amazon.amazonvideo.livingroom" => Some("Prime Video"),
        "il.net.hot.nexttv" => Some("NextTV"),
        "com.google.android.youtube.tv" => Some("YouTube"),
        "com.google.android.youtube.tvmusic" => Some("YouTube Music"),
        "com.google.android.play.games" => Some("Play Games"),
        "com.android.vending" => Some("Play Store"),
        "com.plexapp.android" => Some("Plex"),
        "com.spotify.tv.android" => Some("Spotify"),
        "com.esaba.downloader" => Some("Downloader"),
        "com.nousguide.android.rbtv" => Some("Red Bull TV"),
        "com.applicaster.il.ch1" => Some("Kan 11"),
        _ => None,
    }
}

/// Name for a package the whitelist above does not know: the longest segment of its id
/// that is not a prefix every id carries, title-cased — the brand, more often than not
/// (`com.netflix.ninja` ⇒ Netflix, `com.google.android.youtube.tv` ⇒ Youtube). A guess:
/// the row shows the full id next to it, and a name worth getting right belongs in
/// `app_name()` above.
fn derived_name(package_id: &str) -> String {
    const GENERIC: [&str; 12] = [
        "com", "org", "net", "il", "co", "tv", "android", "atv", "app", "apps", "mobile", "client",
    ];
    let segment = package_id
        .split('.')
        .filter(|s| !s.is_empty() && !GENERIC.contains(&s.to_lowercase().as_str()))
        .max_by_key(|s| s.len())
        .unwrap_or(package_id);
    let mut chars = segment.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => package_id.to_owned(),
    }
}

fn sort_key(name: &str) -> u32 {
    let brands = [
        #[cfg(not(feature = "lite"))]
        "FreeTV",
        "Yes", "Sting", "Partner", "Cellcom", "Hot", "NextTV", "Disney+", "HBO",
        "Netflix", "Amazon", "Apple TV+",
    ];
    let name_lower = name.to_lowercase();
    for (i, brand) in brands.iter().enumerate() {
        if name_lower.contains(&brand.to_lowercase()) {
            let variant =
                name.contains("UAT") || name.contains("Staging") || name.contains("STG");
            return (i as u32) * 10 + if variant { 1 } else { 0 };
        }
    }
    999
}

// ---------------------------------------------------------------------------
// Android TV helpers (ADB sidecar)
// ---------------------------------------------------------------------------

pub(super) async fn run_adb<R: Runtime>(app: &AppHandle<R>, args: &[&str]) -> Result<String, Error> {
    let output = app
        .shell()
        .sidecar("adb")
        .map_err(|e| Error::new(format!("Failed to create ADB sidecar: {e}")))?
        .args(args)
        .output()
        .await
        .map_err(|e| Error::new(format!("Failed to run ADB: {e}")))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(Error::new(if stderr.is_empty() {
            format!("adb exited with code {:?}", output.status.code())
        } else {
            stderr
        }));
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

// ---------------------------------------------------------------------------
// Android TV commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub(crate) async fn adb_list_devices<R: Runtime>(app: AppHandle<R>) -> Result<Vec<AdbDevice>, Error> {
    let out = run_adb(&app, &["devices"]).await?;
    let devices = out
        .lines()
        .skip(1)
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .filter_map(|l| {
            let mut parts = l.splitn(2, char::is_whitespace);
            let serial = parts.next()?.trim().to_string();
            let state = parts.next().unwrap_or("device").trim().to_string();
            if serial.is_empty() { None } else { Some(AdbDevice { serial, state }) }
        })
        .collect();
    Ok(devices)
}

#[tauri::command]
pub(crate) async fn adb_connect<R: Runtime>(app: AppHandle<R>, host: String) -> Result<String, Error> {
    let target = if host.contains(':') { host.clone() } else { format!("{host}:5555") };
    let output = app.shell().sidecar("adb")
        .map_err(|e| Error::new(format!("Failed to create ADB sidecar: {e}")))?
        .args(["connect", &target]).output().await
        .map_err(|e| Error::new(format!("Failed to run ADB: {e}")))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let combined = [stdout.as_str(), stderr.as_str()].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join("\n");
    if !output.status.success() || regex::Regex::new(r"(?i)failed|error|unable|cannot|missing|refused|timed out").unwrap().is_match(&combined) {
        return Err(Error::new(if combined.is_empty() { format!("adb exited with code {:?}", output.status.code()) } else { combined }));
    }
    Ok(if combined.is_empty() { format!("connected to {target}") } else { combined })
}

#[tauri::command]
pub(crate) async fn adb_disconnect<R: Runtime>(app: AppHandle<R>, serial: String) -> Result<(), Error> {
    run_adb(&app, &["disconnect", &serial]).await?;
    Ok(())
}

/// Package ids the TV itself shows on a home screen — every app with a MAIN launcher
/// activity, leanback or phone-style. Empty when `cmd package` is unavailable (older
/// firmware), which makes the caller fall back to the full package list.
async fn launchable_package_ids<R: Runtime>(app: &AppHandle<R>, serial: &str) -> Vec<String> {
    let mut ids: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    for category in [
        "android.intent.category.LEANBACK_LAUNCHER",
        "android.intent.category.LAUNCHER",
    ] {
        let Ok(out) = run_adb(
            app,
            &[
                "-s", serial, "shell", "cmd", "package", "query-activities", "--brief",
                "-a", "android.intent.action.MAIN", "-c", category,
            ],
        )
        .await
        else {
            continue;
        };
        for line in out.lines() {
            // `--brief` prints one `<package>/<activity>` per match, plus plain header lines.
            let Some((pkg, _)) = line.trim().split_once('/') else { continue };
            let looks_like_id = pkg.contains('.')
                && pkg
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_');
            if looks_like_id {
                ids.insert(pkg.to_owned());
            }
        }
    }
    ids.into_iter().collect()
}

#[tauri::command]
pub(crate) async fn adb_list_packages<R: Runtime>(app: AppHandle<R>, serial: String) -> Result<Vec<AdbPackageInfo>, Error> {
    let mut ids = launchable_package_ids(&app, &serial).await;
    if ids.is_empty() {
        let list_out = run_adb(&app, &["-s", &serial, "shell", "pm", "list", "packages"]).await?;
        ids = list_out.lines().filter_map(|l| l.strip_prefix("package:")).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
    }
    // Known brands in their usual order first; everything else alphabetically after them.
    // `sort_key` only speaks for whitelisted names — it matches brands as substrings, and
    // a derived name like "Photos" would otherwise sort with "Hot".
    let mut named: Vec<(String, String)> = ids.iter().map(|id| {
        match app_name(id) {
            Some(name) => (id.clone(), name.to_owned()),
            None => (id.clone(), derived_name(id)),
        }
    }).collect();
    named.sort_by_key(|(id, name)| {
        let key = if app_name(id).is_some() { sort_key(name) } else { u32::MAX };
        (key, name.to_lowercase())
    });
    let version_futures: Vec<_> = named.iter().map(|(id, _)| {
        let app = app.clone(); let serial = serial.clone(); let id = id.clone();
        async move {
            run_adb(&app, &["-s", &serial, "shell", "pm", "dump", &id]).await.ok()
                .and_then(|s| s.lines().find_map(|l| l.trim().strip_prefix("versionName=").map(|v| v.trim().to_string())))
                .unwrap_or_default()
        }
    }).collect();
    let versions: Vec<String> = join_all(version_futures).await;
    let results: Vec<AdbPackageInfo> = named.iter().zip(versions.iter()).map(|((id, name), version)| AdbPackageInfo { id: id.clone(), name: name.clone(), version_name: version.clone() }).collect();
    Ok(results)
}

#[tauri::command]
pub(crate) async fn adb_get_prop<R: Runtime>(app: AppHandle<R>, serial: String, prop: String) -> Result<String, Error> {
    let out = run_adb(&app, &["-s", &serial, "shell", "getprop", &prop]).await?;
    Ok(out.trim().to_string())
}

#[tauri::command]
pub(crate) async fn adb_launch<R: Runtime>(app: AppHandle<R>, serial: String, package_id: String) -> Result<(), Error> {
    // `monkey -p <pkg> 1` starts the activity the launcher shows (verified on a Xiaomi TV). A bare
    // `am start -a MAIN -p` takes the first MAIN activity, which for Play Store is a setup screen
    // that needs a permission shell lacks (SecurityException: PLAY_SETUP_SERVICE).
    let out = run_adb(&app, &["-s", &serial, "shell", "monkey", "-p", &package_id, "1"]).await;
    if matches!(&out, Ok(o) if o.contains("Events injected: 1")) {
        return Ok(());
    }
    // `monkey` only looks for a LAUNCHER activity. A TV-only app such as Yes+ declares just
    // LEANBACK_LAUNCHER, so monkey aborts ("No activities found to run"), and `am start -a MAIN -p`
    // cannot resolve it either — yet it prints the error and exits 0, so the click looked like
    // success while nothing opened. Resolve the activity the launcher shows and start it by name.
    for category in ["android.intent.category.LEANBACK_LAUNCHER", "android.intent.category.LAUNCHER"] {
        let Ok(resolved) = run_adb(
            &app,
            &["-s", &serial, "shell", "cmd", "package", "resolve-activity", "--brief",
              "-a", "android.intent.action.MAIN", "-c", category, &package_id],
        )
        .await
        else {
            continue;
        };
        let Some(component) = parse_resolved_component(&resolved, &package_id) else { continue };
        let started = run_adb(&app, &["-s", &serial, "shell", "am", "start", "-n", &component]).await?;
        if started.contains("Error:") {
            return Err(Error::new(format!("Could not start {component}: {}", started.trim())));
        }
        return Ok(());
    }
    Err(Error::new(format!("{package_id} has no launchable activity")))
}

/// The `<package>/<activity>` line of `cmd package resolve-activity --brief`, which also prints a
/// `priority=…` header line. `None` when nothing resolved (the command then prints no component).
fn parse_resolved_component(out: &str, package_id: &str) -> Option<String> {
    let prefix = format!("{package_id}/");
    out.lines().map(str::trim).find(|l| l.starts_with(&prefix)).map(str::to_owned)
}

/// Whether `package_id` is the app on screen now. `adb_launch` returns once the TV has accepted
/// the start; the app can take several seconds more to draw, which the UI polls this to show.
#[tauri::command]
pub(crate) async fn adb_is_foreground<R: Runtime>(app: AppHandle<R>, serial: String, package_id: String) -> Result<bool, Error> {
    let out = run_adb(&app, &["-s", &serial, "shell", "dumpsys", "activity", "activities"]).await?;
    let needle = format!(" {package_id}/");
    Ok(out.lines().any(|l| l.contains("ResumedActivity") && l.contains(&needle)))
}

#[tauri::command]
pub(crate) async fn adb_force_stop<R: Runtime>(app: AppHandle<R>, serial: String, package_id: String) -> Result<(), Error> {
    run_adb(&app, &["-s", &serial, "shell", "am", "force-stop", &package_id]).await?;
    Ok(())
}

/// Saves what the TV is showing as a PNG at `path`: `screencap` on the TV, `adb pull`, then delete the
/// temp file. Not `exec-out screencap -p`: the shell plugin's `output()` splits stdout on every CR/LF
/// and rejoins it with `\n`, which corrupts binary data (the PNG header gains a byte). Protected
/// video (DRM) comes out black: the TV blanks it.
#[tauri::command]
pub(crate) async fn adb_screenshot<R: Runtime>(app: AppHandle<R>, serial: String, path: String) -> Result<(), Error> {
    const TMP: &str = "/data/local/tmp/qa-tool-screenshot.png";
    run_adb(&app, &["-s", &serial, "shell", "screencap", "-p", TMP]).await?;
    let pulled = run_adb(&app, &["-s", &serial, "pull", TMP, &path]).await;
    let _ = run_adb(&app, &["-s", &serial, "shell", "rm", "-f", TMP]).await;
    pulled.map(|_| ())
}

/// Opens, on the TV itself, the screen that searches for a new remote or Bluetooth accessory
/// (Settings → Remotes & Accessories → Add accessory), so QA need not reach it with the old remote.
/// Tries the Android TV Settings activity first, then its action, then the generic Bluetooth
/// settings. `am start` prints `Error…` or `unable to resolve Intent` and still exits 0 when the
/// target is missing, so the output is what says whether one opened.
#[tauri::command]
pub(crate) async fn adb_open_remote_pairing<R: Runtime>(app: AppHandle<R>, serial: String) -> Result<(), Error> {
    const ATTEMPTS: [[&str; 2]; 3] = [
        ["-n", "com.android.tv.settings/.accessories.AddAccessoryActivity"],
        ["-a", "com.android.tv.settings.accessories.ADD_ACCESSORY_SETTINGS"],
        ["-a", "android.settings.BLUETOOTH_SETTINGS"],
    ];
    let mut last = String::new();
    for target in ATTEMPTS {
        let mut args = vec!["-s", serial.as_str(), "shell", "am", "start"];
        args.extend(target);
        let out = run_adb(&app, &args).await?;
        if !out.contains("Error") && !out.contains("unable to resolve") {
            return Ok(());
        }
        last = out;
    }
    Err(Error::new(format!("This TV has no screen for adding a remote: {}", last.trim())))
}

/// Presses remote keys in order: `KEYCODE_DPAD_UP`, `KEYCODE_HOME`, …
///
/// Several keys go in one `input keyevent A B C`: where `input` starts a new process per call
/// (about a second each), a burst of presses would otherwise trail far behind the clicks.
#[tauri::command]
pub(crate) async fn adb_key_event<R: Runtime>(app: AppHandle<R>, serial: String, keycodes: Vec<String>) -> Result<(), Error> {
    if let Some(bad) = bad_keycode(&keycodes) {
        return Err(Error::new(format!("Invalid keycode: {bad}")));
    }
    // Google TV ignores an injected KEYCODE_SETTINGS (seen on a MiTV-AFKR0), so that key opens
    // the Settings app instead, between the keys around it.
    for (i, run) in keycodes.split(|k| k == "KEYCODE_SETTINGS").enumerate() {
        if i > 0 {
            run_adb(&app, &["-s", &serial, "shell", "am", "start", "-a", "android.settings.SETTINGS"]).await?;
        }
        if !run.is_empty() {
            run_input(&app, &serial, &format!("keyevent {}", run.join(" "))).await?;
        }
    }
    Ok(())
}

/// Types into the focused field, as the TV's on-screen keyboard would.
#[tauri::command]
pub(crate) async fn adb_input_text<R: Runtime>(app: AppHandle<R>, serial: String, text: String) -> Result<(), Error> {
    if text.is_empty() {
        return Ok(());
    }
    check_text(&text).map_err(Error::new)?;
    run_input(&app, &serial, &input_text_args(&text)).await
}

/// The first keycode that is not a bare name or number. `adb shell` hands its arguments to the
/// TV's shell as one string, so anything but letters, digits and `_` (or nothing at all) is refused.
fn bad_keycode(keycodes: &[String]) -> Option<&String> {
    keycodes.iter().find(|k| k.is_empty() || !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
}

/// `input text` cannot type non-ASCII (Hebrew, accents): it drops the characters and still exits 0,
/// so the field would stay empty with no error. Refuse it up front, with a message QA can act on.
fn check_text(text: &str) -> Result<(), String> {
    if text.is_ascii() {
        Ok(())
    } else {
        Err("The TV's text input takes English letters, digits and symbols only (no Hebrew or other scripts).".to_string())
    }
}

/// `input text` reads `%s` as a space and splits on real ones; the whole argument is
/// single-quoted for the TV's shell, so `&`, `;`, `$` and quotes arrive as typed.
fn input_text_args(text: &str) -> String {
    let arg = text.replace(' ', "%s").replace('\'', r"'\''");
    format!("text '{arg}'")
}

/// `cmd input …` talks to the running input service and answers in well under 100 ms;
/// `input …` starts a fresh app_process each time and takes about a second. Firmware without
/// the `cmd` form gets the slow one. It says so on **stderr** and still exits 0 — a Xiaomi
/// MiTV-AFKR0 (Android 11) answers `No shell command implementation.` — hence the `2>&1`:
/// without it the failure reads as an empty, successful press and no key reaches the TV.
async fn run_input<R: Runtime>(app: &AppHandle<R>, serial: &str, args: &str) -> Result<(), Error> {
    match run_adb(app, &["-s", serial, "shell", &format!("cmd input {args} 2>&1")]).await {
        Ok(out) if out.trim().is_empty() => Ok(()),
        _ => run_adb(app, &["-s", serial, "shell", &format!("input {args}")]).await.map(|_| ()),
    }
}

/// `-k` removes the app but keeps its data and cache, so an older build installed afterwards can
/// find the login again.
fn uninstall_args(serial: &str, package_id: &str, keep_data: bool) -> Vec<String> {
    let mut args = vec!["-s".to_string(), serial.to_string(), "uninstall".to_string()];
    if keep_data {
        args.push("-k".to_string());
    }
    args.push(package_id.to_string());
    args
}

#[tauri::command]
pub(crate) async fn adb_uninstall<R: Runtime>(
    app: AppHandle<R>,
    serial: String,
    package_id: String,
    keep_data: Option<bool>,
) -> Result<(), Error> {
    let args = uninstall_args(&serial, &package_id, keep_data.unwrap_or(false));
    run_adb(&app, &args.iter().map(String::as_str).collect::<Vec<_>>()).await?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn adb_install<R: Runtime>(
    app: AppHandle<R>,
    serial: String,
    apk_path: String,
    downgrade: Option<bool>,
) -> Result<(), Error> {
    // `-d` lets an older version replace a newer one. A retail TV honours it only for a
    // debuggable app; for a release build pm still answers INSTALL_FAILED_VERSION_DOWNGRADE.
    let mut args = vec!["-s", serial.as_str(), "install", "-r"];
    if downgrade.unwrap_or(false) {
        args.push("-d");
    }
    args.push(&apk_path);
    run_adb(&app, &args).await?;
    Ok(())
}


#[cfg(test)]
mod tests {
    use super::{bad_keycode, check_text, derived_name, input_text_args, parse_resolved_component, uninstall_args};

    #[test]
    fn uninstall_keeps_the_data_only_when_asked() {
        assert_eq!(uninstall_args("tv:5555", "a.b", true), ["-s", "tv:5555", "uninstall", "-k", "a.b"]);
        assert_eq!(uninstall_args("tv:5555", "a.b", false), ["-s", "tv:5555", "uninstall", "a.b"]);
    }

    #[test]
    fn resolved_component_skips_the_priority_header() {
        let out = "priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false\n\
                   il.co.yes.yesplus/com.onoapps.yestv.ui.activities.splash.SplashActivity\n";
        assert_eq!(
            parse_resolved_component(out, "il.co.yes.yesplus").as_deref(),
            Some("il.co.yes.yesplus/com.onoapps.yestv.ui.activities.splash.SplashActivity")
        );
        assert_eq!(parse_resolved_component("No activity found\n", "il.co.yes.yesplus"), None);
    }

    #[test]
    fn derived_name_picks_the_brand() {
        assert_eq!(derived_name("com.netflix.ninja"), "Netflix");
        assert_eq!(derived_name("com.google.android.youtube.tv"), "Youtube");
        assert_eq!(derived_name("com.nordvpn.android"), "Nordvpn");
        assert_eq!(derived_name("il.co.stingtv.atv"), "Stingtv");
        // Nothing but generic segments: the id itself, rather than an empty row.
        assert_eq!(derived_name("tv.android"), "Tv.android");
    }

    #[test]
    fn input_text_survives_the_shell() {
        assert_eq!(input_text_args("free tv"), "text 'free%stv'");
        assert_eq!(input_text_args("it's $HOME & co"), r"text 'it'\''s%s$HOME%s&%sco'");
    }

    #[test]
    fn bad_keycode_lets_names_and_numbers_through() {
        let ok = vec!["KEYCODE_DPAD_UP".to_string(), "66".to_string()];
        assert_eq!(bad_keycode(&ok), None);
    }

    #[test]
    fn bad_keycode_refuses_shell_text_and_empty() {
        let bad = vec!["KEYCODE_HOME".to_string(), "KEYCODE_UP; reboot".to_string()];
        assert_eq!(bad_keycode(&bad), Some(&"KEYCODE_UP; reboot".to_string()));
        assert!(bad_keycode(&["".to_string()]).is_some());
    }

    #[test]
    fn check_text_is_ascii_only() {
        assert!(check_text("free tv 123 & co").is_ok());
        assert!(check_text("שלום").is_err());
        assert!(check_text("café").is_err());
    }
}
