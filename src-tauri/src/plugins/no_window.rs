//! Keeps the console tools the plugins start (`tizen.bat`, `sdb.exe`, `java.exe`, `arp`, …) from
//! opening a black console window on Windows.
//!
//! This is a GUI app with no console of its own, so Windows gives every console program it starts a
//! fresh one: opening the Samsung page ran the requirements check and flashed three or four
//! windows, one per tool. `CREATE_NO_WINDOW` stops that and changes nothing about the output the
//! program gives back. It does nothing on macOS and Linux. Sidecars started through
//! `tauri-plugin-shell` already get the flag; this is for `std` and `tokio` commands.

/// `CREATE_NO_WINDOW` from the Windows process-creation flags.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub(crate) trait NoWindow {
    /// Starts the program without a console window on Windows; a no-op elsewhere.
    fn no_window(&mut self) -> &mut Self;
}

impl NoWindow for std::process::Command {
    fn no_window(&mut self) -> &mut Self {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            self.creation_flags(CREATE_NO_WINDOW);
        }
        self
    }
}

impl NoWindow for tokio::process::Command {
    fn no_window(&mut self) -> &mut Self {
        #[cfg(windows)]
        self.creation_flags(CREATE_NO_WINDOW);
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hidden_command_still_runs_and_reports_its_output() {
        let mut cmd = if cfg!(windows) {
            let mut c = std::process::Command::new("cmd");
            c.args(["/C", "echo", "hidden"]);
            c
        } else {
            let mut c = std::process::Command::new("echo");
            c.arg("hidden");
            c
        };
        let out = cmd.no_window().output().unwrap();
        assert!(out.status.success());
        assert!(String::from_utf8_lossy(&out.stdout).contains("hidden"));
    }
}
