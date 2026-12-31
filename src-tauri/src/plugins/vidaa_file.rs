//! A connection file: the saved TVs, the client certificate and each TV's pairing, so another
//! install (or a wiped one) connects without the wizard. It holds secrets; the UI says so.

use std::io::Write;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

use super::vidaa_mqtt::{load_token, save_token, token_file, TokenRecord};
use crate::error::Error;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct FileTv {
    name: String,
    ip: String,
    mac: String,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    #[serde(flatten)]
    tv: FileTv,
    pairing: Option<TokenRecord>,
}

#[derive(Serialize, Deserialize)]
struct ConnectionFile {
    /// Also tells our file apart from any other JSON.
    vidaa_connection: u32,
    certificate: String,
    key: String,
    tvs: Vec<Entry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    cert_path: String,
    key_path: String,
    tvs: Vec<FileTv>,
}

/// Owner-only from the first byte: the content is a private key and tokens.
fn write_private(path: &Path, content: &[u8]) -> Result<(), Error> {
    let fail = |e: std::io::Error| Error::new(format!("Could not save {}: {e}", path.display()));
    let _ = std::fs::remove_file(path);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path).and_then(|mut f| f.write_all(content)).map_err(fail)
}

fn export(tokens: &Path, out: &Path, cert: &Path, key: &Path, tvs: Vec<FileTv>) -> Result<(), Error> {
    let read = |p: &Path| std::fs::read_to_string(p).map_err(|e| Error::new(format!("Could not read {}: {e}", p.display())));
    let tvs = tvs
        .into_iter()
        .map(|tv| Ok(Entry { pairing: load_token(&token_file(tokens, &tv.mac)?).ok(), tv }))
        .collect::<Result<_, Error>>()?;
    let file = ConnectionFile { vidaa_connection: 1, certificate: read(cert)?, key: read(key)?, tvs };
    let json = serde_json::to_vec_pretty(&file).map_err(|e| Error::new(e.to_string()))?;
    write_private(out, &json)
}

fn import(tokens: &Path, from: &Path) -> Result<Imported, Error> {
    let file: ConnectionFile = std::fs::read(from)
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok())
        .filter(|f: &ConnectionFile| f.vidaa_connection == 1)
        .ok_or_else(|| Error::new("This is not a VIDAA connection file."))?;
    // Every MAC is checked before anything is written.
    let files = file.tvs.iter().map(|e| token_file(tokens, &e.tv.mac)).collect::<Result<Vec<_>, _>>()?;
    std::fs::create_dir_all(tokens).map_err(|e| Error::new(format!("Could not save the connection: {e}")))?;
    let (cert, key) = (tokens.join("client-cert.pem"), tokens.join("client-key.pem"));
    write_private(&cert, file.certificate.as_bytes())?;
    write_private(&key, file.key.as_bytes())?;
    for (entry, path) in file.tvs.iter().zip(files) {
        if let Some(pairing) = &entry.pairing {
            save_token(&path, pairing)?;
        }
    }
    Ok(Imported {
        cert_path: cert.display().to_string(),
        key_path: key.display().to_string(),
        tvs: file.tvs.into_iter().map(|e| e.tv).collect(),
    })
}

fn tokens_dir<R: Runtime>(app: &AppHandle<R>) -> Result<std::path::PathBuf, Error> {
    let data = app.path().app_data_dir().map_err(|e| Error::new(format!("No app data folder: {e}")))?;
    Ok(data.join("vidaa-mqtt"))
}

#[tauri::command]
pub async fn vidaa_export<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    cert_path: String,
    key_path: String,
    tvs: Vec<FileTv>,
) -> Result<(), Error> {
    export(&tokens_dir(&app)?, Path::new(&path), Path::new(&cert_path), Path::new(&key_path), tvs)
}

#[tauri::command]
pub async fn vidaa_import<R: Runtime>(app: AppHandle<R>, path: String) -> Result<Imported, Error> {
    import(&tokens_dir(&app)?, Path::new(&path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_connection_file_carries_the_certificate_and_pairing_to_another_folder() {
        let dir = std::env::temp_dir().join(format!("vidaa-file-{}", uuid::Uuid::new_v4()));
        let (here, there) = (dir.join("here"), dir.join("there"));
        std::fs::create_dir_all(&here).unwrap();
        let (cert, key, out) = (dir.join("c.pem"), dir.join("k.pem"), dir.join("tv.json"));
        std::fs::write(&cert, "CERT").unwrap();
        std::fs::write(&key, "KEY").unwrap();
        let record: TokenRecord = serde_json::from_value(serde_json::json!({
            "client_id": "c", "username": "u", "access_token": "a", "refresh_token": "r",
            "access_expires_at": 1, "refresh_expires_at": 2
        }))
        .unwrap();
        save_token(&token_file(&here, "AA:BB:CC:DD:EE:FF").unwrap(), &record).unwrap();
        let tv = FileTv { name: "Lab".into(), ip: "192.168.1.5".into(), mac: "AA:BB:CC:DD:EE:FF".into() };

        export(&here, &out, &cert, &key, vec![tv.clone()]).unwrap();
        let imported = import(&there, &out).unwrap();

        assert_eq!(imported.tvs, vec![tv]);
        assert_eq!(std::fs::read_to_string(imported.key_path).unwrap(), "KEY");
        assert_eq!(load_token(&token_file(&there, "aabbccddeeff").unwrap()).unwrap(), record);
        std::fs::write(&out, "{}").unwrap();
        assert!(import(&there, &out).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
