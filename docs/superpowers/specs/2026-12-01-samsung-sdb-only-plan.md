# Samsung — Drop The TizenBrew Commands, Talk To The TV Only Through sdb

Status: investigation and plan, not started (2026-12-01). Nothing is committed. Samsung only
(Android TV, LG, VIDAA are out of scope).

**Scope decision (2026-12-01, Boris): cleanup only.** TizenBrew causes no problem today. Only
Phase 1 below is wanted, plus deleting code with no caller. Phases 0 and 2–5 are shelved until a
real problem or a TV to test on turns up. `list`, `launch`, `kill`, `uninstall` and `debug` keep
their current commands.

Phase 1 delete list (callers checked 2026-12-01, none found): `cli_install` (private, never called),
the unsigned `tizen_install` with `tizen_push_file` and `extract_tizen_app_id`, `tizen_shell`,
`tizen_daemon_command` and `tizen_run_daemon_command`; in `sdb.service.ts` `install`, `shell`,
`tizenDaemonCommand`, and `installApp` becomes a clear "use the signed install" error like
`signAndInstall`. Each removed command comes out of all three places (handler, `build.rs`,
`permissions/adb-manager/default.toml`).

## What the investigation found

**1. The app does not use TizenBrew.** Nothing from TizenBrew is installed, called or shipped. The
word stands for three things in our repo:

| Where | What it really is |
|---|---|
| `samsung_tizen.rs` `tizen_list_apps` / `tizen_install` / `tizen_uninstall` / `tizen_launch` | shell commands `0 vd_applist`, `0 vd_appinstall`, `0 vd_appuninstall`, `0 was_execute`, which we copied from TizenBrew's list |
| `samsung_tizen.rs:229`, `:1132` and the progress step `Disconnecting from TizenBrew` (also `tizen-apps.component.ts:294`) | a workaround for "a TizenBrew reverse tunnel blocks the next connect" — in practice the TV's one-session limit |
| README line 42, AGENTS.md "TizenBrew-Compatible Commands" table | documentation |

**2. `vd_*` and `was_*` are Samsung's own commands, not TizenBrew's.** Samsung's Tizen CLI
(Tizen Studio 10.0, `tools/ide/lib-ncli/tizen-new-cli.jar`) ships one class per TV secure-protocol
version and picks it from what the TV reports (`TVSdbCmdSelector`, which reads `secure_protocol`,
`sdbd_plugin_version`, `platform_version` from `sdb capability`). Read from the class constants on
this machine:

| Protocol | applist | install | uninstall | launch | debug |
|---|---|---|---|---|---|
| SecureCmd 1.0 | `0 applist` | `0 vd_appinstall <id> <path>` | `0 vd_appuninstall <id>` | `0 execute <id>` | `0 debug <id>` |
| 2.0 | as 1.0 | as 1.0 | as 1.0 | `0 was_execute <id>` | as 1.0 |
| 2.1 | `0 vd_applist` | as 1.0 | as 1.0 | as 2.0 | as 1.0 |
| 3.0 | inherits | | | | |
| 4.0 | | | | `0 execute <id>` | `0 debug <id>` |
| 4.0 `_device` | `0 applist` | `0 appinstall <id> <path>` | `0 appuninstall <id>` | `0 execute <id>` | `0 debug <id>` |

(Blank = inherited from the version above; the exact inheritance chain was not traced.)
TizenBrew copies the older rows. So "replace TizenBrew with sdb and its tools" means: stop guessing
from a TizenBrew list, and send what Samsung's own tooling sends for the TV's protocol version.

**3. Today we guess, and we bypass sdb.** `samsung_tizen.rs` contains a hand-written ADB-protocol
client (`sdb_connect`, `adb_write_msg`, `tizen_run_shell`, `tizen_push_file`, about 200 lines) that
talks to port 26101 directly. It sends a fixed mix of the rows above: `vd_applist` with no fallback,
`vd_appinstall`, `execute` then `was_execute`, `vd_appuninstall` then `pkgcmd`, and eight `debug`
variants. `was_kill` and `0 execute 0 kill` are in **no** Samsung class I found — they are the
least official commands we send.

**4. The part users hit is already sdb.** The signed install (`tizen_install_signed`) uses the sdb
sidecar and `tizen install`; no TizenBrew command is in it. The unsigned `tizen_install`
(push + `vd_appinstall`) has no caller in the Samsung UI — only `SdbService.install()` and the
`DeviceProvider` bridge — so it is very likely dead. Confirm before deleting.

**5. What sdb 4.2.36 can do** (the sidecar and Studio's `sdb` are the same version): `connect`,
`disconnect`, `push`, `pull`, `shell`, `install`, `uninstall`, `capability`, `dlog`, `reverse`,
`forward`, `root`, `kill-server`. The `sdb` binary itself contains `shell:0 appinstall %s %s`,
`shell:0 appuninstall %s` and `shell:0 rmfile`, so its `install` / `uninstall` use the 4.0
`_device` row. There is **no** sdb subcommand for list apps, launch, kill or debug on a TV: those
are `sdb shell 0 <cmd>`.

**6. Honest limit of "only sdb".** On a retail TV every app operation is a `0 <cmd>` shell command,
and that is also what `sdb` and `tizen` send. We can route all of it through the `sdb` binary and
pick the commands by protocol version, but we cannot make `0 …` strings disappear.

**7. Two side wins.** `sdb capability` returns `duid`, `device_name`, `platform_version` and
`product_version`. That can replace the four-command DUID guessing (`read_duid`) and the
`cat /etc/info.ini` read behind the Info tab, which is the open work item "Fix Samsung Tizen Info
tab". And once every call goes through one `sdb` server, the raw-socket "read the DUID before
connecting" ordering trick goes away.

## Goal

Samsung talks to the TV only through the `sdb` sidecar (and `tizen` for signing/installing), with
the command set chosen by the TV's reported protocol version. No TizenBrew wording or commands in
code, UI or docs. Same features as today: list, install (signed), uninstall, launch, kill, debug /
Inspect, DUID, device info.

Non-goals: TizenBrew features (module loading, tunnels); changing the signed-install flow;
Tizen Studio download (own plan, 2026-11-26).

## Approaches

| | A. Keep raw sockets, fix the command table | B. Everything through the `sdb` binary (recommended) | C. B plus `sdb` services (`killapp:`, `runapp:`) |
|---|---|---|---|
| What | pick commands by capability, still our own protocol client | `sdb -s <serial> shell 0 <cmd>`, `sdb install`, `sdb uninstall`, `sdb capability`; delete the raw client | use sdb's protocol services instead of `0 …` shell |
| Matches "use only sdb" | no | yes | yes |
| Removes the one-session conflict | no | yes | yes |
| Risk | low | medium: one sdb server holds the TV's only session, so another tool (Studio, a second app) is locked out while connected | high: retail TVs likely block those services (not verified) |

B, in this order: install/uninstall → capability → shell commands → delete raw client.

## Plan

**Phase 0 — read-only probe on real TVs (needed first).** Per Samsung TV we own (record model year):
`sdb connect`, `sdb capability`, then `sdb shell 0 applist`, `0 vd_applist`, `0 execute <id>`,
`0 was_execute <id>`, `0 was_kill <id>`, `0 getduid`. Output is a table: capability values vs which
commands answered. Without it the command table is a guess. Launch and kill touch a TV app only.

**Phase 1 — text only, no behavior change.** Rename the progress step to "Releasing the TV's SDB
session" (Rust `emit!`, `InstallProgress`, `tizen-apps.component.ts`), fix the two Rust comments,
the README line, and AGENTS.md ("TizenBrew-Compatible Commands" becomes "TV secure-protocol commands",
with the table above). Delete the unsigned `tizen_install` path after confirming no caller.

**Phase 2 — protocol table.** New `tizen_capability(serial)` (sidecar `sdb capability`), a Rust
`SecureProtocol` struct holding the six commands of the table, selected from the capability
(`secure_protocol`, `sdbd_plugin_version`), cached per session. Unit tests on the selection, one
per row. Unknown version falls back to the union we send today.

**Phase 3 — route through sdb.** Replace `tizen_run_shell` with `sdb -s <serial> shell …` in
`list`, `launch`, `kill`, `debug`, `uninstall`, `get_app_version`. `uninstall` uses `sdb uninstall`
first. DUID and device info come from `capability`; `read_duid` and `tizen_get_device_info` lose their
fallbacks. Drop `was_kill` / `execute 0 kill` unless Phase 0 shows a TV needs them.

**Phase 4 — delete.** `sdb_connect`, `adb_*_msg`, `tizen_push_file`, `tizen_run_shell_for`,
`tizen_daemon_command` and `tizen_shell` (if unused after Phase 3), `extract_tizen_app_id`. Update
all three places for every removed or added command (handler, `build.rs`, `permissions/adb-manager/default.toml`);
`acl_tests` fails the build when they disagree. Update `sdb.service.ts`.

**Phase 5 — verify on hardware.** Each TV from Phase 0: list, signed install, launch, kill,
uninstall, Inspect, Info tab, DUID certificate match. Also: leaving the app must disconnect, so
Tizen Studio can reach the TV afterwards.

## Open questions

- Which Samsung TVs (model years) can we test on? Phase 0 and 5 need at least one old (2019-2021)
  and one new (2023+) set.
- Is a TV still held by sdb after the app exits acceptable? Proposed: `sdb disconnect` after every
  user action, as the signed install already does.

## Not checked

No TV was contacted. The table is read from Samsung's classes on this Mac, not observed on a device;
which version each of our TVs reports is unknown until Phase 0.
