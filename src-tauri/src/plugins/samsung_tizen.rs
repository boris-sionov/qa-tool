// Minimal SDB/ADB wire protocol implementation.
// Samsung SDB (port 26101) uses the same protocol as ADB but without RSA auth.
// We implement just enough to open a shell service and read the response.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, plugin::{Builder, TauriPlugin}, Runtime};
use super::no_window::NoWindow;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;

use crate::error::Error;

// ── Data types ───────────────────────────────────────────────────────────────

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct TizenAppInfo {
    pub id: String,
    pub name: String,
    #[serde(rename = "versionName")]
    pub version_name: String,
    #[serde(rename = "runtimeId")]
    pub runtime_id: Option<String>,
    #[serde(rename = "tizenId")]
    pub tizen_id: Option<String>,
    #[serde(rename = "appIndex")]
    pub app_index: Option<String>,
}


/// What `config.xml` says about a WGT, so the UI can pick the environment icon for it
/// before the install starts.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TizenWgtInfo {
    pub id: String,
    pub name: String,
    /// `<widget version="…">` — the build version, which the environment badge prints.
    pub version: String,
    /// Entry the package calls its icon, `icon.png` when `config.xml` does not say.
    pub icon: String,
}

// ── Signed install helpers ───────────────────────────────────────────────────

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallProgress {
    pub step: String,
    pub message: String,
    pub percent: u8,
}

/// The `config.xml` that describes a WGT — the `.buildResult/` one when the package is
/// double-packaged, since that is the copy the install flow keeps.
fn wgt_config_xml(file_path: &str) -> Result<String, Error> {
    use zip::ZipArchive;

    let file = std::fs::File::open(file_path)
        .map_err(|e| Error::new(format!("Cannot open {file_path}: {e}")))?;
    let mut zip = ZipArchive::new(file)
        .map_err(|e| Error::new(format!("Not a valid ZIP/WGT: {e}")))?;

    for name in [".buildResult/config.xml", "config.xml"] {
        if let Ok(mut entry) = zip.by_name(name) {
            let mut xml = String::new();
            entry
                .read_to_string(&mut xml)
                .map_err(|e| Error::new(format!("Cannot read {name}: {e}")))?;
            return Ok(xml);
        }
    }
    Err(Error::new(format!("{file_path} has no config.xml")))
}

/// Stages a WGT for signing under the temp dir, never touching the source — signing rewrites
/// the file in place and the source is the user's download. The caller deletes the temp file.
///
/// Two things happen on the way through:
///
/// - A double-packaged WGT (the CI build ships the app at the root *and* inside `.buildResult/`)
///   is rebuilt from `.buildResult/` alone. Old signatures are dropped; `tizen package` writes
///   fresh ones.
/// - `icon`, when given, replaces the named entry's bytes. It is how a sideloaded FreeTV build
///   gets its environment badge: the icon has to be inside the package, because a retail Samsung
///   TV will not let sdb write to the icon directory after the install.
///
/// A package that needs neither is copied rather than rebuilt.
fn stage_wgt(file_path: &str, icon: Option<(&str, &[u8])>) -> Result<std::path::PathBuf, Error> {
    use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions, CompressionMethod};

    let file = std::fs::File::open(file_path)
        .map_err(|e| Error::new(format!("Cannot open {file_path}: {e}")))?;
    let mut probe = ZipArchive::new(file)
        .map_err(|e| Error::new(format!("Not a valid ZIP/WGT: {e}")))?;

    let names: Vec<String> = (0..probe.len())
        .filter_map(|i| probe.by_index(i).ok().map(|e| e.name().to_owned()))
        .collect();

    let double_packed = names.iter().any(|n| n == ".buildResult/config.xml")
        && names.iter().any(|n| n == "config.xml");

    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temp_path = std::env::temp_dir().join(format!("wgt-repack-{ts}.wgt"));

    if !double_packed && icon.is_none() {
        std::fs::copy(file_path, &temp_path)
            .map_err(|e| Error::new(format!("Cannot stage {file_path}: {e}")))?;
        return Ok(temp_path);
    }

    let out_file = std::fs::File::create(&temp_path)
        .map_err(|e| Error::new(format!("Cannot create temp file: {e}")))?;
    let mut writer = ZipWriter::new(out_file);
    let opts = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated);

    let src_file = std::fs::File::open(file_path)
        .map_err(|e| Error::new(format!("Cannot re-open source: {e}")))?;
    let mut src = ZipArchive::new(src_file)
        .map_err(|e| Error::new(format!("Cannot re-read ZIP: {e}")))?;

    let mut icon_written = false;
    for i in 0..src.len() {
        let mut entry = src.by_index(i)
            .map_err(|e| Error::new(format!("ZIP entry {i}: {e}")))?;
        let raw = entry.name().replace('\\', "/");
        let name = if double_packed {
            let Some(stripped) = raw.strip_prefix(".buildResult/") else { continue };
            stripped.to_owned()
        } else {
            raw.clone()
        };
        if name.is_empty() { continue }
        if name == "author-signature.xml" || name == "signature1.xml" { continue }
        if raw.ends_with('/') {
            writer.add_directory(&name, opts)
                .map_err(|e| Error::new(format!("Cannot add dir {name}: {e}")))?;
            continue;
        }
        writer.start_file(&name, opts)
            .map_err(|e| Error::new(format!("Cannot start file {name}: {e}")))?;
        match icon {
            Some((icon_name, bytes)) if name == icon_name => {
                writer.write_all(bytes)
                    .map_err(|e| Error::new(format!("Cannot write {name}: {e}")))?;
                icon_written = true;
            }
            _ => {
                std::io::copy(&mut entry, &mut writer)
                    .map_err(|e| Error::new(format!("Cannot copy {name}: {e}")))?;
            }
        }
    }

    // `config.xml` can name an icon the package does not actually carry.
    if let Some((icon_name, bytes)) = icon {
        if !icon_written {
            writer.start_file(icon_name, opts)
                .map_err(|e| Error::new(format!("Cannot start file {icon_name}: {e}")))?;
            writer.write_all(bytes)
                .map_err(|e| Error::new(format!("Cannot write {icon_name}: {e}")))?;
        }
    }

    writer.finish()
        .map_err(|e| Error::new(format!("Cannot finish ZIP: {e}")))?;

    Ok(temp_path)
}

/// Signs a WGT in-place using the Tizen CLI `package` command.
fn sign_wgt(file_path: &str, profile: &str, tizen_studio_path: &str) -> Result<(), Error> {
    #[cfg(target_os = "windows")]
    let tizen_bin = format!(r"{tizen_studio_path}\tools\ide\bin\tizen.bat");
    #[cfg(not(target_os = "windows"))]
    let tizen_bin = format!("{tizen_studio_path}/tools/ide/bin/tizen");

    if !std::path::Path::new(&tizen_bin).exists() {
        return Err(Error::new(format!(
            "Tizen Studio CLI not found at {tizen_bin}. Check your certificate configuration."
        )));
    }

    let out = Command::new(&tizen_bin)
        .args(["package", "-t", "wgt", "-s", profile, "--", file_path])
        .no_window()
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| Error::new(format!("Failed to run tizen package: {e}")))?;

    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();

    if !out.status.success() || !stdout.contains("is created successfully") {
        return Err(Error::new(format!(
            "Signing failed (profile: {profile}):\n{stdout}\n{stderr}"
        )));
    }
    Ok(())
}

// ── Certificate profile detection ────────────────────────────────────────────

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TizenCertProfile {
    pub name: String,
    pub active: bool,
    /// DUIDs of the TVs this profile's distributor certificate was issued for.
    /// Empty when `device-profile.xml` is missing next to the distributor key.
    pub duids: Vec<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TizenStudioInfo {
    pub path: String,
    pub version: String,
    pub profiles: Vec<TizenCertProfile>,
}

pub(super) fn parse_cert_profiles(xml_path: &str) -> Vec<TizenCertProfile> {
    let Ok(content) = std::fs::read_to_string(xml_path) else { return vec![] };
    let active = regex::Regex::new(r#"<profiles[^>]+active="([^"]+)""#)
        .unwrap()
        .captures(&content)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_owned())
        .unwrap_or_default();
    let distributor_key = regex::Regex::new(
        r#"<profileitem[^>]*\bdistributor="1"[^>]*\bkey="([^"]*)""#,
    )
    .unwrap();
    regex::Regex::new(r#"(?s)<profile\s+name="([^"]+)"(.*?)</profile>"#)
        .unwrap()
        .captures_iter(&content)
        .map(|c| {
            let name = c[1].to_owned();
            let is_active = name == active;
            let duids = distributor_key
                .captures(&c[2])
                .and_then(|k| k.get(1))
                .map(|m| m.as_str())
                .filter(|path| !path.is_empty())
                .map(read_profile_duids)
                .unwrap_or_default();
            TizenCertProfile { active: is_active, name, duids }
        })
        .collect()
}

/// Reads the TV DUIDs a distributor certificate was issued for. Samsung writes them
/// into `device-profile.xml`, which the Certificate Manager drops next to the key.
fn read_profile_duids(distributor_key_path: &str) -> Vec<String> {
    let Some(dir) = std::path::Path::new(distributor_key_path).parent() else { return vec![] };
    let Ok(xml) = std::fs::read_to_string(dir.join("device-profile.xml")) else { return vec![] };
    regex::Regex::new(r"<TestDevice>([^<]*)</TestDevice>")
        .unwrap()
        .captures_iter(&xml)
        .map(|c| c[1].trim().to_owned())
        .filter(|d| !d.is_empty())
        .collect()
}

/// Picks the certificate profile to sign with, and the line to show while doing it.
///
/// A Samsung distributor certificate is issued for a fixed list of TV DUIDs. Signing with
/// a profile that does not cover the target TV yields a correctly signed package that the
/// TV still rejects with `install failed[118, -12] … Unsigned file error` — the same code
/// an actually unsigned package gets, which is why it reads as a packaging problem.
///
/// The saved profile wins when it covers the TV; otherwise the first profile that does is
/// used. Without a DUID — or without any profile declaring one — there is nothing to match
/// on, so the saved profile stands.
fn pick_cert_profile(
    saved: String,
    duid: Option<&str>,
    profiles: &[TizenCertProfile],
) -> Result<(String, String), Error> {
    let Some(duid) = duid.filter(|_| profiles.iter().any(|p| !p.duids.is_empty())) else {
        return Ok((saved, "Using selected certificate".to_owned()));
    };
    // `getduid` can echo more than the bare id, so test by containment.
    let haystack = duid.to_ascii_uppercase();
    let covers =
        |p: &TizenCertProfile| p.duids.iter().any(|d| haystack.contains(&d.to_ascii_uppercase()));

    if profiles.iter().any(|p| p.name == saved && covers(p)) {
        return Ok((saved, "Certificate matches this TV".to_owned()));
    }
    if let Some(matched) = profiles.iter().find(|p| covers(p)) {
        let note = format!("Using certificate '{}' — registered for this TV", matched.name);
        return Ok((matched.name.clone(), note));
    }

    let known = profiles
        .iter()
        .filter(|p| !p.duids.is_empty())
        .map(|p| format!("{} → {}", p.name, p.duids.join(", ")))
        .collect::<Vec<_>>()
        .join("\n");
    Err(Error::new(format!(
        "This TV is not covered by any Samsung certificate.\n\
         TV DUID: {duid}\n\
         Certificates on this machine:\n{known}\n\n\
         Open Certificate Manager and add this TV's DUID to a distributor certificate, or \
         create a profile for it. Installing with another TV's certificate fails with \
         'Unsigned file error'."
    )))
}

/// `profiles.xml` lives in Tizen Studio's data folder: the one `sdk.info` names
/// (`TIZEN_SDK_DATA_PATH`), else `tizen-studio-data` beside the install, else the one under $HOME.
pub(super) fn cert_profiles_path(tizen_studio_path: &str) -> String {
    let studio = std::path::Path::new(tizen_studio_path);
    let from_sdk_info = std::fs::read_to_string(studio.join("sdk.info"))
        .ok()
        .and_then(|info| super::tizen_prereq::sdk_value(&info, "TIZEN_SDK_DATA_PATH"));
    if let Some(data) = from_sdk_info {
        let candidate = std::path::Path::new(&data).join("profile").join("profiles.xml");
        if candidate.exists() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    if let Some(parent) = studio.parent() {
        let candidate = parent.join("tizen-studio-data/profile/profiles.xml");
        if candidate.exists() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_default();
    format!("{home}/tizen-studio-data/profile/profiles.xml")
}

fn sdb_serial(serial: &str) -> String {
    if serial.contains(':') {
        serial.to_string()
    } else {
        format!("{serial}:26101")
    }
}

// ── ADB/SDB message constants ────────────────────────────────────────────────
const CMD_CNXN: u32 = 0x4e584e43;
const CMD_OPEN: u32 = 0x4e45504f;
const CMD_OKAY: u32 = 0x59414b4f;
const CMD_WRTE: u32 = 0x45545257;
const CMD_CLSE: u32 = 0x45534c43;
const ADB_VERSION: u32 = 0x01000000;
/// The largest packet we say we accept. The TV sends us no more than this, and takes no more than
/// this from us in return: announcing 4096 made it refuse anything bigger, so the package went in
/// 4 KB pieces, one acknowledgement each (47 s for 9 MB). With 262144 it takes 32 KB pieces
/// (~1 MB/s, measured on a real TV 2026-12-01).
const MAX_PAYLOAD: u32 = 256 * 1024;

fn adb_crc32(data: &[u8]) -> u32 {
    data.iter().fold(0u32, |acc, &b| acc.wrapping_add(b as u32))
}

fn adb_write_msg(stream: &mut TcpStream, cmd: u32, arg0: u32, arg1: u32, data: &[u8]) -> std::io::Result<()> {
    let len = data.len() as u32;
    let crc = adb_crc32(data);
    let magic = cmd ^ 0xFFFFFFFF;
    let mut header = [0u8; 24];
    header[0..4].copy_from_slice(&cmd.to_le_bytes());
    header[4..8].copy_from_slice(&arg0.to_le_bytes());
    header[8..12].copy_from_slice(&arg1.to_le_bytes());
    header[12..16].copy_from_slice(&len.to_le_bytes());
    header[16..20].copy_from_slice(&crc.to_le_bytes());
    header[20..24].copy_from_slice(&magic.to_le_bytes());
    stream.write_all(&header)?;
    if !data.is_empty() {
        stream.write_all(data)?;
    }
    Ok(())
}

fn adb_read_msg(stream: &mut TcpStream) -> std::io::Result<(u32, u32, u32, Vec<u8>)> {
    let mut header = [0u8; 24];
    stream.read_exact(&mut header)?;
    let cmd  = u32::from_le_bytes(header[0..4].try_into().unwrap());
    let arg0 = u32::from_le_bytes(header[4..8].try_into().unwrap());
    let arg1 = u32::from_le_bytes(header[8..12].try_into().unwrap());
    let len  = u32::from_le_bytes(header[12..16].try_into().unwrap());
    let mut payload = vec![0u8; len as usize];
    if len > 0 {
        stream.read_exact(&mut payload)?;
    }
    Ok((cmd, arg0, arg1, payload))
}

/// Open a fresh TCP connection to the TV and perform the ADB CNXN handshake.
fn sdb_connect(addr: &str) -> Result<TcpStream, Error> {
    sdb_connect_with_limit(addr).map(|(stream, _)| stream)
}

/// `key:value` lines of the TV's `capability:` service — what `sdb capability` prints
/// (`platform_version:10.0`, `profile_name:tv`, `sdbd_version:2.2.31`, …).
fn parse_capabilities(text: &str) -> std::collections::HashMap<String, String> {
    text.lines()
        .filter_map(|line| line.split_once(':'))
        // The first line of the answer starts with a stray byte (`?secure_protocol`): keys begin at the
        // first letter.
        .map(|(k, v)| (k.trim_start_matches(|c: char| !c.is_ascii_alphanumeric()).trim().to_owned(), v.trim().to_owned()))
        .filter(|(k, _)| !k.is_empty() && !k.contains(' '))
        .collect()
}

/// Asks the TV what `sdb capability` asks: opens its `capability:` service and reads the answer.
/// This is where the Tizen version lives (`platform_version`); the CNXN banner only names the model.
/// Read-only, one short connection (the TV serves one session at a time), closed on return.
fn sdb_capabilities(addr: &str) -> Result<std::collections::HashMap<String, String>, Error> {
    let mut stream = sdb_connect(addr)?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
    adb_write_msg(&mut stream, CMD_OPEN, 1, 0, b"capability:\0")
        .map_err(|e| Error::new(format!("capability OPEN failed: {e}")))?;
    let (cmd, remote_id, _, _) = adb_read_msg(&mut stream)
        .map_err(|e| Error::new(format!("capability answer: {e}")))?;
    if cmd != CMD_OKAY {
        return Err(Error::new("The TV does not offer its capabilities"));
    }
    let mut text = Vec::new();
    // The answer is a few hundred bytes; a bounded loop keeps a TV that never closes from hanging us.
    for _ in 0..16 {
        match adb_read_msg(&mut stream) {
            Ok((CMD_WRTE, _, _, payload)) => {
                text.extend_from_slice(&payload);
                let _ = adb_write_msg(&mut stream, CMD_OKAY, 1, remote_id, &[]);
            }
            _ => break,
        }
    }
    Ok(parse_capabilities(&String::from_utf8_lossy(&text)))
}

/// Like `sdb_connect`, and also returns the largest packet the TV says it accepts (the `maxdata`
/// of its CNXN answer — 262,044 bytes on the TV checked on 2026-12-01).
fn sdb_connect_with_limit(addr: &str) -> Result<(TcpStream, u32), Error> {
    let addr: SocketAddr = addr.parse()
        .map_err(|e| Error::new(format!("Invalid Samsung TV address: {e}")))?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(5))
        .map_err(|e| Error::new(format!("Cannot connect to Samsung TV {addr}: {e}")))?;
    stream.set_read_timeout(Some(Duration::from_secs(15))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(10))).ok();

    // Send CNXN
    let banner = b"host::Samsung\0";
    adb_write_msg(&mut stream, CMD_CNXN, ADB_VERSION, MAX_PAYLOAD, banner)
        .map_err(|e| Error::new(format!("Failed to send CNXN: {e}")))?;

    // Expect CNXN back
    let (cmd, _, peer_max, _) = adb_read_msg(&mut stream)
        .map_err(|e| Error::new(format!("Failed to read CNXN response: {e}")))?;
    if cmd != CMD_CNXN {
        return Err(Error::new(format!("Expected CNXN, got 0x{cmd:08X}")));
    }

    Ok((stream, peer_max))
}

/// Run a shell command on the TV and return all output.
/// Keeps the connection alive for the lifetime of the call.
fn tizen_run_shell(serial: &str, command: &str) -> Result<String, Error> {
    let addr = sdb_serial(serial);
    let mut stream = sdb_connect(&addr)?;

    let service = format!("shell:{command}\0");
    let local_id: u32 = 1;

    adb_write_msg(&mut stream, CMD_OPEN, local_id, 0, service.as_bytes())
        .map_err(|e| Error::new(format!("OPEN failed: {e}")))?;

    // Wait for OKAY (stream accepted)
    let (cmd, remote_id, _, _) = adb_read_msg(&mut stream)
        .map_err(|e| Error::new(format!("Failed to read OPEN response: {e}")))?;
    if cmd != CMD_OKAY {
        return Err(Error::new(format!("Shell open rejected (got 0x{cmd:08X})")));
    }

    // Read WRTE packets until CLSE
    let mut output = Vec::new();
    loop {
        let (cmd, _, _, payload) = adb_read_msg(&mut stream)
            .map_err(|e| Error::new(format!("Failed to read shell data: {e}")))?;
        match cmd {
            CMD_WRTE => {
                output.extend_from_slice(&payload);
                // Acknowledge each WRTE
                adb_write_msg(&mut stream, CMD_OKAY, local_id, remote_id, &[])
                    .map_err(|e| Error::new(format!("OKAY ack failed: {e}")))?;
            }
            _ => break,
        }
    }

    Ok(String::from_utf8_lossy(&output).into_owned())
}

/// The biggest sync `DATA` chunk ADB's sync protocol allows.
/// Kept at 32 KB (message included): that size is the one measured to work on a real TV.
const SYNC_DATA_MAX: usize = 32 * 1024 - 8;

/// How much file data one sync `DATA` message carries, given the largest packet the TV accepts: the
/// whole message (8 bytes of header plus the data) has to fit in one packet.
fn sync_chunk(peer_max: u32) -> usize {
    (peer_max as usize).saturating_sub(8).clamp(1024, SYNC_DATA_MAX)
}

/// The message in a sync `FAIL` reply (`FAIL`, a 4-byte length, the text).
fn sync_failure(payload: &[u8]) -> Error {
    let text = payload.get(8..).map(|t| String::from_utf8_lossy(t).trim().to_owned()).unwrap_or_default();
    Error::new(format!("The TV refused the package: {}", if text.is_empty() { "no reason given".to_owned() } else { text }))
}

/// Waits for the TV's acknowledgement (`OKAY`) of one packet. Anything else means the TV has
/// stopped the transfer, and silence is an error too — the old code ignored both, so a TV that
/// stopped answering turned a few seconds of work into hours of waiting out read timeouts.
fn wait_for_ack(stream: &mut TcpStream, local_id: u32, remote_id: u32) -> Result<(), Error> {
    let (cmd, _, _, payload) = adb_read_msg(stream)
        .map_err(|e| Error::new(format!("The TV stopped answering while the package was being sent: {e}")))?;
    match cmd {
        CMD_OKAY => Ok(()),
        CMD_WRTE => {
            let _ = adb_write_msg(stream, CMD_OKAY, local_id, remote_id, &[]);
            Err(if payload.starts_with(b"FAIL") {
                sync_failure(&payload)
            } else {
                Error::new("The TV answered in the middle of the transfer and the answer was not an acknowledgement")
            })
        }
        CMD_CLSE => Err(Error::new("The TV closed the connection while the package was being sent")),
        other => Err(Error::new(format!("Unexpected answer from the TV during the transfer (0x{other:08X})"))),
    }
}

/// Sends `data` as WRTE packets of at most `peer_max` bytes, waiting for each one's acknowledgement.
fn send_stream_bytes(
    stream: &mut TcpStream,
    local_id: u32,
    remote_id: u32,
    peer_max: usize,
    data: &[u8],
) -> Result<(), Error> {
    for piece in data.chunks(peer_max.max(1)) {
        adb_write_msg(stream, CMD_WRTE, local_id, remote_id, piece)
            .map_err(|e| Error::new(format!("Could not send data to the TV: {e}")))?;
        wait_for_ack(stream, local_id, remote_id)?;
    }
    Ok(())
}

/// Push a local file to the TV using ADB sync protocol over the SDB connection.
fn tizen_push_file(serial: &str, local_path: &str, remote_path: &str) -> Result<(), Error> {
    tizen_push_file_with_progress(serial, local_path, remote_path, &mut |_, _| {})
}

/// Pushes a file, calling `progress(bytes sent, bytes in all)` after every chunk.
///
/// Packets are as big as the TV accepts: its CNXN answer names the limit (262,044 bytes on the TV
/// checked on 2026-12-01), and the old code sent 4,096 regardless — about 2,200 packets for a 9 MB
/// package, each waiting for the TV's acknowledgement across a Wi-Fi with a ping of 10–270 ms, which
/// took minutes where the Tizen CLI's sdb takes 13 seconds for the same package.
fn tizen_push_file_with_progress(
    serial: &str,
    local_path: &str,
    remote_path: &str,
    progress: &mut dyn FnMut(u64, u64),
) -> Result<(), Error> {
    push_file(serial, local_path, remote_path, progress, None)
}

/// The push itself. chunk_override replaces the chunk size worked out from the TV's limit; only the
/// live speed test uses it, to find what a real TV accepts.
fn push_file(
    serial: &str,
    local_path: &str,
    remote_path: &str,
    progress: &mut dyn FnMut(u64, u64),
    chunk_override: Option<usize>,
) -> Result<(), Error> {
    let addr = sdb_serial(serial);
    let (mut stream, peer_max) = sdb_connect_with_limit(&addr)?;
    // Never above what the TV said it takes; a TV that names nothing sensible gets the old 4 KB.
    let peer_max = (peer_max as usize).max(4096);
    let chunk = chunk_override.unwrap_or_else(|| sync_chunk(peer_max as u32));
    let started = Instant::now();

    // Open sync: service
    adb_write_msg(&mut stream, CMD_OPEN, 1, 0, b"sync:\0")
        .map_err(|e| Error::new(format!("sync OPEN failed: {e}")))?;
    let (cmd, remote_id, _, _) = adb_read_msg(&mut stream)
        .map_err(|e| Error::new(format!("sync OPEN response: {e}")))?;
    if cmd != CMD_OKAY {
        return Err(Error::new("sync service rejected".to_owned()));
    }

    // SEND,<remote_path>,<mode>
    let send_arg = format!("{remote_path},33188"); // 33188 = 0o100644
    let mut send_hdr = Vec::with_capacity(8 + send_arg.len());
    send_hdr.extend_from_slice(b"SEND");
    send_hdr.extend_from_slice(&(send_arg.len() as u32).to_le_bytes());
    send_hdr.extend_from_slice(send_arg.as_bytes());
    send_stream_bytes(&mut stream, 1, remote_id, peer_max, &send_hdr)?;

    // Stream the file in DATA chunks, one packet each.
    let mut file = std::fs::File::open(local_path)
        .map_err(|e| Error::new(format!("Cannot open {local_path}: {e}")))?;
    let total = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut raw = vec![0u8; chunk];
    let mut sent = 0u64;
    let mut packets = 0u32;
    progress(0, total);
    loop {
        let n = file.read(&mut raw)
            .map_err(|e| Error::new(format!("File read error: {e}")))?;
        if n == 0 { break; }
        let mut data_pkt = Vec::with_capacity(8 + n);
        data_pkt.extend_from_slice(b"DATA");
        data_pkt.extend_from_slice(&(n as u32).to_le_bytes());
        data_pkt.extend_from_slice(&raw[..n]);
        send_stream_bytes(&mut stream, 1, remote_id, peer_max, &data_pkt)?;
        sent += n as u64;
        packets += 1;
        progress(sent, total);
    }

    // DONE + timestamp
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as u32;
    let mut done_pkt = [0u8; 8];
    done_pkt[0..4].copy_from_slice(b"DONE");
    done_pkt[4..8].copy_from_slice(&ts.to_le_bytes());
    adb_write_msg(&mut stream, CMD_WRTE, 1, remote_id, &done_pkt)
        .map_err(|e| Error::new(format!("sync DONE failed: {e}")))?;

    // The TV acknowledges the packet (OKAY) and answers the sync request in a WRTE of its own:
    // `OKAY` when the file is written, `FAIL` + a reason when it is not. A TV that never sends the
    // answer is not treated as a failure (the old code never looked); a `FAIL` is.
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
    for _ in 0..4 {
        match adb_read_msg(&mut stream) {
            Ok((CMD_OKAY, ..)) => {}
            Ok((CMD_WRTE, _, _, payload)) => {
                let _ = adb_write_msg(&mut stream, CMD_OKAY, 1, remote_id, &[]);
                if payload.starts_with(b"FAIL") {
                    return Err(sync_failure(&payload));
                }
                break;
            }
            Ok((CMD_CLSE, ..)) | Err(_) => break,
            Ok(_) => {}
        }
    }
    let _ = adb_write_msg(&mut stream, CMD_CLSE, 1, remote_id, &[]);

    let secs = started.elapsed().as_secs_f64().max(0.001);
    log::info!(
        "[Tizen] pushed {total} bytes to {remote_path} in {secs:.1} s ({:.0} KB/s) — {packets} data packets of up to {chunk} bytes (the TV accepts {peer_max})",
        total as f64 / 1024.0 / secs
    );
    Ok(())
}
/// Run a shell command with a timeout — used for debug port detection.
fn tizen_run_shell_for(serial: &str, command: &str, timeout: Duration) -> Result<String, Error> {
    let addr = sdb_serial(serial);
    let mut stream = sdb_connect(&addr)?;
    stream.set_read_timeout(Some(timeout)).ok();

    let service = format!("shell:{command}\0");
    let local_id: u32 = 1;
    adb_write_msg(&mut stream, CMD_OPEN, local_id, 0, service.as_bytes())
        .map_err(|e| Error::new(format!("OPEN failed: {e}")))?;

    let (cmd, remote_id, _, _) = adb_read_msg(&mut stream)
        .map_err(|e| Error::new(format!("Failed to read OPEN response: {e}")))?;
    if cmd != CMD_OKAY {
        return Err(Error::new(format!("Shell open rejected (got 0x{cmd:08X})")));
    }

    let mut output = Vec::new();
    let deadline = Instant::now() + timeout;
    loop {
        if Instant::now() >= deadline { break; }
        match adb_read_msg(&mut stream) {
            Ok((CMD_WRTE, _, _, payload)) => {
                output.extend_from_slice(&payload);
                let _ = adb_write_msg(&mut stream, CMD_OKAY, local_id, remote_id, &[]);
            }
            Ok((CMD_CLSE, _, _, _)) | Err(_) => break,
            Ok(_) => {}
        }
    }

    Ok(String::from_utf8_lossy(&output).into_owned())
}

fn parse_tizen_app_list(output: &str) -> Vec<TizenAppInfo> {
    const SEPARATOR: &str = "---------------------------------------------------------------------------------------------";
    let body: String = output.lines().skip(2).collect::<Vec<_>>().join("\n");
    let mut blocks: Vec<String> = body
        .split(SEPARATOR)
        .map(|s| {
            s.replace("--------------", "")
                .replace("-------------", "")
                .replace('\r', "")
        })
        .filter(|s| !s.trim().is_empty())
        .collect();
    blocks.pop();

    let mut apps = Vec::new();
    for block in &blocks {
        let mut kv: std::collections::HashMap<String, String> = std::collections::HashMap::new();
        for line in block.lines() {
            if let Some(eq) = line.find('=') {
                let key = line[..eq].trim().to_owned();
                let value = line[eq + 1..].trim().to_owned();
                if !key.is_empty() {
                    kv.insert(key, value);
                }
            }
        }

        let app_id = kv.get("app_id").map(String::as_str).unwrap_or("").trim();
        let title = kv.get("app_title").map(String::as_str).unwrap_or("").trim();
        let version = kv
            .get("app_version")
            .map(String::as_str)
            .unwrap_or("")
            .trim();
        let tizen_id = kv
            .get("app_tizen_id")
            .map(String::as_str)
            .unwrap_or("")
            .trim();
        let app_index = kv.get("app_index").map(String::as_str).unwrap_or("").trim();

        if app_id.is_empty() && title.is_empty() {
            continue;
        }

        apps.push(TizenAppInfo {
            id: if !tizen_id.is_empty() {
                tizen_id.to_owned()
            } else {
                app_id.to_owned()
            },
            name: if title.is_empty() {
                app_id.to_owned()
            } else {
                title.to_owned()
            },
            version_name: version.to_owned(),
            runtime_id: if !app_id.is_empty() {
                Some(app_id.to_owned())
            } else {
                None
            },
            tizen_id: if !tizen_id.is_empty() {
                Some(tizen_id.to_owned())
            } else {
                None
            },
            app_index: if !app_index.is_empty() {
                Some(app_index.to_owned())
            } else {
                None
            },
        });
    }
    apps
}

fn extract_tizen_app_id(file_path: &str) -> Result<String, Error> {
    let file = std::fs::File::open(file_path)
        .map_err(|e| Error::new(format!("Cannot open {file_path}: {e}")))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| Error::new(format!("Not a valid ZIP/WGT/TPK file: {e}")))?;

    for manifest_name in &["config.xml", "tizen-manifest.xml"] {
        if let Ok(mut entry) = archive.by_name(manifest_name) {
            let mut contents = String::new();
            entry
                .read_to_string(&mut contents)
                .map_err(|e| Error::new(format!("Cannot read {manifest_name}: {e}")))?;
            let re =
                regex::Regex::new(r#"(?:widget|manifest)[^>]+?(?:id|package)="([^"]+)""#).unwrap();
            if let Some(cap) = re.captures(&contents) {
                return Ok(cap[1].trim().to_string());
            }
        }
    }

    Err(Error::new(
        "Could not find app ID in WGT/TPK manifest (config.xml or tizen-manifest.xml)",
    ))
}


#[tauri::command]
pub(crate) async fn tizen_connect(serial: String) -> Result<String, Error> {
    let addr = sdb_serial(&serial);
    // Test connection by performing the CNXN handshake
    sdb_connect(&addr)?;
    Ok(format!("Connected to {addr}"))
}

/// What `tizen_disconnect_all` found: whether an sdb server was running, and the TVs it held.
#[derive(serde::Serialize)]
pub(crate) struct DisconnectAll {
    running: bool,
    devices: Vec<String>,
}

/// `sdb disconnect` with no argument, without starting `sdb`: asks the sdb server already running on
/// this computer (Tizen Studio's, Device Manager's or a leftover one, on port 26099) to drop every
/// TV it holds, which frees each TV's one SDB session. The answer lists the TVs it held first.
/// `running: false` means no server was running, so nothing held a TV. QA Tool never starts a
/// server, since it starts no `sdb.exe` at all (see "Smart App Control" in AGENTS.md).
#[tauri::command]
pub(crate) async fn tizen_disconnect_all() -> Result<DisconnectAll, Error> {
    disconnect_all_at(SocketAddr::from(([127, 0, 0, 1], 26099)))
}

/// `sdb disconnect <serial>` through the sdb server already running (none is started): frees that one
/// TV's SDB session. A refusal or no server means the TV was not held, so it is free either way.
#[tauri::command]
pub(crate) async fn tizen_disconnect(serial: String) -> Result<(), Error> {
    let _ = server_request(SocketAddr::from(([127, 0, 0, 1], 26099)), &format!("host:disconnect:{serial}"));
    Ok(())
}

fn disconnect_all_at(server: SocketAddr) -> Result<DisconnectAll, Error> {
    let Some(list) = server_request(server, "host:devices")? else {
        return Ok(DisconnectAll { running: false, devices: vec![] });
    };
    // One TV per line, its serial (`ip:26101`) first.
    let devices = list.lines().filter_map(|l| l.split_whitespace().next()).map(str::to_owned).collect();
    server_request(server, "host:disconnect:")?; // an empty address means all
    Ok(DisconnectAll { running: true, devices })
}

/// One request to the sdb server: four hex digits of length, then the text. It answers `OKAY` or
/// `FAIL`, four hex digits of length and a body. `None` when nothing listens on `server`.
fn server_request(server: SocketAddr, request: &str) -> Result<Option<String>, Error> {
    let Ok(mut stream) = TcpStream::connect_timeout(&server, Duration::from_secs(1)) else {
        return Ok(None);
    };
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.write_all(format!("{:04x}{request}", request.len()).as_bytes())?;
    let mut head = [0u8; 8];
    stream.read_exact(&mut head)?;
    let len = usize::from_str_radix(&String::from_utf8_lossy(&head[4..]), 16).unwrap_or(0);
    let mut body = vec![0u8; len];
    stream.read_exact(&mut body)?;
    let body = String::from_utf8_lossy(&body).into_owned();
    if &head[..4] == b"OKAY" {
        Ok(Some(body))
    } else {
        Err(Error::new(format!("The sdb server refused `{request}`: {body}")))
    }
}

#[tauri::command]
pub(crate) async fn tizen_get_device_info(serial: String) -> Result<serde_json::Value, Error> {
    use super::net_scan::{os_for, samsung_device_info, samsung_year, unescape_samsung};

    // What a TV tells about itself without Developer mode or a pairing prompt, from three places —
    // each may be missing, none is required:
    //  - `:8001/api/v2/`: name, model, firmware, resolution, country, network, developer mode;
    //  - the capability banner of its SDB handshake: `profile_name`, `platform_version`, …;
    //  - its DUID (`0 getduid`).
    // (The old source, `0 cat /etc/info.ini`, needs `cat`, which a retail TV's restricted shell
    // does not have, so it stays only as a last resort.)
    let ip = sdb_serial(&serial).split(':').next().unwrap_or_default().to_owned();
    let (banner, duid, ini) = {
        let s = serial;
        tokio::task::spawn_blocking(move || {
            let banner = sdb_capabilities(&sdb_serial(&s)).unwrap_or_default();
            // The TV serves one session at a time: let it release the handshake's before the next.
            std::thread::sleep(Duration::from_millis(400));
            let duid = read_duid(&s).ok();
            let ini = tizen_run_shell(&s, "0 cat /etc/info.ini").unwrap_or_default();
            (banner, duid, ini)
        })
        .await
        .map_err(|e| Error::new(format!("info task: {e}")))?
    };
    let rest = samsung_device_info(&ip).await;
    let text = |key: &str| -> String {
        rest.as_ref()
            .and_then(|d| d.get(key))
            .map(|v| match v {
                serde_json::Value::String(s) => unescape_samsung(s),
                other => other.to_string(),
            })
            .unwrap_or_default()
    };
    let ini_value = |key: &str| -> String {
        ini.lines()
            .find_map(|l| l.trim().to_lowercase().starts_with(&format!("{key}=")).then(|| l.trim()[key.len() + 1..].trim().to_owned()))
            .unwrap_or_default()
    };

    let model_code = text("model");
    let year = samsung_year(&model_code);
    let mut model = text("modelName");
    if model.is_empty() {
        model = ini_value("model_name");
    }
    // The Tizen version: the TV's own `platform_version` when its banner has one, otherwise the one
    // that shipped on that model year.
    let tizen = banner
        .get("platform_version")
        .filter(|v| !v.is_empty())
        .map(|v| format!("Tizen {v}"))
        .or_else(|| year.and_then(|y| os_for("tizen", y)))
        // A model year newer than the table (a 2026 TV reports `26_X22U_UHD`) has no known version yet:
        // say what is known rather than leave the field empty or guess a number.
        .or_else(|| year.map(|y| format!("Tizen ({y} model)")))
        .unwrap_or_default();
    let mut firmware = text("firmwareVersion");
    if firmware.is_empty() {
        firmware = ini_value("sw_version");
    }
    let manufacturer = Some(ini_value("manufacturer")).filter(|m| !m.is_empty()).unwrap_or_else(|| "Samsung".to_owned());
    let year_text = year.map(|y| y.to_string()).unwrap_or_default();
    let developer_mode = match text("developerMode").trim_matches('"') {
        "1" | "true" => "On".to_owned(),
        "0" | "false" => "Off".to_owned(),
        _ => String::new(),
    };

    Ok(serde_json::json!({
        "model": model,
        "manufacturer": manufacturer,
        "osVersion": tizen,
        "name": text("name"),
        "modelCode": model_code,
        "year": year_text,
        "firmware": firmware,
        "resolution": text("resolution"),
        "country": text("countryCode"),
        "network": text("networkType"),
        "developerMode": developer_mode,
        "duid": duid.unwrap_or_default(),
        "sdbProfile": banner.get("profile_name").cloned().unwrap_or_default(),
        "sdbdVersion": banner.get("sdbd_version").cloned().unwrap_or_default(),
    }))
}

#[cfg(test)]
mod device_info_tests {
    use super::*;

    #[test]
    fn capabilities_are_read_from_the_tvs_own_answer() {
        // Read from a real TV (UE43M70HAUXSQ) on 2026-12-02.
        let answer = "\u{3f}secure_protocol:enabled\nprofile_name:tv\nvendor_name:Samsung\nplatform_version:10.0\nproduct_version:4.0\nsdbd_version:2.2.31\nsdk_toolpath:/home/owner/share/tmp/sdk_tools\n";
        let caps = parse_capabilities(answer);
        assert_eq!(caps.get("platform_version").map(String::as_str), Some("10.0"));
        assert_eq!(caps.get("profile_name").map(String::as_str), Some("tv"));
        assert_eq!(caps.get("sdbd_version").map(String::as_str), Some("2.2.31"));
        assert_eq!(caps.get("secure_protocol").map(String::as_str), Some("enabled"));
        assert_eq!(caps.get("sdk_toolpath").map(String::as_str), Some("/home/owner/share/tmp/sdk_tools"));
        assert!(parse_capabilities("").is_empty());
    }

    #[test]
    fn model_year_and_tizen_come_from_the_model_code() {
        use super::super::net_scan::{os_for, samsung_year};
        let year = samsung_year("24_NKL_UHD_T09");
        assert_eq!(year, Some(2024));
        assert_eq!(os_for("tizen", 2024).as_deref(), Some("Tizen 8.0"));
        assert_eq!(samsung_year("garbage"), None);
    }
}

#[tauri::command]
pub(crate) async fn tizen_list_apps(serial: String) -> Result<Vec<TizenAppInfo>, Error> {
    let out = tizen_run_shell(&serial, "0 vd_applist")?;
    let apps = parse_tizen_app_list(&out);
    if !apps.is_empty() {
        return Ok(apps);
    }
    Err(Error::new(format!(
        "Samsung app list returned no parseable apps.\nRaw output ({} bytes):\n{}",
        out.len(),
        &out[..out.len().min(1000)]
    )))
}

#[tauri::command]
pub(crate) async fn tizen_install(serial: String, file_path: String) -> Result<String, Error> {
    let lower = file_path.to_lowercase();
    let is_tpk = lower.ends_with(".tpk");
    let is_tmg = lower.ends_with(".tmg");

    let file_name = std::path::Path::new(&file_path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "app.wgt".to_string());
    // The shell on the TV gets this path unquoted, so a name like `x (1).wgt` has to be made safe first.
    let file_name = tv_safe_file_name(&file_name);

    // All packages land in the same temp dir so widget.license is a sibling
    let remote_dir  = "/opt/usr/apps/tmp";
    let remote_path = format!("{remote_dir}/{file_name}");

    tizen_push_file(&serial, &file_path, &remote_path)?;

    if is_tmg {
        // Push widget.license from the same local directory if it exists
        let local_dir   = std::path::Path::new(&file_path).parent().unwrap_or(std::path::Path::new("."));
        let license_path = local_dir.join("widget.license");
        if license_path.exists() {
            let remote_license = format!("{remote_dir}/widget.license");
            tizen_push_file(&serial, license_path.to_string_lossy().as_ref(), &remote_license)?;
        }
        let app_id = extract_tizen_app_id(&file_path)
            .unwrap_or_else(|_| file_name.trim_end_matches(".tmg").to_owned());
        tizen_run_shell(&serial, &format!("0 vd_appinstall {app_id} {remote_path}"))
    } else if is_tpk {
        tizen_run_shell(&serial, &format!("0 pkgcmd -i -t tpk -p {remote_path}"))
    } else {
        // .wgt — standard web app
        let app_id = extract_tizen_app_id(&file_path)?;
        tizen_run_shell(&serial, &format!("0 vd_appinstall {app_id} {remote_path}"))
    }
}

#[tauri::command]
pub(crate) async fn tizen_uninstall(
    serial: String,
    app_id: String,
    runtime_id: Option<String>,
) -> Result<String, Error> {
    let mut commands = Vec::new();
    if let Some(runtime_id) = runtime_id.as_deref() {
        commands.push(vec![
            "0".to_owned(),
            "vd_appuninstall".to_owned(),
            runtime_id.to_owned(),
        ]);
    }
    commands.push(vec![
        "0".to_owned(),
        "vd_appuninstall".to_owned(),
        app_id.clone(),
    ]);

    let mut pkg_ids = Vec::new();
    if let Some(prefix) = app_id.split('.').next() {
        if !prefix.is_empty() && prefix != app_id {
            pkg_ids.push(prefix.to_owned());
        }
    }
    if let Some(runtime_id) = runtime_id.as_deref() {
        pkg_ids.push(runtime_id.to_owned());
    }
    pkg_ids.push(app_id.clone());
    pkg_ids.sort();
    pkg_ids.dedup();

    for pkg_id in pkg_ids {
        commands.push(vec![
            "0".to_owned(),
            "pkgcmd".to_owned(),
            "-u".to_owned(),
            "-n".to_owned(),
            pkg_id,
        ]);
    }

    let mut errors = Vec::new();
    for command in commands {
        let cmd_str = command.join(" ");
        let serial2 = serial.clone();
        let run_cmd = cmd_str.clone();
        let task = tokio::task::spawn_blocking(move || tizen_run_shell(&serial2, &run_cmd));
        match tokio::time::timeout(Duration::from_secs(20), task).await {
            // The TV answers a refused uninstall as ordinary shell output ("… uninstall
            // failed[…]"), not as a shell error, so the text has to be read — otherwise a refusal
            // counts as success and the app is still there afterwards.
            Ok(Ok(Ok(out))) if out.to_lowercase().contains("fail") => {
                errors.push(format!("{cmd_str}: {}", out.trim()));
            }
            Ok(Ok(Ok(out))) => return Ok(out),
            Ok(Ok(Err(e))) => errors.push(format!("{cmd_str}: {e}")),
            Ok(Err(e)) => errors.push(format!("task failed: {e}")),
            Err(_) => errors.push(format!("{cmd_str}: timed out")),
        }
    }

    Err(Error::new(format!(
        "Failed to uninstall {app_id}.\n{}",
        errors.join("\n")
    )))
}

#[tauri::command]
pub(crate) async fn tizen_launch(serial: String, app_id: String) -> Result<String, Error> {
    tizen_run_shell(&serial, &format!("0 execute {app_id}"))
        .or_else(|_| tizen_run_shell(&serial, &format!("0 was_execute {app_id}")))
}

// ── Debug ports we already opened ────────────────────────────────────────────

/// DevTools ports of apps we launched with `0 debug`, keyed by TV address and app id.
///
/// A Tizen app has a DevTools port only when it was *launched* in debug mode, and the TV does not
/// repeat it: `0 debug <id>` on an app that is already running answers nothing at all, and a normally
/// launched app has none (checked on a real TV, 2026-12-17: no DevTools target appears, and a second
/// `0 debug` / `0 was_debug` prints nothing). So the port from our own debug launch is the only
/// chance to attach without restarting the app — we keep it and ask the port itself whether the
/// app is still there before using it.
static DEBUG_PORTS: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, u16>>> =
    std::sync::LazyLock::new(Default::default);

/// Where the map is kept between runs of QA Tool (set once, by the first `tizen_debug`). The TV keeps
/// an app in debug mode whether or not QA Tool is open, so the port is worth remembering across
/// restarts; the probe in `debug_port_alive` decides whether it is still good.
static DEBUG_PORTS_FILE: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

fn read_debug_ports(path: &std::path::Path) -> std::collections::HashMap<String, u16> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_debug_ports(path: &std::path::Path, ports: &std::collections::HashMap<String, u16>) {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string(ports) {
        let _ = std::fs::write(path, text);
    }
}

/// Points the map at its file and loads what an earlier run left there. Later calls do nothing.
fn init_debug_ports(path: std::path::PathBuf) {
    if DEBUG_PORTS_FILE.set(path.clone()).is_ok() {
        if let Ok(mut ports) = DEBUG_PORTS.lock() {
            for (key, port) in read_debug_ports(&path) {
                ports.entry(key).or_insert(port);
            }
        }
    }
}

fn save_debug_ports(ports: &std::collections::HashMap<String, u16>) {
    if let Some(path) = DEBUG_PORTS_FILE.get() {
        write_debug_ports(path, ports);
    }
}

fn debug_key(serial: &str, app_id: &str) -> String {
    format!("{}|{app_id}", sdb_serial(serial))
}

fn remembered_debug_port(serial: &str, app_id: &str) -> Option<u16> {
    DEBUG_PORTS.lock().ok()?.get(&debug_key(serial, app_id)).copied()
}

fn forget_debug_port(serial: &str, app_id: &str) {
    if let Ok(mut ports) = DEBUG_PORTS.lock() {
        if ports.remove(&debug_key(serial, app_id)).is_some() {
            save_debug_ports(&ports);
        }
    }
}

/// Keeps `port` for this app. The port number of an app that has died can be handed to the next app
/// debugged on that TV, so any other app of the same TV still holding it is dropped.
fn remember_debug_port(serial: &str, app_id: &str, port: u16) {
    let key = debug_key(serial, app_id);
    let tv_prefix = format!("{}|", sdb_serial(serial));
    if let Ok(mut ports) = DEBUG_PORTS.lock() {
        ports.retain(|k, p| *p != port || !k.starts_with(&tv_prefix));
        ports.insert(key, port);
        save_debug_ports(&ports);
    }
}

/// Does a DevTools `/json` answer list at least one page we can attach to?
fn has_debug_target(body: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.as_array().cloned())
        .map(|targets| targets.iter().any(|t| t.get("webSocketDebuggerUrl").and_then(|u| u.as_str()).is_some()))
        .unwrap_or(false)
}

/// Is a DevTools page still served on `host:port`? A closed port, a timeout or anything that is not
/// a target list counts as gone — the caller then launches the app in debug mode as before.
async fn debug_port_alive(host: &str, port: u16) -> bool {
    let Ok(client) = reqwest::Client::builder().timeout(Duration::from_secs(2)).no_proxy().build() else {
        return false;
    };
    match client.get(format!("http://{host}:{port}/json")).send().await {
        Ok(resp) if resp.status().is_success() => resp.text().await.map(|b| has_debug_target(&b)).unwrap_or(false),
        _ => false,
    }
}

#[tauri::command]
pub(crate) async fn tizen_kill(serial: String, app_id: String) -> Result<String, Error> {
    forget_debug_port(&serial, &app_id);
    for cmd in [
        format!("0 was_kill {app_id}"),
        format!("0 execute 0 kill {app_id}"),
    ] {
        // tizen_run_shell opens a fresh TCP connection per call.
        // Killing an app sends CLSE which breaks the read loop and returns Ok.
        if let Ok(out) = tizen_run_shell(&serial, &cmd) {
            return Ok(out);
        }
    }
    Err(Error::new(format!("Failed to kill {app_id}")))
}

#[tauri::command]
pub(crate) async fn tizen_debug<R: Runtime>(
    app: AppHandle<R>,
    serial: String,
    app_id: String,
    #[allow(non_snake_case)] runtimeId: Option<String>,
) -> Result<u16, Error> {
    if let Ok(dir) = app.path().app_cache_dir() {
        init_debug_ports(dir.join("tizen-debug-ports.json"));
    }
    debug_launch(serial, app_id, runtimeId).await
}

/// The body of `tizen_debug`: reuse a live debug port, else relaunch the app in debug mode.
async fn debug_launch(serial: String, app_id: String, #[allow(non_snake_case)] runtimeId: Option<String>) -> Result<u16, Error> {
    // Already running in debug mode (an earlier Inspect or Logs): attach to its port, no restart.
    if let Some(port) = remembered_debug_port(&serial, &app_id) {
        let host = sdb_serial(&serial);
        let host = host.rsplit_once(':').map_or(host.as_str(), |(h, _)| h);
        if debug_port_alive(host, port).await {
            log::info!("[Tizen] {app_id}: debug port {port} still answers — reusing it, app not restarted");
            return Ok(port);
        }
        forget_debug_port(&serial, &app_id);
    }

    let launch_id = runtimeId.as_deref().unwrap_or(&app_id).to_owned();
    let _ = tizen_kill(serial.clone(), launch_id).await;
    tokio::time::sleep(Duration::from_millis(500)).await;

    let mut commands = vec![
        vec!["0".to_owned(), "debug".to_owned(), app_id.clone()],
        vec![
            "0".to_owned(),
            "debug".to_owned(),
            app_id.clone(),
            "1".to_owned(),
        ],
        vec!["0".to_owned(), "was_debug".to_owned(), app_id.clone()],
        vec![
            "0".to_owned(),
            "was_debug".to_owned(),
            app_id.clone(),
            "1".to_owned(),
        ],
    ];
    if let Some(runtime_id) = runtimeId.as_deref() {
        if runtime_id != app_id {
            commands.push(vec![
                "0".to_owned(),
                "debug".to_owned(),
                runtime_id.to_owned(),
            ]);
            commands.push(vec![
                "0".to_owned(),
                "debug".to_owned(),
                runtime_id.to_owned(),
                "1".to_owned(),
            ]);
            commands.push(vec![
                "0".to_owned(),
                "was_debug".to_owned(),
                runtime_id.to_owned(),
            ]);
            commands.push(vec![
                "0".to_owned(),
                "was_debug".to_owned(),
                runtime_id.to_owned(),
                "1".to_owned(),
            ]);
        }
    }
    commands.push(vec![
        "0".to_owned(),
        "debug".to_owned(),
        app_id.clone(),
        "0".to_owned(),
    ]);
    commands.push(vec![
        "0".to_owned(),
        "was_debug".to_owned(),
        app_id.clone(),
        "0".to_owned(),
    ]);
    if let Some(runtime_id) = runtimeId.as_deref() {
        if runtime_id != app_id {
            commands.push(vec![
                "0".to_owned(),
                "debug".to_owned(),
                runtime_id.to_owned(),
                "0".to_owned(),
            ]);
            commands.push(vec![
                "0".to_owned(),
                "was_debug".to_owned(),
                runtime_id.to_owned(),
                "0".to_owned(),
            ]);
        }
    }

    let mut errors = Vec::new();
    let mut out = String::new();
    for command in commands {
        let cmd_str = command.join(" ");
        let serial2 = serial.clone();
        let cmd_str2 = cmd_str.clone();
        let task = tokio::task::spawn_blocking(move || {
            tizen_run_shell_for(&serial2, &cmd_str2, Duration::from_secs(6))
        });
        match tokio::time::timeout(Duration::from_secs(8), task).await {
            Ok(Ok(Ok(output))) => {
                out = output;
                if !out.trim().is_empty() {
                    break;
                }
                errors.push(format!("{cmd_str}: no output"));
            }
            Ok(Ok(Err(e))) => errors.push(format!("{cmd_str}: {e}")),
            Ok(Err(e)) => errors.push(format!("{cmd_str}: task failed: {e}")),
            Err(_) => errors.push(format!("{cmd_str}: timed out")),
        }
    }

    if out.trim().is_empty() {
        return Err(Error::new(format!(
            "Samsung debug did not return a port for {app_id}.\n{}",
            errors.join("\n")
        )));
    }

    let re = regex::Regex::new(r"(?i)(?:debug|port|debug_port)[:\s=]+(\d{4,5})").unwrap();
    if let Some(port) = re
        .captures(&out)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<u16>().ok())
    {
        remember_debug_port(&serial, &app_id, port);
        return Ok(port);
    }

    let fallback = regex::Regex::new(r"\b(\d{4,5})\b").unwrap();
    let port = fallback
        .captures(&out)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<u16>().ok())
        .ok_or_else(|| {
            Error::new(format!(
                "Could not parse debug port.\nRaw output:\n{out}\nAttempts:\n{}",
                errors.join("\n")
            ))
        })?;
    remember_debug_port(&serial, &app_id, port);
    Ok(port)
}

/// `0 getduid` is the one that answers on current Tizen TVs — the others are
/// kept for older firmware, where they return the id and `getduid` is absent.
fn read_duid(serial: &str) -> Result<String, Error> {
    for cmd in &["0 getduid", "0 duid", "0 /usr/bin/duid", "0 getprop _duid"] {
        if let Ok(out) = tizen_run_shell(serial, cmd) {
            let t = out.trim().to_owned();
            if !t.is_empty() {
                return Ok(t);
            }
        }
    }
    Err(Error::new("Could not retrieve Samsung TV DUID"))
}

#[tauri::command]
pub(crate) async fn tizen_get_app_version(serial: String, app_id: String) -> Result<String, Error> {
    let out = tizen_run_shell(&serial, &format!("0 pkginfo --pkg {app_id}"))?;
    regex::Regex::new(r"(?mi)^Version:\s*(.+)")
        .unwrap()
        .captures(&out)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_owned())
        .ok_or_else(|| Error::new(format!("Could not parse version from: {out}")))
}


/// Repacks, signs and installs a WGT.
///
/// `icon_png_base64` and `icon_entry` are the environment badge to bake into the package before
/// signing, and the entry it replaces. Both absent for a build we ship no badge for.
#[tauri::command]
pub(crate) async fn tizen_install_signed<R: Runtime>(
    _app: AppHandle<R>,
    serial: String,
    file_path: String,
    cert_profile: String,
    tizen_studio_path: String,
    icon_png_base64: Option<String>,
    icon_entry: Option<String>,
    on_progress: tauri::ipc::Channel<InstallProgress>,
) -> Result<String, Error> {
    macro_rules! emit {
        ($step:expr, $msg:expr, $pct:expr) => {
            let _ = on_progress.send(InstallProgress {
                step: $step.to_owned(),
                message: $msg.to_owned(),
                percent: $pct,
            });
        };
    }

    #[cfg(target_os = "windows")]
    let tizen_bin = format!(r"{tizen_studio_path}\tools\ide\bin\tizen.bat");
    #[cfg(not(target_os = "windows"))]
    let tizen_bin = format!("{tizen_studio_path}/tools/ide/bin/tizen");

    if !std::path::Path::new(&tizen_bin).exists() {
        return Err(Error::new(format!("Tizen CLI not found at {tizen_bin}")));
    }

    // This install never starts Samsung's `sdb.exe`: it is unsigned, Windows Smart App Control blocks
    // it on and off, and QA Tool speaks the SDB protocol itself. That is also why there is no
    // `sdb disconnect` / `kill-server` first any more — those only released a session that a local
    // sdb server was holding, and none is started here.

    // Step 1 — Match the certificate profile to this TV (see `pick_cert_profile`).
    //
    // First, before anything holds the TV: its SDB daemon serves one session at a time, and while
    // another program has it (Device Manager, TizenBrew, an sdb server) every other socket to port
    // 26101 is reset by peer. Reading the DUID before connecting means a certificate that cannot
    // work fails the install before it spends time signing.
    // The bar is a time estimate, not a count of stages: preparing (certificate, connect, repack, sign)
    // took ~7 s on the PC checked on 2026-12-01, the push is the package size over the speed (the TV
    // took ~1.5 MB/s; re-measured live once it is sending), and the TV's own install ~4 s.
    const PREPARE_SECS: f64 = 7.0;
    const FINISH_SECS: f64 = 4.0;
    const ASSUMED_SPEED: f64 = 1_500_000.0;
    let package_bytes = std::fs::metadata(&file_path).map(|m| m.len()).unwrap_or(9_000_000) as f64;
    let total_est = PREPARE_SECS + package_bytes / ASSUMED_SPEED + FINISH_SECS;
    let at = move |secs: f64| (secs / total_est * 100.0).clamp(0.0, 99.0) as u8;
    let eta = move |secs: f64| format!("About {} s left", (total_est - secs).max(1.0).round() as u64);

    emit!("certificate", &eta(0.0), at(0.0));
    let profiles = parse_cert_profiles(&cert_profiles_path(&tizen_studio_path));
    let duid = {
        let s = serial.clone();
        tokio::task::spawn_blocking(move || read_duid(&s))
            .await
            .ok()
            .and_then(Result::ok)
    };
    log::info!(
        "tizen install: {file_path} on {serial}, TV DUID {}, selected certificate '{cert_profile}'",
        duid.as_deref().unwrap_or("not read"),
    );
    let (cert_profile, note) = pick_cert_profile(cert_profile, duid.as_deref(), &profiles)?;
    log::info!("tizen install: signing with '{cert_profile}' ({note})");
    emit!("certificate", &eta(2.0), at(2.0));

    // Step 4 — Reach the TV over SDB (retry up to 4 times, 1.5 s apart).
    //
    // QA Tool speaks the SDB protocol itself (the same connection the app list and launch use), so
    // this is a handshake with the TV, not `sdb connect`: Samsung's sdb.exe is unsigned, and Windows
    // Smart App Control blocks it on many PCs. Nothing here starts it, and no local sdb server holds
    // the TV's single session afterwards.
    emit!("connecting", &eta(2.0), at(2.0));
    const MAX_ATTEMPTS: u8 = 4;
    let mut last_err = String::new();
    let mut connected = false;
    for attempt in 1..=MAX_ATTEMPTS {
        if attempt > 1 {
            emit!("connecting", &eta(2.0), at(2.0));
            tokio::time::sleep(Duration::from_millis(1500)).await;
        }
        let addr = sdb_serial(&serial);
        match tokio::task::spawn_blocking(move || sdb_connect(&addr).map(drop)).await {
            Ok(Ok(())) => {
                connected = true;
                break;
            }
            Ok(Err(e)) => last_err = e.to_string(),
            Err(e) => last_err = e.to_string(),
        }
    }
    if !connected {
        return Err(Error::new(format!(
            "Could not connect to {serial}: {last_err}\nIf another program holds the TV (Device Manager, TizenBrew, another sdb), close it and try again."
        )));
    }
    emit!("connected", &eta(3.0), at(3.0));

    // Step 5 — Stage (repack, badge the icon) + Sign (building)
    let icon_png = match icon_png_base64.as_deref() {
        Some(encoded) => Some(
            BASE64
                .decode(encoded)
                .map_err(|e| Error::new(format!("Environment icon is not valid base64: {e}")))?,
        ),
        None => None,
    };
    emit!("building", &eta(4.0), at(4.0));
    let entry = icon_entry.unwrap_or_else(|| "icon.png".to_owned());
    // The one line that says whether the UI actually handed over an environment icon. Without it
    // a badge that never got drawn and a badge that got drawn but not applied look identical.
    match icon_png.as_deref() {
        Some(bytes) => log::info!("tizen install: badging {entry} with {} bytes", bytes.len()),
        None => log::info!("tizen install: no environment icon supplied, keeping the packaged one"),
    }
    let work_path = tokio::task::spawn_blocking({
        let fp = file_path.clone();
        move || stage_wgt(&fp, icon_png.as_deref().map(|bytes| (entry.as_str(), bytes)))
    }).await.map_err(|e| Error::new(format!("stage task: {e}")))??;

    let work_str = work_path.to_string_lossy().into_owned();
    emit!("building", &eta(5.0), at(5.0));

    let sign_result = tokio::task::spawn_blocking({
        let wp = work_str.clone();
        let profile = cert_profile;
        let studio = tizen_studio_path;
        move || sign_wgt(&wp, &profile, &studio)
    }).await.map_err(|e| Error::new(format!("sign task: {e}")));

    match sign_result {
        Err(ref e) | Ok(Err(ref e)) => {
            let _ = std::fs::remove_file(&work_path);
            return Err(Error::new(e.to_string()));
        }
        Ok(Ok(())) => {}
    }

    // Step 6 — Install on the TV, without sdb.exe: what `tizen install` does for a TV, done here.
    emit!("installing", &eta(PREPARE_SECS), at(PREPARE_SECS));
    let app_id = wgt_application_id(&work_str).or_else(|_| extract_tizen_app_id(&work_str));
    let file_name = std::path::Path::new(&file_path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "app.wgt".to_owned());
    let install_result = match app_id {
        Ok(app_id) => tokio::task::spawn_blocking({
            let wp = work_str.clone();
            let s = serial.clone();
            let channel = on_progress.clone();
            move || {
                // While sending, the speed is the one measured so far, so the time left follows the
                // real connection to this TV, not the assumed one.
                let started = Instant::now();
                let mut last = Instant::now() - Duration::from_secs(1);
                install_on_tv(&s, &wp, &file_name, &app_id, &mut |sent, total| {
                    if sent != total && last.elapsed() < Duration::from_millis(300) {
                        return;
                    }
                    last = Instant::now();
                    let spent = started.elapsed().as_secs_f64();
                    let speed = if sent > 0 && spent > 0.5 { sent as f64 / spent } else { ASSUMED_SPEED };
                    let left = total.saturating_sub(sent) as f64 / speed + FINISH_SECS;
                    let done = PREPARE_SECS + spent;
                    let _ = channel.send(InstallProgress {
                        step: "installing".to_owned(),
                        message: format!("About {} s left", left.max(1.0).round() as u64),
                        percent: (done / (done + left) * 100.0).clamp(0.0, 99.0) as u8,
                    });
                })
            }
        })
        .await
        .map_err(|e| Error::new(format!("install task: {e}")))
        .and_then(|r| r),
        Err(e) => Err(e),
    };

    let _ = std::fs::remove_file(&work_path);

    let combined = install_result?;
    emit!("done", "Installation complete", 100);
    Ok(combined)
}

/// The application id a TV install needs: `<tizen:application id="…">` of the package's config.xml
/// (`kY6012WvBv.FreeTVpreprod`), which is what the Tizen CLI hands to the TV.
fn wgt_application_id(file_path: &str) -> Result<String, Error> {
    let xml = wgt_config_xml(file_path)?;
    regex::Regex::new(r#"<tizen:application[^>]*\bid="([^"]+)""#)
        .unwrap()
        .captures(&xml)
        .map(|c| c[1].trim().to_owned())
        .filter(|id| !id.is_empty())
        .ok_or_else(|| Error::new("config.xml has no <tizen:application id>"))
}

/// How long the TV may stay silent while it installs. The default shell read gives up after 15 s, and a
/// slow install would then have been taken for "unknown command" and tried again with the other one.
const INSTALL_ANSWER_TIMEOUT: Duration = Duration::from_secs(120);

/// Installs a signed WGT on a Samsung TV the way `tizen install -s <tv>` does, over QA Tool's own SDB
/// connection instead of through Samsung's `sdb.exe` (unsigned, so Windows Smart App Control blocks it
/// on many PCs, and with it every signed install).
///
/// The Tizen CLI (`tizen-new-cli.jar`, `InstallCLICommand` and `SecureCmdVer*`) does two things on a
/// TV: it pushes the package to `/opt/usr/apps/tmp/`, then runs `0 vd_appinstall <app id> <path>`
/// (newer firmware: `0 appinstall …`) in the TV's shell, and calls it a success when the TV's answer
/// has a line with "install completed". This does the same, with the same success test.
fn install_on_tv(
    serial: &str,
    wgt_path: &str,
    file_name: &str,
    app_id: &str,
    progress: &mut dyn FnMut(u64, u64),
) -> Result<String, Error> {
    // A TV that answers with a failure has given a real answer — the reason (an unsigned package, a
    // certificate that does not cover this TV: `install failed[118, -12]`) is returned as it is. Only
    // silence, or a TV that closes the shell on a command it does not know, moves on to the next one.
    // Checked on a real TV 2026-11-29: `0 vd_appinstall <id> <path>` answers
    // `app_id[<id>] install start … failed[16]` for a missing package.
    fn judge(verb: &str, answer: Result<String, Error>, answers: &mut Vec<String>) -> Option<Result<String, Error>> {
        match answer {
            Ok(out) if tv_install_succeeded(&out) => Some(Ok(out)),
            Ok(out) if out.to_lowercase().contains("fail") => Some(Err(Error::new(out))),
            Ok(out) => {
                answers.push(format!("{verb}: {}", out.trim()));
                None
            }
            Err(e) => {
                answers.push(format!("{verb}: {e}"));
                None
            }
        }
    }
    let mut answers = Vec::new();

    // The name on the TV is ours to choose, so it is made safe: the TV's shell gets the path unquoted,
    // and a downloaded copy named `… (1).wgt` made `vd_appinstall` answer nothing at all (2026-12-13).
    let file_name = tv_safe_file_name(file_name);
    let file_name = file_name.as_str();

    // The package goes to the CLI's work folder on the TV. A retail TV refuses a push anywhere else
    // (`/opt/usr/apps/tmp`: "You cannot push files to this path", checked 2026-12-01).
    let remote_path = format!("/home/owner/share/tmp/sdk_tools/{file_name}");
    tizen_push_file_with_progress(serial, wgt_path, &remote_path, progress)?;

    // 1. `vd_appinstall <app id> <path>`.
    let answer = tizen_run_shell_for(serial, &format!("0 vd_appinstall {app_id} {remote_path}"), INSTALL_ANSWER_TIMEOUT);
    if let Some(done) = judge("vd_appinstall", answer, &mut answers) {
        return done;
    }

    // 2. Newer firmware: `appinstall <app id> <file>`, the file named relative to that folder.
    let answer = tizen_run_shell_for(serial, &format!("0 appinstall {app_id} {file_name}"), INSTALL_ANSWER_TIMEOUT);
    if let Some(done) = judge("appinstall", answer, &mut answers) {
        return done;
    }

    Err(Error::new(format!("The TV did not confirm the install.\n{}", answers.join("\n"))))
}

/// A file name that is safe to put, unquoted, in a command for the TV's shell: letters, digits, `.`, `_`
/// and `-` stay, everything else (spaces, brackets, Hebrew, quotes) becomes `_`. The extension survives.
/// Browsers name a second download `name (1).wgt`; sent as it was, the TV's shell read the space as the
/// end of the path and `vd_appinstall` gave no answer.
fn tv_safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '_' })
        .collect();
    let cleaned = cleaned.trim_start_matches('.').to_owned();
    if cleaned.is_empty() { "package.wgt".to_owned() } else { cleaned }
}

#[cfg(test)]
mod tv_safe_file_name_tests {
    use super::tv_safe_file_name;

    #[test]
    fn a_second_download_loses_its_space_and_brackets() {
        assert_eq!(
            tv_safe_file_name("freetv-portal-samsung-tizen-uat-2026-12-09 (1).wgt"),
            "freetv-portal-samsung-tizen-uat-2026-12-09__1_.wgt"
        );
    }

    #[test]
    fn a_clean_name_is_left_alone() {
        assert_eq!(tv_safe_file_name("app-1.2.3_uat.wgt"), "app-1.2.3_uat.wgt");
    }

    #[test]
    fn quotes_semicolons_and_hebrew_cannot_reach_the_shell() {
        let n = tv_safe_file_name("a'b;c$(x)אבג.tpk");
        assert!(n.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')), "{n}");
        assert!(n.ends_with(".tpk"));
    }

    #[test]
    fn nothing_left_gets_a_default_name() {
        assert_eq!(tv_safe_file_name("..."), "package.wgt");
        assert_eq!(tv_safe_file_name(""), "package.wgt");
    }
}

/// The Tizen CLI's own test: a line of the TV's answer says "install completed".
fn tv_install_succeeded(output: &str) -> bool {
    output.lines().any(|l| l.contains("install completed")) || output.contains("successfully installed")
}

#[cfg(test)]
mod tv_install_tests {
    use super::*;

    /// A stand-in for a TV's SDB daemon on localhost: answers the handshake with `max` as the largest
    /// packet it accepts, opens `sync:`, acknowledges every packet, rebuilds the file from the sync
    /// messages, and answers `DONE` the way the real one does. Returns the file and the packet count.
    fn fake_tv(max: u32, fail_with: Option<&'static str>) -> (String, std::thread::JoinHandle<(Vec<u8>, usize)>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let handle = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let (cmd, ..) = adb_read_msg(&mut s).unwrap();
            assert_eq!(cmd, CMD_CNXN);
            adb_write_msg(&mut s, CMD_CNXN, ADB_VERSION, max, b"device::\0").unwrap();
            let (cmd, local, _, _) = adb_read_msg(&mut s).unwrap();
            assert_eq!(cmd, CMD_OPEN);
            adb_write_msg(&mut s, CMD_OKAY, 77, local, &[]).unwrap();
            let (mut pending, mut file, mut packets) = (Vec::<u8>::new(), Vec::<u8>::new(), 0usize);
            'tv: loop {
                let Ok((cmd, from, _, payload)) = adb_read_msg(&mut s) else { break };
                if cmd != CMD_WRTE {
                    continue;
                }
                packets += 1;
                assert!(payload.len() <= max as usize, "a packet bigger than the TV accepts");
                adb_write_msg(&mut s, CMD_OKAY, 77, from, &[]).unwrap();
                pending.extend_from_slice(&payload);
                while pending.len() >= 8 {
                    let len = u32::from_le_bytes(pending[4..8].try_into().unwrap()) as usize;
                    match &pending[0..4] {
                        b"SEND" => {
                            if pending.len() < 8 + len { break; }
                            pending.drain(..8 + len);
                        }
                        b"DATA" => {
                            if pending.len() < 8 + len { break; }
                            file.extend_from_slice(&pending[8..8 + len]);
                            pending.drain(..8 + len);
                        }
                        b"DONE" => {
                            let reply: Vec<u8> = match fail_with {
                                None => b"OKAY\0\0\0\0".to_vec(),
                                Some(why) => [b"FAIL".as_slice(), &(why.len() as u32).to_le_bytes(), why.as_bytes()].concat(),
                            };
                            adb_write_msg(&mut s, CMD_WRTE, 77, from, &reply).unwrap();
                            let _ = adb_read_msg(&mut s); // the client's acknowledgement
                            break 'tv;
                        }
                        other => panic!("unknown sync message {other:?}"),
                    }
                }
            }
            (file, packets)
        });
        (addr, handle)
    }

    fn scratch_file(len: usize) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("qa-push-{}-{len}.bin", std::process::id()));
        let data: Vec<u8> = (0..len).map(|i| (i * 31 % 251) as u8).collect();
        std::fs::write(&path, data).unwrap();
        path
    }

    /// Pushes a file to a real TV and prints how long it took — nothing is installed:
    /// `QA_TV=192.168.50.55:26101 QA_FILE=C:\x.wgt cargo test -p qa-tool live_push_speed -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_push_speed() {
        let tv = std::env::var("QA_TV").expect("set QA_TV=<ip>:26101");
        let file = std::env::var("QA_FILE").expect("set QA_FILE=<path of any file>");
        // Which chunk sizes does this TV take? (QA_CHUNKS=4088,16384,32768,65536)
        let sizes: Vec<usize> = std::env::var("QA_CHUNKS").unwrap_or_else(|_| "4088,16384,32768,65536".into())
            .split(',').filter_map(|s| s.trim().parse().ok()).collect();
        for size in sizes {
            let started = Instant::now();
            let mut last = Instant::now();
            let result = push_file(&tv, &file, "/opt/usr/apps/tmp/qa-speedtest.bin", &mut |sent, total| {
                if last.elapsed() >= Duration::from_secs(2) || sent == total {
                    last = Instant::now();
                    println!("    {:>5.1} of {:.1} MB after {:.1} s", sent as f64 / 1048576.0, total as f64 / 1048576.0, started.elapsed().as_secs_f64());
                }
            }, Some(size));
            match result {
                Ok(()) => println!("CHUNK {size}: OK in {:.1} s", started.elapsed().as_secs_f64()),
                Err(e) => println!("CHUNK {size}: FAILED after {:.1} s: {e}", started.elapsed().as_secs_f64()),
            }
            std::thread::sleep(Duration::from_secs(3)); // let the TV free its single session
        }
    }

    #[test]
    fn push_uses_the_packet_size_the_tv_allows() {
        let path = scratch_file(2_000_000);
        let (addr, tv) = fake_tv(262_044, None);
        let mut seen = Vec::new();
        tizen_push_file_with_progress(&addr, path.to_str().unwrap(), "/opt/usr/apps/tmp/x.wgt", &mut |sent, total| seen.push((sent, total)))
            .unwrap();
        let (file, packets) = tv.join().unwrap();
        assert_eq!(file, std::fs::read(&path).unwrap(), "the TV got the same bytes");
        // 2 MB in 32 KB chunks is 62 DATA packets, plus SEND and DONE — not the ~490 of 4 KB.
        assert!(packets <= 70, "{packets} packets");
        assert_eq!(seen.first(), Some(&(0, 2_000_000)));
        assert_eq!(seen.last(), Some(&(2_000_000, 2_000_000)));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn push_still_works_with_a_tv_that_only_takes_small_packets() {
        let path = scratch_file(100_000);
        let (addr, tv) = fake_tv(4096, None);
        tizen_push_file(&addr, path.to_str().unwrap(), "/opt/usr/apps/tmp/x.wgt").unwrap();
        let (file, packets) = tv.join().unwrap();
        assert_eq!(file, std::fs::read(&path).unwrap());
        assert!(packets >= 24, "{packets} packets");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn push_reports_a_refusal_from_the_tv() {
        let path = scratch_file(10_000);
        let (addr, tv) = fake_tv(262_044, Some("No space left on device"));
        let err = tizen_push_file(&addr, path.to_str().unwrap(), "/opt/usr/apps/tmp/x.wgt").unwrap_err();
        let _ = tv.join();
        assert!(err.to_string().contains("No space left on device"), "{err}");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn chunk_size_follows_the_tv_and_stays_within_the_protocol() {
        assert_eq!(sync_chunk(262_044), 32 * 1024 - 8);
        assert_eq!(sync_chunk(4096), 4088);
        assert_eq!(sync_chunk(100), 1024);
    }

    #[test]
    fn success_is_the_line_the_tizen_cli_looks_for() {
        assert!(tv_install_succeeded("spend time for wascmd is [1200]ms\npkgid[x] app_id[kY6012WvBv.FreeTV] install completed\n"));
        assert!(!tv_install_succeeded("install failed[118, -12], reason: Check certificate error\n"));
        assert!(!tv_install_succeeded(""));
    }

    /// Against a real TV, without installing anything:
    /// `QA_TV=192.168.50.55:26101 cargo test -p qa-tool live_tv -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_tv() {
        let tv = std::env::var("QA_TV").expect("set QA_TV=<ip>:26101");
        println!("duid: {:?}", read_duid(&tv));
        for cmd in ["0 getduid", "0 vd_appinstall", "0 appinstall", "0 vd_appinstall X.Y /opt/usr/apps/tmp/none.wgt", "0 appinstall X.Y /opt/usr/apps/tmp/none.wgt"] {
            println!("--- {cmd}\n{:?}", tizen_run_shell(&tv, cmd));
        }
    }

    /// Lists the TV's apps; with `QA_APP=<app id>` also runs the real uninstall on it:
    /// `QA_TV=192.168.1.145:26101 [QA_APP=mQW7KpVv5g.FreeTV] cargo test -p qa-tool live_uninstall -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_uninstall() {
        let tv = std::env::var("QA_TV").expect("set QA_TV=<ip>:26101");
        println!("--- vd_applist\n{:?}", tizen_run_shell(&tv, "0 vd_applist"));
        if let Ok(app) = std::env::var("QA_APP") {
            let result = tauri::async_runtime::block_on(tizen_uninstall(tv.clone(), app, None));
            println!("--- tizen_uninstall\n{result:?}");
            println!("--- vd_applist after\n{:?}", tizen_run_shell(&tv, "0 vd_applist"));
        }
    }

    #[test]
    fn reads_the_application_id_of_a_package() {
        use std::io::Write as _;
        let path = std::env::temp_dir().join(format!("qa-appid-{}.wgt", std::process::id()));
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        zip.start_file("config.xml", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(br#"<widget id="http://x/y"><tizen:application id="kY6012WvBv.FreeTVpreprod" package="kY6012WvBv"/></widget>"#).unwrap();
        zip.finish().unwrap();
        assert_eq!(wgt_application_id(path.to_str().unwrap()).unwrap(), "kY6012WvBv.FreeTVpreprod");
        let _ = std::fs::remove_file(path);
    }
}

#[tauri::command]
pub(crate) async fn tizen_read_wgt_info(file_path: String) -> Result<TizenWgtInfo, Error> {
    let xml = wgt_config_xml(&file_path)?;
    let first = |pattern: &str| {
        regex::Regex::new(pattern)
            .unwrap()
            .captures(&xml)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().trim().to_owned())
            .filter(|v| !v.is_empty())
    };
    Ok(TizenWgtInfo {
        id: first(r#"<tizen:application[^>]*\bid="([^"]+)""#).unwrap_or_default(),
        name: first(r"(?s)<name[^>]*>(.*?)</name>").unwrap_or_default(),
        version: first(r#"<widget[^>]*\bversion="([^"]+)""#).unwrap_or_default(),
        icon: first(r#"<icon[^>]*\bsrc="([^"]+)""#).unwrap_or_else(|| "icon.png".to_owned()),
    })
}

/// The `tizen-studio` folder inside QA Tool's own install folder — where the Windows setup puts
/// Samsung's tools, so that removing QA Tool removes them too. (`tizen-studio-data`, Samsung's
/// profiles and logs, is its sibling.)
///
/// On Windows it is spelled with the folder's short (8.3) name when it exists: Tizen Studio cannot
/// run from a path with spaces (`tizen.bat` leaves its classpath unquoted and fails with "The system
/// cannot find the file C:\Program."), and Program Files always has one. The setup installs it the same
/// way, so `sdk.info` and everything else inside agree.
pub(super) fn bundled_studio_dir() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.join("tizen-studio");
    #[cfg(windows)]
    if let Some(short) = short_path(&dir) {
        return Some(short);
    }
    Some(dir.to_string_lossy().into_owned())
}

/// The Windows short (8.3) spelling of an existing path — `C:\PROGRA~1\QATOOL~1\tizen-studio` —
/// or `None` when the path does not exist or the drive keeps no short names.
#[cfg(windows)]
pub(super) fn short_path(path: &std::path::Path) -> Option<String> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    #[link(name = "kernel32")]
    extern "system" {
        fn GetShortPathNameW(long_path: *const u16, short_path: *mut u16, len: u32) -> u32;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let mut buf = vec![0u16; 1024];
    // SAFETY: `wide` is NUL-terminated and `buf` is writable for `buf.len()` UTF-16 units.
    let len = unsafe { GetShortPathNameW(wide.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) } as usize;
    if len == 0 || len >= buf.len() {
        return None;
    }
    Some(std::ffi::OsString::from_wide(&buf[..len]).to_string_lossy().into_owned())
}

/// Where Tizen Studio is looked for, in the order `tizen_detect_studio` tries them. On Windows
/// QA Tool's own folder comes first, so a copy elsewhere never wins over the one the setup installed.
pub(super) fn studio_candidates(home: &str) -> Vec<String> {
    let mut list = Vec::new();
    if cfg!(windows) {
        list.extend(bundled_studio_dir());
    }
    list.extend([
        format!("{home}/tizen-studio"),
        format!("{home}/.local/share/tizen-studio"),
        "/opt/tizen-studio".to_owned(),
        // Samsung's own installer's default on Windows; only used when nothing is inside QA Tool.
        r"C:\tizen-studio".to_owned(),
    ]);
    list
}

#[tauri::command]
pub(crate) async fn tizen_detect_studio(home_dir: String) -> Result<TizenStudioInfo, Error> {
    let home = if home_dir.is_empty() {
        std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .unwrap_or_default()
    } else {
        home_dir
    };

    for path in &studio_candidates(&home) {
        #[cfg(target_os = "windows")]
        let tizen_bin = format!(r"{path}\tools\ide\bin\tizen.bat");
        #[cfg(not(target_os = "windows"))]
        let tizen_bin = format!("{path}/tools/ide/bin/tizen");

        if !std::path::Path::new(&tizen_bin).exists() {
            continue;
        }

        let version = std::fs::read_to_string(format!("{path}/sdk.version"))
            .unwrap_or_default()
            .lines()
            .find_map(|l| l.strip_prefix("TIZEN_SDK_VERSION=").map(str::to_owned))
            .unwrap_or_else(|| "unknown".to_owned());

        // The data folder of *this* Tizen Studio — inside QA Tool's folder on Windows, not under home.
        let profiles = parse_cert_profiles(&cert_profiles_path(path));

        return Ok(TizenStudioInfo { path: path.clone(), version, profiles });
    }

    Err(Error::new(
        "Tizen Studio not found. Install it from developer.samsung.com/tizenstudio",
    ))
}

/// Starts one of Tizen Studio's GUI tools. On macOS each one is an `.app` — the bare
/// `certificate-manager` binary does not exist there, and `bin/device-manager` is a script without
/// the execute bit — so it goes through `open`. Linux runs the launcher script with bash.
#[cfg_attr(windows, allow(dead_code))] // Windows starts these tools through `open_studio_java_tool`
fn open_studio_tool(studio_path: &str, name: &str, mac_app: &str, unix_bin: &str, windows_exe: &str) -> Result<(), Error> {
    let mut cmd = if cfg!(target_os = "macos") {
        let mut c = std::process::Command::new("open");
        c.arg(format!("{studio_path}/{mac_app}"));
        c
    } else if cfg!(target_os = "windows") {
        std::process::Command::new(format!(r"{studio_path}\{windows_exe}"))
    } else {
        let mut c = std::process::Command::new("bash");
        c.arg(format!("{studio_path}/{unix_bin}"));
        c
    };
    let status = cmd.spawn().map_err(|e| Error::new(format!("Failed to open {name}: {e}")))?;
    // `open` answers at once; anything else keeps running as the tool itself.
    if cfg!(target_os = "macos") {
        let out = status.wait_with_output()?;
        if !out.status.success() {
            return Err(Error::new(format!("Failed to open {name}: is it installed in {studio_path}?")));
        }
    }
    Ok(())
}

/// Starts a Tizen Studio GUI tool on Windows through the studio's own JDK (`jdk\bin\javaw.exe`),
/// from `work_dir` (relative to the studio folder), instead of through the tool's `.exe` stub.
///
/// Both tools are Java programs behind a small unsigned native launcher, and those launchers are what
/// goes wrong on a PC: Windows Smart App Control blocks an unsigned program it has no reputation for
/// ("An Application Control policy has blocked this file" — it blocked Certificate Manager's
/// `eclipse.exe` while letting the same file run an hour before), and Certificate Manager's own
/// `certificate-manager.exe` is an installer stub that starts nothing. The signed `javaw.exe` is not
/// affected, and it is all those launchers end up running. javaw is a GUI program, so no console opens.
#[cfg(windows)]
async fn open_studio_java_tool(studio_path: &str, name: &str, work_dir: &str, java_args: &[String]) -> Result<(), Error> {
    let studio = std::path::Path::new(studio_path);
    let javaw = studio.join(r"jdk\bin\javaw.exe");
    if !javaw.exists() {
        return Err(Error::new(format!(
            "Failed to open {name}: Samsung's Java ({}) is missing. Run the QA Tool setup again to reinstall Samsung's tools.",
            javaw.display()
        )));
    }
    let dir = studio.join(work_dir);
    if !dir.exists() {
        return Err(Error::new(format!(
            "{name} is not installed ({} is missing). Run the QA Tool setup again to reinstall Samsung's tools.",
            dir.display()
        )));
    }
    // Start-up flags for Samsung's Java 8: skip bytecode verification of the tool's own jars, compile
    // with the quick compiler only, and the simplest collector. Measured 2026-11-29: Certificate
    // Manager's window in 6 s instead of 8-9.6 s. These are desktop tools that run for minutes.
    const QUICK_START: [&str; 3] = ["-Xverify:none", "-XX:TieredStopAtLevel=1", "-XX:+UseSerialGC"];
    let mut child = std::process::Command::new(&javaw)
        .args(QUICK_START)
        .args(java_args)
        .current_dir(&dir)
        .no_window()
        .spawn()
        .map_err(|e| Error::new(format!("Failed to open {name}: {e}")))?;

    // Answer once the tool's window is on screen (a few seconds: it is a Java program), so the UI can
    // show "Opening…" until then instead of looking as if the click did nothing. A tool that dies
    // first is reported; one that is still starting after a minute is left to finish on its own.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
    loop {
        if has_visible_window(child.id()) {
            return Ok(());
        }
        if let Ok(Some(status)) = child.try_wait() {
            return Err(Error::new(format!("{name} closed before its window appeared ({status}).")));
        }
        if std::time::Instant::now() > deadline {
            return Ok(());
        }
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
}

/// Whether the process `pid` has a visible top-level window yet.
#[cfg(windows)]
fn has_visible_window(pid: u32) -> bool {
    type Hwnd = isize;
    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(callback: extern "system" fn(Hwnd, isize) -> i32, lparam: isize) -> i32;
        fn GetWindowThreadProcessId(hwnd: Hwnd, pid: *mut u32) -> u32;
        fn IsWindowVisible(hwnd: Hwnd) -> i32;
    }
    struct Search {
        pid: u32,
        found: bool,
    }
    extern "system" fn visit(hwnd: Hwnd, lparam: isize) -> i32 {
        // SAFETY: `lparam` is the `&mut Search` passed to EnumWindows below, alive for the whole call.
        let search = unsafe { &mut *(lparam as *mut Search) };
        let mut owner = 0u32;
        // SAFETY: plain Win32 calls on a window handle EnumWindows just handed us.
        let visible = unsafe { GetWindowThreadProcessId(hwnd, &mut owner) != 0 && IsWindowVisible(hwnd) != 0 };
        if owner == search.pid && visible {
            search.found = true;
            return 0; // stop
        }
        1
    }
    let mut search = Search { pid, found: false };
    // SAFETY: the callback only touches `search` through the pointer, during this call.
    unsafe { EnumWindows(visit, &mut search as *mut Search as isize) };
    search.found
}

/// The Eclipse launcher jar inside a Certificate Manager folder — its file name carries the build
/// (`org.eclipse.equinox.launcher_1.4.0.v20161219-1356.jar`), so it is found rather than named.
#[cfg(windows)]
fn equinox_launcher_jar(tool_dir: &std::path::Path) -> Option<String> {
    std::fs::read_dir(tool_dir.join("plugins"))
        .ok()?
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .find(|n| n.starts_with("org.eclipse.equinox.launcher_") && n.ends_with(".jar"))
        .map(|n| format!(r"plugins\{n}"))
}

#[tauri::command]
pub(crate) async fn tizen_open_certificate_manager(studio_path: String) -> Result<(), Error> {
    #[cfg(windows)]
    {
        let tool_dir = std::path::Path::new(&studio_path).join(r"tools\certificate-manager");
        let jar = equinox_launcher_jar(&tool_dir).ok_or_else(|| {
            Error::new(format!(
                "Certificate Manager is not installed ({} has no Eclipse launcher). Run the QA Tool setup again to reinstall Samsung's tools.",
                tool_dir.display()
            ))
        })?;
        // The memory flags are the ones its eclipse.ini carries; `--add-modules=ALL-SYSTEM`, also in
        // that file, is left out on purpose — the studio's Java 8 refuses it and never starts.
        let args = ["-Dfile.encoding=UTF-8", "-Xms256m", "-Xmx512m", "-jar", &jar].map(String::from);
        return open_studio_java_tool(&studio_path, "Certificate Manager", r"tools\certificate-manager", &args).await;
    }
    #[cfg(not(windows))]
    open_studio_tool(
        &studio_path,
        "Certificate Manager",
        "tools/certificate-manager/certificate-manager.app",
        "tools/certificate-manager/certificate-manager",
        "",
    )
}

#[tauri::command]
pub(crate) async fn tizen_open_device_manager<R: Runtime>(app: AppHandle<R>, studio_path: String) -> Result<(), Error> {
    // Device Manager is built with Visual C++ 2013 and dies with "MSVCR120.dll was not found"
    // without it. The setup installs the runtime; this covers a PC that lost it.
    super::tizen_install::ensure_vc_runtime(&app).await?;
    #[cfg(windows)]
    {
        // What device-manager.exe runs: its jar plus the IDE's plugin jars, from its own bin folder.
        let args = ["-cp", r"device-ui-3.0.jar;..\..\..\ide\plugins\*", "org.tizen.device.manager.Main"].map(String::from);
        return open_studio_java_tool(&studio_path, "Device Manager", r"tools\device-manager\bin", &args).await;
    }
    #[cfg(not(windows))]
    open_studio_tool(
        &studio_path,
        "Device Manager",
        "tools/device-manager/bin/device-manager.app",
        "tools/device-manager/bin/device-manager",
        "",
    )
}

// ── Samsung SmartTV Remote Control (WebSocket, port 8002 wss) ────────────────

#[derive(serde::Deserialize)]
struct TizenPressKeyArgs {
    ip: String,
    key: String,
    token: Option<String>,
}

#[derive(serde::Serialize)]
struct TizenPressKeyResult {
    token: Option<String>,
}

#[tauri::command]
async fn tizen_press_key(args: TizenPressKeyArgs) -> Result<TizenPressKeyResult, Error> {
    use futures_util::{SinkExt, StreamExt};
    use tokio::time::timeout;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::Message;
    use tokio_tungstenite::{connect_async_tls_with_config, Connector};

    // Name must be a URL query param, NOT in a JSON body. Token too, when available.
    let name_b64 = BASE64.encode(b"SmartTVQATool");
    let url = match args.token.as_deref().filter(|t| !t.is_empty()) {
        Some(token) => format!(
            "wss://{}:8002/api/v2/channels/samsung.remote.control?name={}&token={}",
            args.ip, name_b64, token
        ),
        None => format!(
            "wss://{}:8002/api/v2/channels/samsung.remote.control?name={}",
            args.ip, name_b64
        ),
    };

    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()
        .map_err(|e| Error::new(format!("tls build: {e}")))?;
    let connector = Connector::NativeTls(tls);

    let request = url
        .into_client_request()
        .map_err(|e| Error::new(format!("bad url: {e}")))?;

    let (mut ws, _) = timeout(
        std::time::Duration::from_secs(5),
        connect_async_tls_with_config(request, None, false, Some(connector)),
    )
    .await
    .map_err(|_| Error::new("timeout connecting to TV remote (port 8002)"))?
    .map_err(|e| Error::new(format!("ws connect: {e}")))?;

    // No connect message to send — the URL query params carry everything.
    // Wait for ms.channel.connect (sent immediately with valid token, or after user approves pairing).
    let mut got_unauthorized = false;
    let new_token: Option<String>;
    loop {
        let msg = timeout(std::time::Duration::from_secs(60), ws.next())
            .await
            .map_err(|_| Error::new(
                "Timed out waiting for TV authorization (60s).\n\nCheck the TV screen — a pairing dialog may have appeared. Approve it, then press the button again."
            ))?;

        let msg = match msg {
            Some(m) => m,
            None => {
                return if got_unauthorized {
                    Err(Error::new(
                        "A pairing request was sent to the TV.\n\nIf a dialog appeared on screen, approve it and press the button again. The key will be sent after authorization."
                    ))
                } else {
                    Err(Error::new("TV closed the connection unexpectedly."))
                };
            }
        };

        let text = match msg.map_err(|e| Error::new(format!("ws read: {e}")))? {
            Message::Text(t) => t,
            _ => continue,
        };
        let v: serde_json::Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(_) => continue,
        };
        let event = v.get("event").and_then(|e| e.as_str()).unwrap_or("");
        if event == "ms.channel.connect" {
            // Token is in data.token (some models) or data.clients[0].attributes.token
            new_token = v.pointer("/data/token")
                .or_else(|| v.pointer("/data/clients/0/attributes/token"))
                .and_then(|t| t.as_str())
                .filter(|t| !t.is_empty() && *t != "0")
                .map(String::from);
            break;
        }
        if event == "ms.channel.unauthorized" {
            got_unauthorized = true;
            continue;
        }
        if event == "ms.error" || v.get("method").and_then(|m| m.as_str()) == Some("ms.error") {
            return Err(Error::new(format!("TV returned error: {text}")));
        }
    }

    let key_msg = serde_json::json!({
        "method": "ms.remote.control",
        "params": {
            "Cmd": "Click",
            "DataOfCmd": args.key,
            "Option": "false",
            "TypeOfRemote": "SendRemoteKey"
        }
    });
    ws.send(Message::Text(key_msg.to_string()))
        .await
        .map_err(|e| Error::new(format!("send key: {e}")))?;

    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    let _ = ws.close(None).await;

    Ok(TizenPressKeyResult {
        token: new_token.or(args.token),
    })
}

pub fn plugin<R: Runtime>(name: &'static str) -> TauriPlugin<R> {
    Builder::new(name)
        .invoke_handler(tauri::generate_handler![
            super::apple_tv::atv_list_devices,
            super::apple_tv::atv_device_info,
            super::apple_tv::atv_list_apps,
            super::apple_tv::atv_launch,
            super::apple_tv::atv_kill,
            super::apple_tv::atv_uninstall,
            super::apple_tv::atv_screenshot,
            super::apple_tv::atv_log_start,
            super::apple_tv::atv_log_finish,
            super::apple_tv::atv_log_stop,
            tizen_connect,
            tizen_disconnect,
            tizen_disconnect_all,
            tizen_get_device_info,
            tizen_list_apps,
            tizen_install,
            tizen_uninstall,
            tizen_launch,
            tizen_kill,
            tizen_debug,
            tizen_read_wgt_info,
            tizen_get_app_version,
            tizen_detect_studio,
            tizen_install_signed,
            tizen_press_key,
            tizen_open_certificate_manager,
            tizen_open_device_manager,
            super::tizen_prereq::tizen_check_prerequisites,
            super::tizen_install::tizen_install_studio,
            super::adb::adb_list_devices,
            super::adb::adb_connect,
            super::adb::adb_disconnect,
            super::adb::adb_list_packages,
            super::adb::adb_get_prop,
            super::adb::adb_launch,
            super::adb::adb_force_stop,
            super::adb::adb_is_foreground,
            super::adb::adb_key_event,
            super::adb::adb_input_text,
            super::adb::adb_uninstall,
            super::adb::adb_screenshot,
            super::adb::adb_open_remote_pairing,
            super::adb::adb_install,
            super::adb_phone::adb_list_usb_devices,
            super::adb_phone::adb_list_packages_matching,
            super::adb_phone::adb_launch_launcher,
            super::adb_phone::scrcpy_open,
            super::adb_phone::adb_save_logcat,
            super::adb_logcat::adb_logcat_start,
            super::adb_logcat::adb_logcat_stop,
            super::adb_phone::adb_install_multiple,
            super::adb_phone::adb_install_xapk,
            super::adb_phone::brew_installed,
            #[cfg(not(feature = "lite"))]
            super::apk_library::apk_library_list,
            #[cfg(not(feature = "lite"))]
            super::apk_library::apk_library_fetch,
            super::apk_library::apk_manifest,
            #[cfg(not(feature = "lite"))]
            super::apk_library::apk_library_upload,
            #[cfg(not(feature = "lite"))]
            super::apk_library::play_store_listing,
            #[cfg(not(feature = "lite"))]
            super::apk_library::tailscale_state,
            super::net_scan::lan_scan,
            super::net_scan::port_probe,
            super::net_scan::lan_mac,
            super::net_scan::local_ip,
            #[cfg(not(feature = "lite"))]
            super::confluence::confluence_token_saved,
            #[cfg(not(feature = "lite"))]
            super::confluence::confluence_save_token,
            #[cfg(not(feature = "lite"))]
            super::confluence::confluence_forget_token,
            #[cfg(not(feature = "lite"))]
            super::confluence::confluence_releases,
            #[cfg(not(feature = "lite"))]
            super::confluence::confluence_fetch,
            #[cfg(not(feature = "lite"))]
            super::firebase::firebase_account,
            #[cfg(not(feature = "lite"))]
            super::firebase::firebase_sign_in,
            #[cfg(not(feature = "lite"))]
            super::firebase::firebase_sign_out,
            #[cfg(not(feature = "lite"))]
            super::firebase::firebase_apps,
            #[cfg(not(feature = "lite"))]
            super::firebase::firebase_releases,
            #[cfg(not(feature = "lite"))]
            super::firebase::firebase_fetch,
        ])
        .build()
}

#[cfg(test)]
mod cert_profile_tests {
    use super::*;

    fn write(dir: &std::path::Path, name: &str, body: &str) -> std::path::PathBuf {
        let path = dir.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, body).unwrap();
        path
    }

    /// A distributor certificate is issued for a fixed set of TV DUIDs; the install
    /// flow needs those to pick the profile that actually covers the target TV.
    #[test]
    fn parses_duids_per_profile() {
        let dir = std::env::temp_dir().join(format!("tz-certs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);

        write(&dir, "office/device-profile.xml",
            "<Profile><TestDeviceInfo><TestDevice>H3CDAJCBERASC</TestDevice>\
             <TestDevice>XTCAX3YHRKE2K</TestDevice></TestDeviceInfo></Profile>");
        write(&dir, "home/device-profile.xml",
            "<Profile><TestDeviceInfo><TestDevice>MTCEZJ2H55GWC</TestDevice></TestDeviceInfo></Profile>");
        // No device-profile.xml next to this one.
        std::fs::create_dir_all(dir.join("bare")).unwrap();

        let xml = format!(
            r#"<?xml version="1.0"?>
<profiles active="home" version="3.1">
<profile name="office">
<profileitem ca="" distributor="0" key="{d}/author.p12" password="" rootca=""/>
<profileitem ca="" distributor="1" key="{d}/office/distributor.p12" password="" rootca=""/>
</profile>
<profile name="home">
<profileitem ca="" distributor="1" key="{d}/home/distributor.p12" password="" rootca=""/>
</profile>
<profile name="bare">
<profileitem ca="" distributor="1" key="{d}/bare/distributor.p12" password="" rootca=""/>
</profile>
</profiles>"#,
            d = dir.display()
        );
        let profiles_path = write(&dir, "profiles.xml", &xml);

        let profiles = parse_cert_profiles(&profiles_path.to_string_lossy());
        let by_name = |n: &str| profiles.iter().find(|p| p.name == n).unwrap();

        assert_eq!(profiles.len(), 3);
        assert_eq!(by_name("office").duids, ["H3CDAJCBERASC", "XTCAX3YHRKE2K"]);
        assert_eq!(by_name("home").duids, ["MTCEZJ2H55GWC"]);
        assert!(by_name("bare").duids.is_empty());
        assert!(by_name("home").active);
        assert!(!by_name("office").active);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_profiles_file_yields_no_profiles() {
        assert!(parse_cert_profiles("/nonexistent/profiles.xml").is_empty());
    }

    fn profile(name: &str, duids: &[&str]) -> TizenCertProfile {
        TizenCertProfile {
            name: name.to_owned(),
            active: false,
            duids: duids.iter().map(|d| (*d).to_owned()).collect(),
        }
    }

    #[test]
    fn keeps_saved_profile_when_it_covers_the_tv() {
        let profiles = [profile("office-2024", &["H3CDAJCBERASC"]), profile("home", &["MTCEZJ2H55GWC"])];
        let (name, _) =
            pick_cert_profile("office-2024".into(), Some("H3CDAJCBERASC"), &profiles).unwrap();
        assert_eq!(name, "office-2024");
    }

    /// The regression: one saved profile is shared by every device, so switching TVs in the
    /// picker used to sign with the previous TV's certificate and fail with `[118, -12]`.
    #[test]
    fn switches_to_the_profile_registered_for_the_tv() {
        let profiles = [profile("office-2024", &["H3CDAJCBERASC"]), profile("Yaakov-2022", &["MTCEZJ2H55GWC"])];
        let (name, note) =
            pick_cert_profile("Yaakov-2022".into(), Some("H3CDAJCBERASC"), &profiles).unwrap();
        assert_eq!(name, "office-2024");
        assert!(note.contains("office-2024"), "{note}");
    }

    /// `getduid` can echo more than the bare id.
    #[test]
    fn matches_duid_within_noisier_output() {
        let profiles = [profile("office-2024", &["h3cdajcberasc"])];
        let (name, _) =
            pick_cert_profile("office-2024".into(), Some("duid: H3CDAJCBERASC\n"), &profiles).unwrap();
        assert_eq!(name, "office-2024");
    }

    #[test]
    fn errors_with_the_duid_when_no_profile_covers_the_tv() {
        let profiles = [profile("office-2024", &["H3CDAJCBERASC"])];
        let err = pick_cert_profile("office-2024".into(), Some("UNKNOWNDUID42"), &profiles)
            .expect_err("should refuse to sign with a certificate that cannot work");
        let msg = err.to_string();
        assert!(msg.contains("UNKNOWNDUID42"), "{msg}");
        assert!(msg.contains("H3CDAJCBERASC"), "{msg}");
    }

    #[test]
    fn falls_back_to_the_saved_profile_without_matchable_data() {
        let with_duids = [profile("office-2024", &["H3CDAJCBERASC"])];
        // DUID read failed.
        assert_eq!(
            pick_cert_profile("Yaakov-2022".into(), None, &with_duids).unwrap().0,
            "Yaakov-2022"
        );
        // No profile declares a DUID (device-profile.xml missing).
        let bare = [profile("Yaakov-2022", &[]), profile("office-2024", &[])];
        assert_eq!(
            pick_cert_profile("Yaakov-2022".into(), Some("H3CDAJCBERASC"), &bare).unwrap().0,
            "Yaakov-2022"
        );
    }
}

#[cfg(test)]
mod wgt_tests {
    use super::*;
    use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions, CompressionMethod};

    const CONFIG: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" version="1.26.0">
    <tizen:application id="kY6012WvBv.FreeTVpreprod" package="kY6012WvBv" required_version="2.3"/>
    <icon src="icon.png"/>
    <name>Free TV preprod</name>
</widget>"#;

    /// Writes a WGT holding `entries`, plus the signatures every CI build carries.
    fn wgt(dir: &std::path::Path, file: &str, entries: &[(&str, &[u8])]) -> String {
        let path = dir.join(file);
        std::fs::create_dir_all(dir).unwrap();
        let mut writer = ZipWriter::new(std::fs::File::create(&path).unwrap());
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for (name, body) in entries {
            writer.start_file(*name, opts).unwrap();
            writer.write_all(body).unwrap();
        }
        writer.finish().unwrap();
        path.to_string_lossy().into_owned()
    }

    fn read(path: &str, name: &str) -> Option<Vec<u8>> {
        let mut zip = ZipArchive::new(std::fs::File::open(path).unwrap()).ok()?;
        let mut entry = zip.by_name(name).ok()?;
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf).ok()?;
        Some(buf)
    }

    fn names(path: &str) -> Vec<String> {
        let file = std::fs::File::open(path).unwrap();
        let mut zip = ZipArchive::new(file).unwrap();
        (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().to_owned()).collect()
    }

    fn scratch(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("tz-wgt-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// The CI build ships the app twice: unsigned at the root, signed under `.buildResult/`.
    fn double_packed(dir: &std::path::Path, icon: &[u8]) -> String {
        wgt(dir, "ci.wgt", &[
            ("config.xml", b"<widget>stale root copy</widget>"),
            ("icon.png", b"root icon"),
            ("index.html", b"root html"),
            ("signature1.xml", b"<sig/>"),
            (".buildResult/config.xml", CONFIG.as_bytes()),
            (".buildResult/icon.png", icon),
            (".buildResult/index.html", b"<html>real</html>"),
            (".buildResult/js/app.js", b"code"),
            (".buildResult/author-signature.xml", b"<sig/>"),
            (".buildResult/signature1.xml", b"<sig/>"),
        ])
    }

    #[test]
    fn strips_the_root_copy_and_old_signatures() {
        let dir = scratch("strip");
        let src = double_packed(&dir, b"packaged icon");
        let staged = stage_wgt(&src, None).unwrap();
        let staged = staged.to_string_lossy().into_owned();

        assert_eq!(
            names(&staged),
            ["config.xml", "icon.png", "index.html", "js/app.js"],
            "keeps .buildResult/ content at the root, drops the signatures"
        );
        assert_eq!(read(&staged, "config.xml").unwrap(), CONFIG.as_bytes());
        assert_eq!(read(&staged, "index.html").unwrap(), b"<html>real</html>");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bakes_the_environment_icon_into_a_double_packaged_wgt() {
        let dir = scratch("badge");
        let src = double_packed(&dir, b"packaged icon");
        let staged = stage_wgt(&src, Some(("icon.png", b"badged icon"))).unwrap();
        let staged = staged.to_string_lossy().into_owned();

        assert_eq!(read(&staged, "icon.png").unwrap(), b"badged icon");
        // Substituting the icon must not disturb anything else.
        assert_eq!(read(&staged, "index.html").unwrap(), b"<html>real</html>");
        assert_eq!(names(&staged).iter().filter(|n| *n == "icon.png").count(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bakes_the_icon_into_a_plain_wgt_too() {
        let dir = scratch("plain");
        let src = wgt(&dir, "plain.wgt", &[
            ("config.xml", CONFIG.as_bytes()),
            ("icon.png", b"packaged icon"),
            ("index.html", b"<html/>"),
        ]);
        let staged = stage_wgt(&src, Some(("icon.png", b"badged icon"))).unwrap();
        let staged = staged.to_string_lossy().into_owned();

        assert_eq!(read(&staged, "icon.png").unwrap(), b"badged icon");
        assert_eq!(read(&staged, "config.xml").unwrap(), CONFIG.as_bytes());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `config.xml` can name an icon the package does not carry.
    #[test]
    fn adds_the_icon_when_the_package_has_none() {
        let dir = scratch("missing");
        let src = wgt(&dir, "noicon.wgt", &[("config.xml", CONFIG.as_bytes())]);
        let staged = stage_wgt(&src, Some(("icon.png", b"badged icon"))).unwrap();
        let staged = staged.to_string_lossy().into_owned();

        assert_eq!(read(&staged, "icon.png").unwrap(), b"badged icon");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_plain_wgt_with_no_icon_to_apply_is_left_alone() {
        let dir = scratch("copy");
        let src = wgt(&dir, "plain.wgt", &[
            ("config.xml", CONFIG.as_bytes()),
            ("signature1.xml", b"<sig/>"),
        ]);
        let staged = stage_wgt(&src, None).unwrap();
        let staged = staged.to_string_lossy().into_owned();

        assert_ne!(staged, src, "staged under the temp dir, never the source");
        assert_eq!(std::fs::read(&staged).unwrap(), std::fs::read(&src).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The id, name and version feed the badge: `PREPROD-1.26.0` is built from all three.
    #[test]
    fn reads_the_buildresult_config_not_the_stale_root_one() {
        let dir = scratch("info");
        let src = double_packed(&dir, b"packaged icon");
        let xml = wgt_config_xml(&src).unwrap();

        assert!(xml.contains("kY6012WvBv.FreeTVpreprod"), "{xml}");
        assert!(!xml.contains("stale root copy"), "{xml}");
        assert!(xml.contains(r#"version="1.26.0""#), "{xml}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `<widget version>`, not the `required_version` on `<tizen:application>`.
    #[test]
    fn version_comes_from_the_widget_element() {
        let re = regex::Regex::new(r#"<widget[^>]*\bversion="([^"]+)""#).unwrap();
        assert_eq!(&re.captures(CONFIG).unwrap()[1], "1.26.0");
    }
}


/// Adding a Tauri command means editing three places, and missing one fails only at runtime.
///
/// `tizen_read_wgt_info` shipped registered in `generate_handler!` but absent from both the
/// build-script command list and the plugin's default permission set, so every call came back
/// `not allowed by ACL` — swallowed by a best-effort `catch`, which made a working feature look
/// like a broken one for two releases. These tests compare the three lists so the next omission
/// fails the build instead.
#[cfg(test)]
mod disconnect_all_tests {
    use super::*;
    use std::net::TcpListener;

    /// A server that answers each request with the next of `replies`; returns its address and the requests it got.
    fn fake_server(replies: Vec<&'static str>) -> (SocketAddr, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            replies.into_iter().map(|reply| {
                let (mut conn, _) = listener.accept().unwrap();
                let mut len = [0u8; 4];
                conn.read_exact(&mut len).unwrap();
                let mut request = vec![0u8; usize::from_str_radix(std::str::from_utf8(&len).unwrap(), 16).unwrap()];
                conn.read_exact(&mut request).unwrap();
                conn.write_all(reply.as_bytes()).unwrap();
                String::from_utf8(request).unwrap()
            }).collect()
        });
        (addr, handle)
    }

    #[test]
    fn lists_the_tvs_then_disconnects_all() {
        let (addr, server) = fake_server(vec!["OKAY0036192.168.50.180:26101\tdevice\tTV\n10.0.0.5:26101\toffline\n", "OKAY0000"]);
        let done = disconnect_all_at(addr).unwrap();
        assert!(done.running);
        assert_eq!(done.devices, ["192.168.50.180:26101", "10.0.0.5:26101"]);
        assert_eq!(server.join().unwrap(), ["host:devices", "host:disconnect:"]);
    }

    #[test]
    fn no_server_means_nothing_was_connected() {
        let addr = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap(); // closed again at once
        let done = disconnect_all_at(addr).unwrap();
        assert!(!done.running && done.devices.is_empty());
    }

    #[test]
    fn a_refusal_is_an_error() {
        let (addr, _server) = fake_server(vec!["FAIL0004nope"]);
        assert!(disconnect_all_at(addr).is_err());
    }
}

#[cfg(test)]
mod acl_tests {
    /// Command names inside this plugin's `generate_handler![...]`.
    fn registered() -> Vec<String> {
        let source = include_str!("samsung_tizen.rs");
        let start = source
            .find("tauri::generate_handler![")
            .expect("generate_handler! not found");
        let body = &source[start..];
        let end = body.find("])").expect("unterminated generate_handler!");
        body[..end]
            .lines()
            .skip(1)
            .filter_map(|line| {
                let name = line.trim().trim_end_matches(',').trim();
                // Handlers can be path-qualified (`super::adb::adb_connect`); the command is the
                // last segment, which is what build.rs and the permission set name.
                let name = name.rsplit("::").next().unwrap_or(name);
                (!name.is_empty() && !name.starts_with("//") && !name.starts_with("#[")).then(|| name.to_owned())
            })
            .collect()
    }

    /// The `adb-manager` command list the build script generates permissions from.
    fn declared_in_build_rs() -> Vec<String> {
        let source = include_str!("../../build.rs");
        let start = source.find(r#""adb-manager""#).expect("adb-manager plugin not found");
        let body = &source[start..];
        let end = body.find("]),").expect("unterminated commands list");
        body[..end]
            .split('"')
            .filter(|piece| {
                piece
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
                    && piece.contains('_')
            })
            .map(str::to_owned)
            .collect()
    }

    /// `allow-*` entries in the plugin's default permission set, as command names.
    fn allowed_by_default() -> Vec<String> {
        include_str!("../../permissions/adb-manager/default.toml")
            .lines()
            .filter_map(|line| {
                let entry = line.trim().trim_end_matches(',').trim_matches('"');
                entry.strip_prefix("allow-").map(|name| name.replace('-', "_"))
            })
            .collect()
    }

    fn missing(from: &[String], in_: &[String]) -> Vec<String> {
        from.iter().filter(|c| !in_.contains(c)).cloned().collect()
    }

    #[test]
    fn every_registered_command_is_declared_and_permitted() {
        let registered = registered();
        assert!(registered.len() > 20, "parsed too few commands: {registered:?}");
        assert!(
            registered.contains(&"tizen_read_wgt_info".to_owned()),
            "parser missed a known command: {registered:?}"
        );

        let build = declared_in_build_rs();
        let allowed = allowed_by_default();
        assert_eq!(
            missing(&registered, &build),
            Vec::<String>::new(),
            "registered but missing from build.rs — no permission is generated for them"
        );
        assert_eq!(
            missing(&registered, &allowed),
            Vec::<String>::new(),
            "registered but missing from permissions/adb-manager/default.toml — \
             calls fail at runtime with `not allowed by ACL`"
        );
    }

    #[test]
    fn nothing_is_permitted_that_no_longer_exists() {
        let registered = registered();
        assert_eq!(
            missing(&allowed_by_default(), &registered),
            Vec::<String>::new(),
            "permitted but no longer registered — stale entries in default.toml"
        );
    }
}

#[cfg(test)]
mod debug_port_tests {
    use super::*;

    const TARGETS: &str = r#"[ {"id":"1A8B","title":"Free TV preprod","type":"page","webSocketDebuggerUrl":"ws://192.168.50.55:34131/devtools/page/1A8B"} ]"#;

    #[test]
    fn a_target_list_with_a_page_is_alive() {
        assert!(has_debug_target(TARGETS));
    }

    #[test]
    fn anything_else_is_gone() {
        assert!(!has_debug_target("[]"));
        assert!(!has_debug_target(r#"[{"id":"x"}]"#));
        assert!(!has_debug_target("<html>not devtools</html>"));
        assert!(!has_debug_target(""));
    }

    #[test]
    fn remembers_per_tv_and_app_and_forgets() {
        remember_debug_port("10.0.0.1", "a.One", 40001);
        assert_eq!(remembered_debug_port("10.0.0.1", "a.One"), Some(40001));
        // the bare address and `ip:26101` are the same TV
        assert_eq!(remembered_debug_port("10.0.0.1:26101", "a.One"), Some(40001));
        assert_eq!(remembered_debug_port("10.0.0.2", "a.One"), None);
        forget_debug_port("10.0.0.1:26101", "a.One");
        assert_eq!(remembered_debug_port("10.0.0.1", "a.One"), None);
    }

    #[test]
    fn the_map_survives_a_restart_through_its_file() {
        let path = std::env::temp_dir().join(format!("qa-tool-debug-ports-{}.json", std::process::id()));
        let mut ports = std::collections::HashMap::new();
        ports.insert("10.0.0.5:26101|a.One".to_owned(), 40010u16);
        write_debug_ports(&path, &ports);
        assert_eq!(read_debug_ports(&path), ports);
        // a missing or damaged file is an empty map, never an error
        std::fs::write(&path, "not json").unwrap();
        assert!(read_debug_ports(&path).is_empty());
        let _ = std::fs::remove_file(&path);
        assert!(read_debug_ports(&path).is_empty());
    }

    #[test]
    fn a_reused_port_number_drops_the_app_that_held_it() {
        remember_debug_port("10.0.0.3", "a.Old", 40002);
        remember_debug_port("10.0.0.3", "a.New", 40002);
        assert_eq!(remembered_debug_port("10.0.0.3", "a.Old"), None);
        assert_eq!(remembered_debug_port("10.0.0.3", "a.New"), Some(40002));
        // another TV with the same port number is unaffected
        remember_debug_port("10.0.0.4", "a.Old", 40002);
        assert_eq!(remembered_debug_port("10.0.0.3", "a.New"), Some(40002));
    }

    /// Against a real TV whose app was already started in debug mode:
    /// `TIZEN_TV=192.168.50.55 TIZEN_APP=kY6012WvBv.FreeTVpreprod TIZEN_DEBUG_PORT=34131 \
    ///  cargo test -p qa-tool live_debug_reuse -- --ignored --nocapture`
    /// Passes when `debug_launch` hands back that port, read from the file, and the page behind it is
    /// the same one (same target id), i.e. nothing was killed or relaunched.
    #[tokio::test]
    #[ignore]
    async fn live_debug_reuse() {
        let tv = std::env::var("TIZEN_TV").expect("TIZEN_TV");
        let app = std::env::var("TIZEN_APP").expect("TIZEN_APP");
        let port: u16 = std::env::var("TIZEN_DEBUG_PORT").expect("TIZEN_DEBUG_PORT").parse().unwrap();
        let target_id = |body: String| {
            serde_json::from_str::<serde_json::Value>(&body).unwrap()[0]["id"].as_str().unwrap().to_owned()
        };
        let url = format!("http://{tv}:{port}/json");
        let before = target_id(reqwest::get(&url).await.unwrap().text().await.unwrap());

        // As after a restart of QA Tool: nothing in memory, the port only in the file a previous run left.
        let file = std::env::temp_dir().join(format!("qa-tool-live-ports-{}.json", std::process::id()));
        let mut saved = std::collections::HashMap::new();
        saved.insert(debug_key(&tv, &app), port);
        write_debug_ports(&file, &saved);
        init_debug_ports(file.clone());
        let started = Instant::now();
        let got = debug_launch(tv.clone(), app.clone(), None).await.unwrap();
        let took = started.elapsed();

        let after = target_id(reqwest::get(&url).await.unwrap().text().await.unwrap());
        println!("port {got}, took {took:?}, page {before} -> {after}");
        assert_eq!(got, port);
        assert_eq!(before, after, "the page was replaced: the app restarted");
        assert!(took < Duration::from_secs(2), "a restart takes longer than a probe");
        let _ = std::fs::remove_file(&file);
    }

    #[tokio::test]
    async fn probe_follows_what_the_port_answers() {
        use httptest::{matchers::request, responders::status_code, Expectation, Server};
        let server = Server::run();
        server.expect(
            Expectation::matching(request::method_path("GET", "/json"))
                .respond_with(status_code(200).body(TARGETS)),
        );
        let addr = server.addr();
        // httptest may bind IPv6 loopback; a URL needs it in brackets
        let host = if addr.is_ipv6() { format!("[{}]", addr.ip()) } else { addr.ip().to_string() };
        assert!(debug_port_alive(&host, addr.port()).await);
        drop(server);
        // nothing listens there any more
        assert!(!debug_port_alive(&host, addr.port()).await);
    }
}
