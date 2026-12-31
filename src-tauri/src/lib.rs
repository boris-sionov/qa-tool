#[cfg(any(target_family = "windows", target_os = "android"))]
use std::env;
use std::path::PathBuf;

use crate::app_dirs::{GetAppSshKeyDir, GetConfDir, GetSshDir, SetConfDir, SetSshDir};
use crate::device_manager::DeviceManager;
use crate::error::Error;
use crate::session_manager::SessionManager;
use crate::spawn_manager::SpawnManager;
use ssh_key::PrivateKey;
use tauri::{AppHandle, Manager, RunEvent, Runtime};

mod app_dirs;
mod byte_string;
mod conn_pool;
mod device_manager;
mod error;
mod event_channel;
mod plugins;
mod remote_files;
mod session_manager;
mod spawn_manager;
#[cfg(test)]
mod tests;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let result = tauri::Builder::default()
        .plugin(
            // The defaults (trace, 40 KB) let window events rotate an install out of the log in minutes.
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .max_file_size(1_000_000)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_upload::init())
        .plugin(tauri_plugin_http::init())
        .plugin(plugins::device::plugin("device-manager"))
        .plugin(plugins::cmd::plugin("remote-command"))
        .plugin(plugins::file::plugin("remote-file"))
        .plugin(plugins::devmode::plugin("dev-mode"))
        .plugin(plugins::local_file::plugin("local-file"))
        .plugin(plugins::samsung_tizen::plugin("adb-manager"))
        .plugin(plugins::vidaa::plugin("vidaa"))
        .manage(DeviceManager::default())
        .manage(SessionManager::default())
        .manage(SpawnManager::default())
        .register_asynchronous_uri_scheme_protocol(
            plugins::file::URI_SCHEME,
            plugins::file::protocol,
        )
        .on_page_load(|wnd, _payload| {
            let spawns = wnd.state::<SpawnManager>();
            spawns.clear();
        })
        .build(tauri::generate_context!())
        .and_then(|app| {
            app.run(|app, event| match event {
                RunEvent::Ready => {
                    if let Some(ssh_dir) = app.get_ssh_dir() {
                        app.state::<DeviceManager>().set_ssh_dir(ssh_dir.clone());
                        app.state::<SessionManager>().set_ssh_dir(ssh_dir.clone());
                    }
                    if let Some(conf_dir) = app.get_conf_dir() {
                        let init_marker = conf_dir.join(".initialized");
                        if !init_marker.exists() {
                            let devices_file = conf_dir.join("novacom-devices.json");
                            if devices_file.exists() {
                                let _ = std::fs::remove_file(&devices_file);
                            }
                            let _ = std::fs::write(&init_marker, "");
                        }
                        app.state::<DeviceManager>().set_conf_dir(conf_dir.clone());
                    }
                }
                // A log recording still running when the app closes would outlive it.
                RunEvent::Exit => plugins::apple_tv::discard_recording_now(),
                _ => {}
            });
            return Ok(());
        });
    if let Err(e) = result {
        handle_error(&e);
    }
}

fn handle_error(e: &tauri::Error) {
    log::error!("Unexpected error occurred: {:?}", e);
}

impl<R: Runtime> GetSshDir for AppHandle<R> {
    fn get_ssh_dir(&self) -> Option<PathBuf> {
        let home_dir = if cfg!(mobile) {
            self.path().app_config_dir()
        } else {
            self.path().home_dir()
        };
        home_dir
            .map(|home| home.join(".ssh"))
            .and_then(|path| {
                std::fs::create_dir_all(&path)?;
                #[cfg(target_family = "unix")]
                {
                    use std::fs::Permissions;
                    use std::os::unix::fs::PermissionsExt;
                    std::fs::set_permissions(&path, Permissions::from_mode(0o700))?;
                }
                Ok(path)
            })
            .or_else(|_| self.path().data_dir())
            .ok()
    }
}

impl<R: Runtime> GetAppSshKeyDir for AppHandle<R> {
    fn get_app_ssh_key_path(&self) -> Result<PathBuf, Error> {
        if cfg!(mobile) {
            if let Ok(conf_dir) = self.path().app_config_dir() {
                let old_idfile = conf_dir.join("id_devman");
                if old_idfile.exists() {
                    return Ok(old_idfile);
                }
            }
        }
        let config_dir = self.get_ssh_dir().ok_or(Error::bad_config())?;
        Ok(config_dir.join("id_devman"))
    }

    fn get_app_ssh_pubkey(&self) -> Result<String, Error> {
        let priv_key = self.ensure_app_ssh_key_path()?;
        PrivateKey::read_openssh_file(&priv_key)
            .map_err(|e| Error::BadPrivateKey {
                message: format!("{:?}", e),
            })
            .and_then(|key| {
                key.public_key()
                    .to_openssh()
                    .map_err(|e| Error::BadPrivateKey {
                        message: format!("{:?}", e),
                    })
            })
    }
}

impl<R: Runtime> GetConfDir for AppHandle<R> {
    fn get_conf_dir(&self) -> Option<PathBuf> {
        #[cfg(not(mobile))]
        {
            let home: Option<PathBuf>;
            #[cfg(target_family = "windows")]
            {
                home = env::var("APPDATA")
                    .or_else(|_| env::var("USERPROFILE"))
                    .map(PathBuf::from)
                    .ok();
            }
            #[cfg(not(target_family = "windows"))]
            {
                home = self.path().home_dir().ok();
            }
            return home.map(|d| d.join(".webos").join("ose"));
        }
        #[cfg(mobile)]
        {
            return self.path().data_dir().ok();
        }
    }
}
