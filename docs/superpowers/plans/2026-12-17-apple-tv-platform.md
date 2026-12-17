# Apple TV Platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Apple TV as the sixth platform (Devices, Apps, Info, Screenshot, Record, Open TestFlight), driven by Xcode's `xcrun devicectl`, Mac only.

**Architecture:** A Rust module `plugins/apple_tv.rs` runs `xcrun devicectl … -j <temp>.json -q`, parses the JSON with pure, unit-tested parsers, and exposes `atv_*` commands on the `adb-manager` plugin. An Angular module `src/app/apple-tv/` mirrors the Android Phone module (devices come from a tool, not saved entries) and reuses the shared list, picker, header and button components.

**Tech Stack:** Rust (tokio process, serde_json), Angular 18.2 standalone + module, Karma/Jasmine via `TauriDesktop`, `@tauri-apps/plugin-os`.

**Spec:** `docs/superpowers/specs/2026-12-17-apple-tv-platform-design.md`

## Global Constraints

- macOS only: the platform, route and commands exist only when `platform() === 'macos'`; Rust commands return an error on other OSes.
- Only `xcrun devicectl`. No Apple Configurator, `cfgutil`, Python or new crates.
- Every Rust process call uses `.no_window()` and a timeout: 30 s, screenshot 15 s.
- Each new command in all three places: `generate_handler!` (samsung_tizen.rs), `build.rs` `adb-manager` list, `permissions/adb-manager/default.toml`. `acl_tests` must pass.
- Screenshot: 1080p JPEG quality 90 in Downloads, `<name>_screenshot_<YYYY-MM-DD_HH-MM-SS>.jpg`; one retry on capture failure.
- Recording: `.mp4` in Downloads, `<name>_recording_<YYYY-MM-DD_HH-MM-SS>.mp4`, cap 600 s.
- Device list poll: every 5 s while the section is open. No persisted selection.
- App list: `--include-all-apps`, keep `removable == true`; FreeTV first (`isPriorityApp`), then by name.
- Button labels, exactly: "Screenshot", "Record screen", "Stop", "Open TestFlight", "Launch", "Kill", "Remove", "Add new device".
- **No commits.** Boris commits himself. Every task ends at "tests pass", not at a commit.
- Work in a separate worktree off `main`: the current branch `feat/atv-remote-toolbar` holds unrelated uncommitted work.

## Review Focus

1. **Two apps share an executable name** (`FreeTV.app` for both prod and UAT): Kill must pick the pid by the app's full path, never by name — fixture test in Task 2.
2. **TV asleep or unpaired** (`state != connected`): Apps/Info show `<app-error-card>` with "gen4 isn't reachable. Wake the TV and try again.", never raw JSON — spec in Task 4.
3. **No Xcode** (`xcrun` missing or `devicectl` unknown): Devices page shows the Xcode-required card, no crash — Rust test on the error mapping in Task 3, page spec in Task 5.
4. **Device names with spaces or `’`** ("Boris’s Apple TV") in file names: sanitized — test in Task 3.
5. **Recording left running** when the page is left or the TV changes: stopped in `ngOnDestroy` and by the 600 s cap — spec in Task 6.

---

### Task 1: Settle recording stop (real TV, no code)

The spec leaves Start/Stop vs fixed durations open; this decides Task 3's recording commands.

- [ ] **Step 1:** With gen4 connected, start `xcrun devicectl device capture screenrecording -d gen4 --destination /tmp/r.mp4 --duration 600` in a shell, wait 8 s, send SIGINT (`kill -INT <pid>`).
- [ ] **Step 2:** Check `/tmp/r.mp4` exists and has a duration of ~8 s: `xcrun avconvert` is not needed — `mdls -name kMDItemDurationSeconds /tmp/r.mp4` after `mdimport /tmp/r.mp4`, or open it in QuickTime.
- [ ] **Step 3:** Record the outcome at the top of `apple_tv.rs` as a comment. **Playable** → Task 3 uses `atv_record_start` / `atv_record_stop`. **Not playable** → Task 3 uses one `atv_record(udid, name, seconds)` and Task 6 offers 30 s / 1 min / 2 min.

### Task 2: Rust parsers with captured fixtures

**Files:**
- Create: `src-tauri/src/plugins/apple_tv.rs`
- Create: `src-tauri/src/plugins/apple_tv_fixtures/{devices,details,apps,processes}.json`
- Modify: `src-tauri/src/plugins/mod.rs` (add `pub mod apple_tv;`)

**Interfaces:**
- Produces (all `#[derive(Serialize, Clone, Debug, PartialEq)]`, `#[serde(rename_all = "camelCase")]`):
  - `pub struct AtvDevice { udid: String, name: String, model: String, os_version: String, connected: bool }`
  - `pub struct AtvInfo { name: String, model: String, product_type: String, os_version: String, os_build: String, serial: String, udid: String, developer_mode: bool }`
  - `pub struct AtvApp { bundle_id: String, name: String, version: String, build: String, path: String }`
  - `fn parse_devices(json: &str) -> Result<Vec<AtvDevice>, Error>` — keeps `hardwareProperties.deviceType == "appleTV"` and `reality == "physical"`; `connected` = `connectionProperties.tunnelState == "connected"`.
  - `fn parse_info(json: &str) -> Result<AtvInfo, Error>`
  - `fn parse_apps(json: &str) -> Result<Vec<AtvApp>, Error>` — keeps `removable == true`.
  - `fn pid_for_app(processes_json: &str, app_path: &str) -> Option<u64>` — first process whose `executable` starts with `app_path`.

- [ ] **Step 1:** Capture fixtures from gen4: `xcrun devicectl list devices -j devices.json -q`, `device info details -d gen4 -j details.json`, `device info apps -d gen4 --include-all-apps -j apps.json`, `device info processes -d gen4 -j processes.json` (launch UAT FreeTV first so both `FreeTV.app` paths are present). Read the real field paths from them.
- [ ] **Step 2: Write the failing tests** in `apple_tv.rs` `#[cfg(test)] mod tests`, fixtures via `include_str!`:
  - `devices_keeps_only_apple_tvs`: result has one entry, `name == "gen4"`, `model == "AppleTV18,1"`, `os_version == "27.3"`, `connected == true`; no iPhone, no simulator.
  - `info_reads_gen4`: `os_version == "27.3"`, `os_build == "24K312"`, `serial == "D60RXG7NHR"`, `developer_mode == true`.
  - `apps_keeps_removable_only`: 5 apps; contains `tv.freetv.ios` `version "9.3.0"` and `tv.freetv.ios.uat` `version "9.9.2"`, `build "91"`; no `com.apple.TVSettings`.
  - `pid_matches_full_path_not_name`: with both FreeTV builds running, `pid_for_app(fixture, <UAT path>)` returns UAT's pid and differs from prod's.
  - `bad_json_is_an_error`: `parse_devices("{")` is `Err`.
- [ ] **Step 3:** Run `cargo test -p qa-tool apple_tv` → FAIL (functions missing).
- [ ] **Step 4:** Implement the four parsers with `serde_json::Value`.
- [ ] **Step 5:** Run `cargo test -p qa-tool apple_tv` → PASS.

### Task 3: Rust commands and registration

**Files:**
- Modify: `src-tauri/src/plugins/apple_tv.rs`
- Modify: `src-tauri/src/plugins/samsung_tizen.rs` (`generate_handler!`), `src-tauri/build.rs`, `src-tauri/permissions/adb-manager/default.toml`

**Interfaces:**
- Consumes: Task 2 parsers and types.
- Produces (`#[tauri::command]`, all `Result<_, Error>`):
  - `atv_list_devices() -> Vec<AtvDevice>`
  - `atv_device_info(udid: String) -> AtvInfo`
  - `atv_list_apps(udid: String) -> Vec<AtvApp>`
  - `atv_launch(udid: String, bundle_id: String) -> ()` (`process launch --terminate-existing`)
  - `atv_kill(udid: String, app_path: String) -> ()` (no pid → Ok, nothing running)
  - `atv_uninstall(udid: String, bundle_id: String) -> ()` (`device uninstall app`)
  - `atv_screenshot(udid: String, name: String) -> String` (saved path)
  - Per Task 1: `atv_record_start(udid: String, name: String) -> String` + `atv_record_stop(udid: String) -> String`, or `atv_record(udid: String, name: String, seconds: u32) -> String`
  - helpers: `fn capture_name(device: &str, kind: &str, ext: &str, at: &str) -> String`, `async fn devicectl(args: &[&str], timeout: Duration) -> Result<String, Error>` (returns the JSON file's contents)

- [ ] **Step 1: Failing tests:**
  - `capture_name_sanitizes`: `capture_name("Boris’s Apple TV", "screenshot", "jpg", "2026-12-17_17-46-04") == "Boris_s_Apple_TV_screenshot_2026-12-17_17-46-04.jpg"` (anything outside `[A-Za-z0-9_-]` → `_`).
  - `missing_xcode_message`: `xcode_error("xcrun: error: unable to find utility \"devicectl\"")` → message contains "Xcode".
  - `acl_tests` (existing) — fails until all three lists carry the new commands.
- [ ] **Step 2:** `cargo test -p qa-tool apple_tv acl_tests` → FAIL.
- [ ] **Step 3:** Implement. `devicectl`: `tokio::process::Command::new("xcrun")` + `devicectl` + args + `-j <temp_dir>/qa-atv-<uuid>.json -q`, `.no_window()`, `tokio::time::timeout`; non-zero exit → `Error` with stderr's `ERROR:` line; temp file removed on every path. `atv_screenshot`: capture to a temp PNG, retry once, then `sips -s format jpeg -s formatOptions 90 -Z 1920 <png> --out <Downloads>/<capture_name>` (Downloads via `app.path().download_dir()`). Recording children live in a `static RECORDINGS: Mutex<HashMap<String, Child>>`. On non-macOS each command returns `Error::new("Apple TV needs a Mac with Xcode")`.
- [ ] **Step 4:** `cargo test -p qa-tool apple_tv acl_tests` → PASS.
- [ ] **Step 5:** Add `#[ignore] live_apple_tv` (needs env `ATV_DEVICE`): list → info → apps → screenshot exists and is < 1 MB. Run `ATV_DEVICE=gen4 cargo test -p qa-tool live_apple_tv -- --ignored --nocapture` → PASS.

### Task 4: Angular service and state

**Files:**
- Create: `src/app/apple-tv/apple-tv.service.ts`, `apple-tv-state.service.ts`, `apple-tv-state.service.spec.ts`

**Interfaces:**
- Consumes: Task 3 commands.
- Produces:
  - `AppleTvService extends BackendClient` (`'adb-manager'`): `listDevices(): Promise<AtvDevice[]>`, `info(udid)`, `apps(udid): Promise<AtvApp[]>`, `launch(udid, bundleId)`, `kill(udid, appPath)`, `uninstall(udid, bundleId)`, `screenshot(udid, name): Promise<string>`, recording methods per Task 1. TS interfaces `AtvDevice`, `AtvInfo`, `AtvApp` mirror Task 2 in camelCase.
  - `AppleTvStateService`: `devices$: BehaviorSubject<AtvDevice[] | null>`, `error$: BehaviorSubject<string | null>`, `selected$: BehaviorSubject<AtvDevice | null>`, `start()`, `stop()`, `select(udid: string | null)`.

- [ ] **Step 1: Failing spec** (fake `AppleTvService`, `fakeAsync`):
  - `polls every 5 s while started` — 3 calls after `tick(10000)`, none after `stop()`.
  - `keeps the selected device fresh` — selecting `gen4`, then a poll with `connected: false`, makes `selected$.value.connected === false`.
  - `drops the selection when the TV is no longer paired`.
  - `reports a missing Xcode` — `listDevices` rejects with the Xcode message → `error$` carries it, `devices$` stays `null`.
- [ ] **Step 2:** `npm run ng -- test --browsers=TauriDesktop --watch=false --include='**/apple-tv-state.service.spec.ts'` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.

### Task 5: Platform entry, shell, Manage page, pairing dialog

**Files:**
- Modify: `src/app/shared/platforms.ts`, `src/app/app-routing.module.ts`
- Create: `src/app/shared/platforms.spec.ts`, `src/assets/platform-logos/apple-tv.webp` (placeholder until Boris supplies artwork)
- Create: `src/app/apple-tv/apple-tv.module.ts`, `apple-tv.component.{ts,html}` (shell: rail + Apps / Info / Manage pills, as `android-tv.component.html`), `devices/atv-devices.component.*`, `pair-dialog/atv-pair-dialog.component.*`
- Modify: `src/app/shared/components/device-list/device-list.component.html` — render each hover button only when its output is bound (`edit.observed`, `check.observed`, `disconnect.observed`, `remove.observed`)

**Interfaces:**
- Produces: `PlatformId` gains `'apple-tv'`; `export function availablePlatforms(os: string, minimal: boolean): PlatformInfo[]`; `AVAILABLE_PLATFORMS = availablePlatforms(platform(), AppConfig.minimal)`.

- [ ] **Step 1: Failing spec** `platforms.spec.ts`: `availablePlatforms('macos', false)` has 6 ids ending in `'apple-tv'`; `('windows', false)` and `('linux', false)` have no `'apple-tv'`; `('macos', true)` has `'apple-tv'` and no `'android-phone'`.
- [ ] **Step 2:** Run it → FAIL. Implement → PASS.
- [ ] **Step 3:** Check every current `<app-device-list>` user binds all four outputs (`grep -rn "app-device-list" src/app --include=*.html`) so the hover-button change hides nothing on Android TV, Samsung or LG.
- [ ] **Step 4:** Manage page: `<app-manage-header title="Apple TV devices" [subtitle]="N paired with this Mac">` with only **Add new device**; `<app-device-list>` with `ListedDevice {name, ip: '<model> · tvOS <os>', port: 0}` and `statuses` keyed `serialOf()` → `connected`/`failed`; row click selects and goes to `../apps`. `shortcut: ListedDevice needs ip/port; Apple TVs have a UDID, so ip carries the model line — replace with a key field if a third tool-driven platform appears.` On `error$` show `<app-error-card title="Xcode is required">` with the App Store link (`appExternalLink`).
- [ ] **Step 5:** Pair dialog: the four steps from the spec, a spinner "Waiting for the TV to show up…", closes itself when a new UDID appears in `devices$`.
- [ ] **Step 6:** `npm run ng -- test --browsers=TauriDesktop --watch=false` → all PASS.

### Task 6: Apps page

**Files:**
- Create: `src/app/apple-tv/apps/atv-apps.component.{ts,html,scss}`, `atv-app-rows.ts`, `atv-app-rows.spec.ts`, `atv-apps.component.spec.ts`

**Interfaces:**
- Consumes: Tasks 4 and 5.
- Produces: `interface AtvAppRow extends AtvApp { icon: string | null }`; `function atvAppRows(apps: AtvApp[]): AtvAppRow[]`.

- [ ] **Step 1: Failing spec** `atv-app-rows.spec.ts`: given Netflix, UAT FreeTV, yes+, FreeTV → order FreeTV, UAT FreeTV, Netflix, yes+; FreeTV's icon is `environmentIcon('android-tv', 'tv.freetv.ios', 'FreeTV')`'s store icon, UAT's is the UAT icon; Netflix gets `brandIcon(...)`.
- [ ] **Step 2: Failing spec** `atv-apps.component.spec.ts`: Record screen turns into Stop while recording; `ngOnDestroy` while recording calls the stop method; a selected device with `connected: false` shows the error card text "gen4 isn't reachable. Wake the TV and try again."; Open TestFlight calls `launch(udid, 'com.apple.TestFlight')`.
- [ ] **Step 3:** Run both specs → FAIL. Implement: picker until a device is open (`<app-device-picker kicker="Apple TV" icon="bi-tv" [emptyLink]="['../devices']">`), `<app-device-chip>`, toolbar (Screenshot, Record screen / Stop, Open TestFlight), `<app-list-header kicker="Apple TV">`, rows with Launch · Kill · Remove in `.app-action` styles. Screenshot and recording show the path in `MessageDialogComponent` like Android TV. Remove asks for confirmation, then reloads and checks the app is gone; if still there: "Couldn't remove <app>. Delete it on the TV: hold it on the home screen → Delete."
- [ ] **Step 4:** Run both specs → PASS.

### Task 7: Info page, docs, real-TV run

**Files:**
- Create: `src/app/apple-tv/info/atv-info.component.*` (reuse the Android TV info stylesheet)
- Modify: `AGENTS.md` (new *Apple TV* section; Route Structure; Platform Status; Home Page And Platform Rail order)

- [ ] **Step 1:** Info cards: Device name, **Model** and **tvOS version** highlighted (`27.3 (24K312)`), Serial number, UDID. Copy Info copies `Model:` and `tvOS Version:` only.
- [ ] **Step 2:** AGENTS.md section: the spec's Constraints table, pairing steps, Mac only, what is not tried (Remove, `devicectl manage pair`, a second TV, an asleep TV).
- [ ] **Step 3:** Free port 4281 (`lsof -i :4281`), `npm run start`, and on gen4: home shows Apple TV; Manage lists gen4 green; Apps lists 5 apps FreeTV first; Launch and Kill UAT FreeTV; Screenshot saves a JPEG < 1 MB in Downloads; Record 10 s gives a playable `.mp4`; Open TestFlight opens it on the TV; Info shows tvOS 27.3. Remove stays untested unless Boris agrees to delete a build.
- [ ] **Step 4:** `cargo test -p qa-tool` and `npm run ng -- test --browsers=TauriDesktop --watch=false` → all PASS.
