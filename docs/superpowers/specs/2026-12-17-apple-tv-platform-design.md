# Apple TV Platform — Design

> **Changed later on 2026-12-17:** screen recording was removed at QA's request and replaced by
> **Collect logs** (Instruments' Logging template via `xctrace`, in the shared Collect logs dialog). The
> recording parts below are history; AGENTS.md has the current state.

Date: 2026-12-17. Status: draft for approval.

## Intent

QA tests FreeTV on Apple TV and today takes screenshots and opens or closes the app by hand (Xcode,
the remote). Apple TV becomes the sixth platform in QA Tool, with the same pages as the others, so a
tester can screenshot, record, launch and kill FreeTV builds from the tool.

Builds reach the TV through **TestFlight** only, so the tool does **not install** apps.

## Goals (v1)

- A sixth platform, **Apple TV**, on the home page, the rail and the platform chips.
- **Devices:** the Apple TVs this Mac has paired for development, with a status dot.
- **Apps:** the TV's user apps, FreeTV builds first, with **Launch · Kill · Remove**, the shared
  header and filter.
- **Toolbar:** **Screenshot**, **Record screen** (Start / Stop), **Open TestFlight**.
- **Info:** name, model, tvOS version and build, serial number, UDID; **Copy Info**.

## Non-goals (v1)

- Installing apps (TestFlight only; an outside tool cannot push a TestFlight build).
- Live logs (needs `cfgutil syslog`, i.e. a second pairing in Apple Configurator) — later.
- Network logs (a Charles proxy profile did not take effect on the unsupervised test TV) — later.
- Inspect, an on-screen remote, scanning the network, adding a TV by IP, Edit.
- Windows and Linux: `devicectl` exists only with Xcode on macOS.

## Anti-goals

- Requiring Apple Configurator, Python or any tool beyond Xcode.
- A screenshot that is too big to attach to Jira (the raw capture is ~29 MB).
- Starting a pairing or changing anything on the TV that QA did not click.

## Constraints (checked on a real TV)

Test TV: **gen4**, Apple TV 4K 3rd gen (`AppleTV18,1`, model A3593), tvOS 27.3 (24K312), on
Ethernet `192.168.50.130`. Xcode's `devicectl` 699.4. Checked 2026-12-17.

| What | Command | Result |
|---|---|---|
| Device list | `xcrun devicectl list devices -j <file>` | ✅ gen4 `paired`, `connected`, `transportType: localNetwork` |
| Details | `device info details -d <id> -j <file>` | ✅ name, `osVersionNumber`, `developerModeStatus`, `ddiServicesAvailable` |
| App list | `device info apps -d <id> --include-all-apps -j <file>` | ✅ 25 apps; `removable: true` gives the 5 user apps, including TestFlight builds, with `version` / `bundleVersion`. Without `--include-all-apps` only 2 apps come back |
| Launch | `device process launch -d <id> --terminate-existing <bundleId>` | ✅ ~0.5 s |
| Kill | `device info processes` → pid by app path → `device process terminate --pid` | ✅ gone after 2 s |
| Screenshot | `device capture screenshot -d <id> --destination <x>.png` | ✅ 3840×2160, <1 s. **First capture after pairing failed once** (`CoreDeviceError 25004`), every later one worked. The **pairing screen** in Settings captures all black; other screens are fine |
| Screen size | — | the TV outputs HDR10, so the PNG is **16-bit RGBA, ~29 MB**. `sips -s format jpeg -s formatOptions 90 -Z 1920` → **~0.2 MB** and legible |
| Recording | `device capture screenrecording -d <id> --destination <x>.mp4 --duration <s>` | ✅ `.mp4` only (`.mov` refused); a 6 s file is 4.8 MB. Stopping without `--duration` (signal) **not tried** |
| Remove | `device uninstall app -d <id> <bundleId>` | **not tried** (QA chose not to remove a build) |
| App icons | `cfgutil get-app-icon` | ❌ failed for every app. `devicectl device info appIcon` **not tried** |

Pairing: **Xcode** (Devices window / Device Hub → gen4 → Pair → code from the TV, then Developer Mode
on the TV). Apple Configurator's pairing is separate and `devicectl` does not see it. The TV only
advertises for pairing (`_remotepairing-manual-pairing._tcp`) while *Settings → Remotes and Devices →
Remote App and Devices* is open. `devicectl manage pair` exists; whether it can take the code in a
terminal is **not tried**, so v1 sends QA to Xcode.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. `xcrun devicectl` (chosen)** | Rust runs Xcode's CLI with `-j <file>` and parses the JSON, as the app runs adb today | Apple's own tool, nothing extra to install; Mac only |
| B. pymobiledevice3 | bundle a Python tool | cross-platform, but ships a Python runtime and breaks with tvOS updates |
| C. Apple's protocol in Rust | implement RemoteXPC ourselves | weeks of work, breaks with each tvOS release |

A was picked. Apple Configurator (`cfgutil`) was also tried: it gives the list, info and live syslog
but no screenshot, launch or kill, and needs its own pairing — so it is left for the later logs work.

## Design

### Host platform

The platform exists only on macOS. `PLATFORMS` gains `{id: 'apple-tv', name: 'Apple TV', logo:
'apple-tv.webp', route: '/apple-tv'}`; `AVAILABLE_PLATFORMS` drops it when `@tauri-apps/plugin-os`
`platform()` is not `macos` (it is synchronous). The route is likewise only registered on macOS. In
both QA Tool and Lite.

If `xcrun devicectl` is missing (no Xcode, or only Command Line Tools), the Devices page shows that
Xcode is required, with the App Store link, instead of a list.

### Rust: `plugins/apple_tv.rs`, commands on `adb-manager`

All through `xcrun devicectl … -j <temp file>` (JSON on stdout is not supported for every command),
temp file deleted on every exit path, each call capped (30 s; screenshot 15 s).

| Command | Does |
|---|---|
| `atv_list_devices` | `list devices`, keeps `hardwareProperties.deviceType == appleTV` and `reality == physical`; returns id (UDID), name, model, paired, state (`connected` / `unavailable` / …) |
| `atv_device_info` | `device info details`: name, marketing name, product type, tvOS version + build, serial, UDID, developer mode |
| `atv_list_apps` | `device info apps --include-all-apps`, keeps `removable`; bundle id, name, version, build, path |
| `atv_launch` | `process launch --terminate-existing` |
| `atv_kill` | finds the pid whose executable path is inside the app's path from `atv_list_apps`, then `process terminate` |
| `atv_uninstall` | `device uninstall app`, then the page checks the app is gone from the list |
| `atv_screenshot` | capture to a temp PNG (one retry on failure), convert to 1080p JPEG quality 90 into Downloads as `<name>_screenshot_<time>.jpg`, return the path |
| `atv_record_start` / `atv_record_stop` | start `screenrecording` to Downloads `<name>_recording_<time>.mp4` with a long `--duration` cap (10 min); stop sends SIGINT and waits for the file. **If SIGINT leaves no playable file, fall back to fixed durations (30 s / 1 / 2 min) in the UI** — the plan's first task finds out |

Each command goes in the three places (`generate_handler!`, `build.rs`, `permissions/adb-manager/default.toml`); `acl_tests` covers them.
Commands are Mac only: on other OSes they return an error (the UI never calls them there).

JPEG conversion: `sips` (built into macOS) or the `image` crate if already a dependency — builder's call.

### Angular: `src/app/apple-tv/`

Same shape as the Android Phone module (devices come from a tool, not from saved entries):

- `AppleTvStateService`: polls `atv_list_devices` every 5 s while the section is open; holds the
  selected device in memory only (no persisted selection, as on every platform).
- **Devices** page: `<app-manage-header>` with **Add new device** (opens the pairing steps) and no
  Scan; `<app-device-list>` rows from the poll, dots from the device state. No Edit or Delete.
- **Add new device**: a dialog with the Xcode pairing steps (TV: Settings → Remotes and Devices →
  Remote App and Devices; Mac: Xcode → device window → gen4 → Pair → code; TV: Developer Mode on),
  and a note that the list refreshes by itself.
- **Apps** page: `<app-device-picker>` until a device is open, then `<app-device-chip>`, the
  shared `<app-list-header>` and rows of Launch · Kill · Remove. FreeTV builds first
  (`isPriorityApp`), then by name. Icons: brand artwork via `app-brand-icons.ts` (FreeTV, Netflix,
  yes+ already exist); unmarked FreeTV gets the store icon, `.uat` the UAT icon (`appEnvironment`).
  Toolbar: **Screenshot**, **Record screen** (turns into **Stop** while recording), **Open TestFlight**
  (launches `com.apple.TestFlight`). Screenshot and recording show the saved path like Android TV.
- **Info** page: the Android TV info card layout with the fields above; **Copy Info** copies model
  and tvOS version.
- Empty states use `<app-empty-state>`; errors use `<app-error-card>`.

### Assets

`assets/platform-logos/apple-tv.webp`, 512 px, transparent, like the others. **Artwork to be supplied.**

### Docs

AGENTS.md gets an *Apple TV* section: the table above, the pairing steps, Mac-only, and what is not
yet tried.

## Left to the builder

- Exact JSON field paths in `devicectl` output (read them from a real run, as in the table).
- Poll interval and timeouts within the numbers above.
- Whether recording stops by signal or by fixed durations (first task decides).
- Copy for the pairing dialog, in the style of the Samsung requirements guide.

## Not tried on a real TV (must be checked during the build)

Remove; stopping a recording by signal; `devicectl manage pair` from a terminal; a second Apple TV;
an Apple TV that is asleep (state and errors).
