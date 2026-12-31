# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, Cursor, …) and developers working in this
repository. This is the single agent-instructions file — there is no `CLAUDE.md`; keep everything here.

---

# Chat Names

A chat that works on a pull request is named after it: **`PR #<number> – <PR title>`**, the title
without its `fix:` / `feat:` / `docs:` prefix — e.g. `PR #85 – Samsung Inspect no longer restarts an app
already in debug mode`. Shorten it if it is long, but keep it recognisable.

- The PR number is known only after `gh pr create`, so until then use a working title ending in
  `(PR pending)`, and **rename the chat right after the PR is opened**, without being asked.
- A chat that starts on an existing PR (a fix to it, a review) gets that PR's name at the start.
- A chat with no PR (a question, an investigation) keeps a plain descriptive title.
- If a chat ends up covering a different PR, rename it to match; do not leave a stale number.
- The PR title and the chat name are always in English, even when the conversation itself is in Hebrew.

---

# QA Tool

A unified **Tauri 2** (Rust backend) + **Angular 18.2** desktop application for managing apps across Samsung Tizen, Android TV, LG WebOS and VIDAA smart TVs. Requires Node 20+ and Rust 1.92+.

---

## Commands

```bash
# First-time setup — downloads ADB and SDB binaries into src-tauri/binaries/
npm run setup           # macOS/Linux
npm run setup:win       # Windows (PowerShell)

# Development
npm run start           # Tauri dev server with Angular hot-reload (port 4281)
npm run build           # Production build (version = last merge's 1.BUILD — see Versioning)

# Angular CLI — use npm run ng, NOT npx ng (wrapper sets required Tauri env vars)
npm run ng -- generate component foo
npm run ng -- test --browsers=TauriDesktop                            # unit tests (Karma + Jasmine)
npm run ng -- test --browsers=TauriDesktop --include='**/foo.spec.ts' # single spec file

# Rust tests
cargo test -p qa-tool
```

Karma does not use Chrome — `scripts/karma-tauri-launcher.js` registers `TauriDesktop` and
`TauriAndroid` launchers that run the specs inside a real Tauri window (so `invoke()` works).
`--browsers=Tauri` is not a launcher name and fails with "it is not registered". `autoWatch` is on and
`singleRun` is false by default; add `--watch=false` for one-shot runs.

**macOS `.dmg` locally: use `npm run build:dmg`**, not `npm run build`. The bundler's `bundle_dmg.sh`
drives Finder with AppleScript to lay out the window; that step is flaky when the build is not run
from a foreground GUI session (it died on 2026-12-11 with Tauri hiding the script's error, and left
its `/Volumes/dmg.*` image mounted — `hdiutil detach` it before retrying). With `CI` set the bundler
passes `--skip-jenkins`, which skips that step (the same as CI's builds); the `.dmg` is then the
same minus the icon layout. The `.app` is built before the dmg step either way.

**Build outputs** land in the *workspace* target dir at the repo root (`Cargo.toml` declares a
workspace whose only member is `src-tauri`), **not** `src-tauri/target/`:
- macOS: `target/release/bundle/dmg/QA Tool_<version>_aarch64.dmg`
- Windows: `target/release/bundle/msi/*.msi`, `.../nsis/*.exe`
- Linux: `target/release/bundle/deb/*.deb`, `.../rpm/*.rpm`, `.../appimage/*.AppImage`

---

## Versioning & Build Number

**The version is the build number: `1.BUILD`.** Every merge to main raises the build counter, and
the version follows it, so there is one number and nothing to edit by hand. The app shows `1.36`;
`package.json`, the installers and release tags carry `1.36.0`.

The Windows installer (MSI) takes `X.Y.Z` only with X and Y ≤ 255, so the counter sits in Y and
rolls over (`scripts/version-for.js`, which self-checks when run: `node scripts/version-for.js`):

```
major = 1 + floor(build / 256),  minor = build % 256,  version = major.minor.0
```

| build | version | shown |
|---|---|---|
| 36 | `1.36.0` | `1.36` |
| 255 | `1.255.0` | `1.255` |
| 256 | `2.0.0` | `2.0` |
| 300 | `2.44.0` | `2.44` |

| File | Role |
|------|------|
| `scripts/version-for.js` | `versionFor(build)` — the formula above |
| `scripts/build-info.js` | Generator. `--bump` raises the counter (`--force`: always) **and** writes `versionFor(build)` into `package.json` and `package-lock.json` |
| `src/build-info.json` | Generated **and committed** — counter, version, commit, branch, timestamp |
| `src/app/core/build-info.ts` | Typed accessor: `BUILD_INFO`, `APP_VERSION` (`"1.36"`) |

`src-tauri/tauri.conf.json` reads the version from `package.json` (`"version": "../package.json"`),
so bundle filenames (`QA Tool_1.36.0_…`) and `release.yml`'s file names follow without wiring.
`Cargo.toml`'s version is internal and stays.

Wiring: **`.github/workflows/build-number.yml` owns the counter.** On every push to `main` it runs
`build-info.js --bump --force` and commits `build-info.json`, `package.json` and
`package-lock.json` as `chore: build N — v1.N.0 [skip ci]`, so the number counts merged PRs. The
bump lives there rather than in each PR branch because two open PRs both touch the same line and
conflict on the second merge, and bumping at PR time would count PRs opened rather than shipped.

Merges landing together queue (`concurrency: build-number`) instead of racing for the counter —
on 2026-11-09 two merges raced and one bump was lost. GitHub keeps one *pending* run per group, so
a third merge inside one run replaces the second's queued run and the counter rises by 2 for 3
merges. Every build still gets a unique, higher version; that is accepted.

`prebuild` and `prestart` both run `build-info.js` without `--bump`: they refresh the commit,
branch and timestamp for the build at hand but leave the counter and `package.json` to CI, so a
local `npm run build` reports the same version as the artifact CI would produce from that commit.

No push loop: a push made with `GITHUB_TOKEN` does not trigger workflows, and the commit is
additionally tagged `[skip ci]`.

Because only a merge moves the version, a build from a branch or with uncommitted changes carries
the version of the last merge. `APP_VERSION` says so instead of passing for that build:
`1.36+ · feat/foo a1b2c3d, modified` (`versionLabel`, from the `branch` and `dirty` fields
`build-info.js` records). `HEAD` — a detached checkout, as CI's tag builds are — counts as main.

**Releases stay manual.** Publish one when wanted, tagged `v<package.json version>` at that commit
(`v1.36.0`). There is **no update prompt**: `UpdateService` (`core/services/update.service.ts`) can
fetch the latest release and compare semver, but nothing calls it — wiring it up is separate work.

`APP_VERSION` is displayed in the platform-selector footer, and the LG sidebar.

### Update Notice

The platform-selector footer tells QA when a newer release exists: `v1.37.0 is available ·
Download · Not now`. `UpdateService.availableUpdate()` asks
`api.github.com/repos/boris-sionov/qa-tool/releases/latest` once per app start (GitHub allows 60
unauthenticated requests an hour) and compares its tag (`v1.N.0`) with `BUILD_INFO.version` as
semver (`updateToOffer`, specced in `update.service.spec.ts`).

- **Download** opens the release page in the system browser (`appExternalLink`).
- **Not now** stores that version in `localStorage` `smartTvQaTool:ignoreVersionUntil`; the notice
  stays away until a later release.
- Branch and modified builds skip the check (`isReleaseBuild`): their number is the last merge's,
  so they would be told to "update" to what they already contain.
- A failed fetch — offline, rate-limited, no release yet — shows nothing.
- `releases/latest` skips drafts and pre-releases, so publishing the release is what makes it offered.

## QA Tool Lite (the minimal build)

`npm run build:minimal` / `npm run start:minimal` (`scripts/run-minimal.js`) build and run **QA Tool
Lite**. Two switches, both set by that script and by CI:
- `QA_TOOL_MINIMAL=1` — `scripts/ng-wrapper.js` uses the Angular `minimal` configuration
  (`environment.minimal.ts`, `AppConfig.minimal = true`, `appName = 'QA Tool Lite'`);
- `TAURI_CONFIG` — `scripts/minimal-config.js` gives the app its name, window title and its own
  `identifier` (`com.smarttv.qa-tool.lite`), so it installs next to QA Tool and keeps its own saved
  devices, logs and app data. On Linux the package and binary are `qa-tool-lite`.

What Lite hides: Android TV *Install from library*, Samsung and LG *From Confluence*, the Samsung
*Remote*, the VIDAA FreeTV preset picker, the app rows' **Logs** button (Android TV, LG, Samsung; Android TV's
*Collect logs* stays), and **Android Phone** and **Apple TV** entirely (chips, home tile, route).
**Nothing of FreeTV is in Lite** (names, addresses, icons, badges). Three swaps do it:
- `src/app/shared/brand.ts` holds everything that names FreeTV; Lite builds `brand.lite.ts` instead
  (`angular.json` `fileReplacements`). New FreeTV data goes there, with an empty twin.
- `*.component.lite.ts` stubs stand in for the library, Firebase and Confluence dialogs, and
  `optional-routes.lite.ts` leaves Android Phone and Apple TV out. Lite ships no `freetv-*` assets
  and no source maps. With no `DEVTOOLS_PORTS`, VIDAA has no Inspect.
- Rust: the `lite` cargo feature (`run-minimal.js`, `release.yml`) drops Confluence, Firebase, the
  APK library commands and the FreeTV app names.

`node scripts/check-lite.js` fails when a Lite `dist/` still holds any of it; CI runs it.

LG lists developer apps only in every build, so no TV ever shows a pairing prompt. The Rust
commands stay compiled in; only the UI is gated.

`release.yml` builds both variants for every target (`variant: full | minimal` in the matrix).
Lite installers are named `QA-Tool-Lite_<version>_<platform>`; for a manual run they are the
`<target>-minimal-package` artifacts.

**Before testing from source, make sure port 4281 is free** (`lsof -i :4281`): a leftover `ng serve`
from an earlier run keeps serving its old variant, and the new run silently shows that instead.

## Windows Installer (what setup puts on the PC)

`tauri.windows.conf.json` (merged over `tauri.conf.json` on Windows) installs per machine into
`Program Files` (64-bit, with an uninstaller) and runs `installer-hooks.nsh` after copying:

| Step | What | Why |
|---|---|---|
| Visual C++ 2013 **x86 and x64** | `vcredist_x86.exe`, `vcredist_x64.exe`, bundled (`scripts/download-vcredist.ps1`, run by `npm run setup:win` and CI; Microsoft-signature checked) | Samsung's Device Manager is a **32-bit** program and needs the x86 runtime in `SysWOW64`. The x64 one does not help (Device Manager died with "MSVCR120.dll was not found" while it was installed) |
| Firewall | `netsh` rules for `qa-tool.exe`, `adb.exe`, `sdb.exe`, local subnet only; removed on uninstall | No "allow this app?" prompt mid-work |
| Android | `AdbWinApi.dll`, `AdbWinUsbApi.dll` bundled next to `adb.exe` | adb fails to start without them |

### Samsung's tools are installed by hand

**The setup installs nothing of Samsung's, and neither does the app.** Samsung's licence forbids
redistributing the SDK, and every automatic route runs an unsigned program Samsung ships, which
Windows Smart App Control blocks on and off (see below). So QA installs Tizen Studio themselves, from
Samsung's own installer, into `C:\tizen-studio` (`~/tizen-studio` on a Mac), and the Samsung →
Requirements dialog checks it and shows the steps for whatever is missing. (An earlier version
downloaded Samsung's packages in the setup and had an "Install it for me" button; both were removed on
2026-12-01. They are in git history: `scripts/install-samsung-tools.ps1`, `tizen_install_studio`.
`tizen_install_studio` is still compiled in and registered, but no UI calls it.)

What to install, checked on Windows 11 on 2026-12-01 with Samsung's **Baseline** installer into
`C:\tizen-studio` (1.9 GB): Tizen CLI 2.5.25, its Java (1.8.0_242), Device Manager, Certificate
Manager and `sdb` all present; `tizen package -t wgt` loads. The lighter alternative is the CLI
installer (`web-cli_Tizen_Studio_6.1_windows-64.exe --accept-license C:\tizen-studio`, 282 MB, 422 MB
on disk), which does not include Certificate Manager. Samsung's installer refuses a destination that
already holds an install ("Invalid the destination directory"). The path must have **no spaces**:
`tizen.bat` leaves its classpath unquoted and fails with "The system cannot find the file C:\Program."
Nothing in `Program Files` can be the Tizen folder for that reason.

Not installed by either installer and not needed to sign: Samsung's Certificate Extension (it only
*creates* Samsung certificates; importing a profile works without it). `profiles.xml` is empty on a
fresh install — the team's `author.p12` / `distributor.p12` profile has to be imported (Certificate
Manager or `tizen security-profiles add`).
**The Samsung GUI tools are started through the studio's `jdk\bin\javaw.exe`, not their `.exe`**
(`open_studio_java_tool`, `samsung_tizen.rs`). Their native launchers are unsigned, and Windows Smart
App Control blocks unsigned programs it has no reputation for ("An Application Control policy has
blocked this file", Code Integrity events 3077/3033) — it blocked Certificate Manager's `eclipse.exe`
an hour after letting the same file run. `certificate-manager.exe` is an installer stub that starts
nothing. `javaw.exe` is signed and is what the launchers run anyway. Two details: Certificate Manager's
`eclipse.ini` passes `--add-modules=ALL-SYSTEM`, which the studio's Java 8 rejects (JVM never starts), so
the app starts the Equinox launcher jar itself without it; and Device Manager's classpath is
`device-ui-3.0.jar;..\..\..\ide\plugins\*` from its `bin` folder.

Smart App Control's verdict on an unsigned file is **not stable**: on 2026-11-29 the bundled
`sdb.exe` (4.2.25, hash `CAB3664F…`) ran at 18:13 and was blocked at 18:51, and Tizen Studio's own
`tools\sdb.exe` (a different 4.2.25 build) was blocked while the bundled one ran. On 2026-12-01, with
Smart App Control still enforcing, both ran. The same flip hit a freshly compiled Rust test
executable (`qa_tool-….exe`, os error 4551), passed on a plain re-run, and was blocked again when run
directly.

**So QA Tool starts no `sdb.exe` at all — that is the fix, not a workaround.** The signed install
pushes the package and runs `vd_appinstall` over the app's own SDB connection (see "Signed WGT
Install Flow"), the requirements dialog no longer checks either `sdb`, and `grep sidecar("sdb")` /
`tools\sdb` in `src-tauri/src` finds nothing. The `sdb` sidecar is still *bundled* (`externalBin`
needs the file at build time) but never started; an unstarted file cannot be blocked. What still
needs `sdb.exe` is Samsung's own Device Manager, which runs it internally — it opens, and shows no
TVs while Windows blocks it; QA Tool does not need it for anything. The one unsigned program that
does run is `qa-tool.exe` itself; it has run on every PC so far, and code-signing it is the only fix
if Windows ever blocks it.

A runtime test with every `sdb.exe` moved away was planned and **could not be completed**: Windows
blocked the freshly built test executable first. The static check (no code starts it) stands.

## Logs

`~/Library/Logs/com.smarttv.qa-tool/QA Tool.log` (macOS), via `tauri_plugin_log`. The folder is the
Tauri `identifier`, the file name the `productName`; builds from before the rename wrote
`Smart TV QA Tool.log` in the same folder.

**`console.log` does not reach it.** A release build opens no devtools, so a frontend line logged
that way is gone. To put one in the file, call the plugin's `info`/`warn` directly — `installLog`
(webOS, `app-manager.service.ts`) and `tizenLog` (`tizen-apps.component.ts`) both do, alongside the
console call. The plugin's `attachConsole()` is not the way: it pipes the Rust log *into* the
webview console, the opposite direction.

Start here when the UI reports something the backend log does not explain.

Do **not** confuse this with `src/release.json` (`{version: ""}`), a fork leftover consumed only by
`src/main.ts` to gate Sentry: empty version ⇒ Sentry disabled and release reported as `local`. Leave
it empty for local builds.

---

## Architecture

### Two Parallel Architectures (Important)

The codebase is mid-migration. **Android TV and Tizen** use the new `DeviceProvider` abstraction.
**LG WebOS** still uses the original SSH-based architecture it started with and is NOT wired into `DeviceProviderFactory`.

```
Angular UI
    │
    ├── DeviceProviderFactory.get(platform)   ← android-tv, tizen only
    │       ├── AdbService   → invoke('plugin:adb-manager|adb_*')   → Rust → ADB sidecar binary
    │       └── SdbService   → invoke('plugin:adb-manager|tizen_*') → Rust → SDB/tizen CLI
    │
    └── LG WebOS (old arch, NOT in factory)
            ├── DeviceManager    ← SSH device store + key management
            ├── SessionManager   ← SSH connection pool (r2d2 + libssh-rs)
            ├── RemoteCommandService / RemoteLunaService / RemoteFileService
            └── Rust plugins: remote-command, remote-file, dev-mode
```

`DeviceProviderFactory.get()` **throws** for `webos` — check `supports(platform)` first in any
code path that may see all three platforms.

### Rust Plugin Registration (`src-tauri/src/lib.rs`)

| Registered name | Module | Serves |
|-----------------|--------|--------|
| `device-manager` | `plugins/device.rs` | LG device store |
| `remote-command` | `plugins/cmd.rs` | LG SSH exec / Luna |
| `remote-file` | `plugins/file.rs` | LG SFTP |
| `dev-mode` | `plugins/devmode.rs` | LG dev-mode token |
| `local-file` | `plugins/local_file.rs` | Host filesystem |
| `adb-manager` | `plugins/samsung_tizen.rs` | **Both** Android TV ADB *and* Tizen SDB |
| `vidaa` | `plugins/vidaa.rs` | VIDAA DevKit relay session |

**Key insight:** `plugins/adb.rs`, `apk_library.rs` and `confluence.rs` are helper modules whose
commands are registered by `samsung_tizen.rs`, not separate plugins. Every ADB, Tizen, APK-library
and Confluence call from Angular goes through `invoke('plugin:adb-manager|...')`.

### Adding a Tauri Command — Three Places, Not One

A new command has to be listed in **all three** of:

1. `tauri::generate_handler![…]` in the plugin's `build()` — otherwise it does not exist.
2. `InlinedPlugin::new().commands([…])` in `src-tauri/build.rs` — this is what generates the
   `allow-<kebab-name>` permission.
3. `src-tauri/permissions/<plugin>/default.toml` — otherwise every call fails at runtime with
   `Command plugin:<name>|<command> not allowed by ACL`.

Miss 2 or 3 and it compiles, ships, and fails only when called — invisible behind any `catch`.
`tizen_read_wgt_info` shipped that way and made the Tizen environment badge look broken for two
releases. `acl_tests` in `samsung_tizen.rs` now parses the three lists and fails the build when
they disagree.

The Cargo package and the binary are both `qa-tool` (library `qa_tool`) — the
product name `QA Tool` comes from `tauri.conf.json`. On Linux `tauri.linux.conf.json` overrides it to
`qa-tool`, which names the package, the bundle files and the installed binary (`/usr/bin/qa-tool`).

### Starting Console Tools On Windows — Use `.no_window()`

The app is a GUI process with no console, so every console program it starts on Windows
(`tizen.bat`, `sdb.exe`, `java.exe`, `arp`, `ipconfig`) opens its own black window unless told
not to. Entering Samsung ran the requirements check — three or four tools — and flashed that many
windows (reported 2026-11-29). Any `std::process::Command` or `tokio::process::Command` a plugin
starts takes `.no_window()` (`plugins/no_window.rs`, `CREATE_NO_WINDOW`; a no-op elsewhere). Sidecars
started through `tauri-plugin-shell` (`app.shell().sidecar(…)`) already get the flag. GUI programs
the app opens on purpose (Tizen Studio's Certificate Manager, scrcpy) are left alone.

### Legacy Names That Hold User Data

The app was called **Smart TV QA Tool** until it gained Android phones; the repo was
`boris-sionov/smart-tv-qa-tool`. The user-visible name changed, but these identifiers did not,
because each one is where an installed copy keeps its data. Renaming any of them without a
migration loses that data silently on the next install:

| Identifier | Where | Renaming it would lose |
|---|---|---|
| `com.smarttv.qa-tool` | Tauri `identifier` (`tauri.conf.json`) | the app data dir, the log folder, and the WebView's `localStorage` — every saved Tizen / Android TV device, the Tizen cert profile and Studio path, the APK library location |
| `com.smarttv.qa-tool` | keychain service (`confluence.rs`) | the Confluence token; QA would have to paste it again |
| `smart-tv-qa-*` | `localStorage` keys (Tizen state, LG apps scope) | the values under those keys |
| `smartTvQaTool:ignoreVersionUntil` | `localStorage` (`update.service.ts`) | a dismissed update prompt |
| `SmartTVQATool` | Samsung remote client name (`samsung_tizen.rs`) | the TV's pairing token; every TV would ask to allow the remote again |
| `smart-tv-qa-tool`, `webos-dev-manager` | Linux `provides` / `conflicts` / `replaces` / `obsoletes` (`tauri.conf.json`) | nothing — kept on purpose so the `qa-tool` package replaces the older ones |

Keep them as they are.

### Home Page And Platform Rail

`shared/platforms.ts` lists the six platforms (name, logo, route); Lite drops Android Phone and Apple TV, and only a Mac
shows Apple TV (`availablePlatforms(os, minimal)`; its route exists only on a Mac too). The app has
one accent colour (`#5B9FF5`) — platforms are told apart by their logos, not by colour.
`PlatformRailComponent` is the column of their logos (`assets/platform-logos/*.webp`, 512 px,
transparent), used by the home page and beside every platform shell (Android TV, LG, Samsung,
VIDAA, Android Phone). A Home tile heads the rail (it opens `/`); a shell passes `active` and `compact` (smaller tiles).

The home page (`platform-selector/`) opens on an overview — what the tool does, in four lines, and the
platform logos to start from (five, six on a Mac) — and shows the picked platform on a stage: big logo with a glow, **Choose a device**, **Manage devices**, **Device info**, and the
saved devices of Android TV, Samsung, LG and VIDAA, or the Apple TVs paired in Xcode (devicectl is asked when the stage opens; the dot is its `connected`). Phones are plugged in, not saved. **Choose
a device** clears that platform's selection and opens its Apps page, which shows the device list — it
never opens a device. A saved device on the stage is a button: it picks that device and opens its Apps.
Each row carries a status dot (see Device Picker).

### Buttons

One set, `src/styles/_btn.scss` (mixins `btn-base`, `btn-primary`, `btn-secondary`, `btn-danger`,
`btn-danger-solid`, `btn-warning`, `btn-success`, `btn-ghost`, `btn-sm`). Bootstrap's `.btn-*` classes
are restyled with them in `styles/buttons.scss`; the app-list row buttons (`.app-action`: Inspect
secondary, Launch primary, Kill warning, Remove danger) and every local family (`.wizard-btn`,
`.device-btn`, `.add-device-btn`, `.dialog-btn`, `.editor-btn`, …) include them too. Every platform's apps page has the **one Install button** (`<app-install-menu>`, `shared/components/install-menu/`): with several sources (file, APK library, Confluence) it opens a menu of them, with one it installs directly; its `fill` input stretches it to the grid cell it sits in (the Android TV toolbar). A new button
uses a mixin (`@use '…/styles/btn' as *;`), not its own colours.

### Empty States

Every page with no device shows the same thing, wherever it is: `<app-empty-state>`
(`shared/components/empty-state/`) — the tile, "No device detected" and an **Add new device** button,
nothing else. The button goes to a route (`[link]`, relative to the page; VIDAA's goes to Apps, where
the connect form is) or tells the page to open its own add flow (`(add)`, on the Manage pages). Do not
write a page-local "no device" block or vary the wording.

### Drop To Install

Dropping a package on the Apps page of Android TV, Android Phone, Samsung or LG installs it, through
the same method as Install → From file. `<app-package-drop platform="…">` (`shared/components/package-drop/`)
listens to Tauri's native drag-drop events — the only way the webview gets file paths, which is why
`dragDropEnabled` is `true` in `tauri.conf.json` (it was `false` until 2026-12-10; nothing uses HTML5
drag) — and checks the files while still hovering: green "Drop to install on <device>" or red with the
reason, and a rejected drop does nothing. The rules are `shared/package-kinds.ts` (`checkDroppedFiles`,
specced): Android TV `.apk`; phone `.apk` / `.xapk`, several at once; Samsung `.wgt` / `.tmg` / `.tpk`;
LG `.ipk`; one file per drop except on the phone. By extension only, like the picker's filter. Ignored
with no device open or a dialog up. A page's `onDrop(paths)` calls its install-by-path method, so a new
platform needs the rule, the component in its template and that method. VIDAA has no files.
**Not tried with a real drag yet** — it needs a person dragging in the running app.

### Spinners

One component, `<app-spinner>` (`shared/components/spinner/`): the rounded square of the platform
logos with one light running round its edge, always clockwise. `size` `sm` (inline in text or a
button), `md` (cards, dialog headers), `lg`; `center` puts it in the middle of the app window, over
the page and never blocking a click; `caption` adds the word under it without taking over the window
(for the middle of a dialog); `tone="inherit"` takes the text colour, for buttons. **The word is
always "Loading"** — there is no label input; what is loading is clear from where the spinner is.
`<app-loading-card>` is `lg` + `center`. The light makes one lap in 1.5 s and is **not** slowed by
`prefers-reduced-motion`: it used to run at 6 s there, and Windows reports "reduce" whenever animation
effects are off (remote desktop, power saver, some VMs), so on those PCs every spinner looked stuck. Do not add another spinner. Standalone components must
import `SpinnerComponent`; modules get it through `SharedModule`.

### Route Structure

```
/                   → PlatformSelectorModule  (lazy)
/lg                 → LgComponent (eager) + lazy child modules:
    apps / info / devices
/android-tv         → AndroidTvModule  (lazy)
/tizen              → TizenModule      (lazy)
/vidaa              → VidaaModule      (lazy)
/android-phone      → AndroidPhoneModule (lazy) — phone list, then /android-phone/<serial> for its apps
/apple-tv           → AppleTvModule      (lazy, Mac only) — apps / info / devices
```

Each platform module owns its own `devices/`, `apps/`, and `info/` sub-routes — except VIDAA,
which has only `apps/` and `info/` (the connection code is per session, so there is no device list).

### App Lists Look The Same On Every Platform

Android TV, LG, Samsung, VIDAA and Android Phone share one shape:
- header: `<app-list-header>` (`shared/components/app-list-header/`) — kicker, *Installed Apps*, the
  filter box (`<app-list-filter>` + `matches()`), the app count (`shown/total` while filtering) and
  Reload;
- toolbar: one **Install** button (platform extras such as Mirror / Collect logs / Disconnect sit beside it).
  Android TV's is two rows, 112 px high: **Remote** · **Pair remote** above, **Screenshot** ·
  **Collect logs** · **Install ▾** below (a 6-column, 470 px grid); the other platforms keep one row;
- row: **Inspect** (not Android) · **Launch** · **Logs** (Android TV and Android Phone) · **Kill** ·
  **Remove**. VIDAA's Kill is its self-closing page, as before. There is no stress test anywhere any
  more.

The filter only narrows what is drawn (`shown` / `shownApps`); anything that works on the whole list,
like Tizen's version fetch, still reads the full one. Platform order everywhere (chips and home
cards): Android TV, LG, Samsung, VIDAA, Android Phone, Apple TV.

### DeviceProvider Interface

`src/app/core/models/device-provider.interface.ts`

```typescript
type Platform = 'android-tv' | 'tizen' | 'webos';  // vidaa not in type yet

interface DeviceProvider {
    readonly platform: Platform;
    connect(host: string, port?: number): Promise<string>;
    disconnect(serial: string): Promise<void>;
    listConnectedDevices(): Promise<PlatformDevice[]>;
    listApps(serial: string): Promise<PlatformApp[]>;
    launchApp(serial: string, appId: string): Promise<void>;
    killApp(serial: string, appId: string): Promise<void>;
    installApp(serial: string, filePath: string): Promise<void>;
    uninstallApp(serial: string, appId: string): Promise<void>;
    getDeviceInfo(serial: string): Promise<DeviceInfo>;
    openPackageChooser(): Promise<string | null>;
}
```

Resolve providers via `DeviceProviderFactory.get(platform)` — never import `AdbService` or
`SdbService` directly in UI components.

### Service Base Classes

All Angular services that call Rust extend `BackendClient` (`src/app/core/services/backend-client.ts`).
It wraps `invoke()` with `NgZone.run()` re-entry (so Tauri promise resolutions trigger Angular CD)
and normalises Rust errors into typed `BackendError` / `IOError` / `ExecutionError`.

```typescript
class MyService extends BackendClient {
    constructor(zone: NgZone) { super(zone, 'adb-manager'); }
    doSomething() { return this.invoke<string>('some_command', {arg: 'value'}); }
}
```

For streaming from Rust (process output, the local file server) use `EventChannel`
(`src/app/core/event-channel.ts`). The Rust side opens a channel token; events flow via `token:rx` /
`token:tx` / `token:closed` Tauri events. Used by `RemoteCommandService` and `RemoteFileService`.

### Device State Persistence

Android TV and Tizen device lists are stored in `localStorage` (not a Tauri store or file):
- `TizenStateService` — keys `smart-tv-qa-tizen-devices`, `smart-tv-qa-tizen-studio-path`, `smart-tv-qa-tizen-cert-profile`
- `AdbStateService` — key `freetv-android-tv-devices`

**No platform persists, restores or guesses a selection.** Which device is open is in memory for the
session (`selected$` in each state service; `DeviceManagerService.select()` for LG; `PhoneStateService.select()`
for phones) and starts empty. The old keys (`freetv-android-tv-selected-device`,
`smart-tv-qa-tizen-selected-device`, `smart-tv-qa-phone-selected`) are deleted at startup, and LG's
`default` flag in `novacom-devices.json` (older versions opened that TV) is ignored: there is **no default
device anywhere**. Rust's `set_default` and the `default` field remain only so old files stay readable.
Removing the open device clears the selection. Moving between pages of a platform keeps it; **Choose a
device** on Home and the **Devices** back button clear it.

A saved TV is not a connection. **Opening the Android TV section** (`AndroidTvComponent.ngOnInit`
→ `AdbStateService.scan()`) selects nothing and fills `statuses$` for every saved TV: adb is asked which
TVs it holds (`AdbService.liveStates`: listed as `device` *and* answering a `getprop` within 5 s — `adb
devices` alone is not enough, the adb server outlives the app and keeps listing a TV that has since slept)
while the port is probed in parallel; `mergeStatus()` combines them (adb holding it or waiting for Allow
wins, otherwise a port that answers counts as reachable). **It never runs `adb connect` for a TV the user
has not picked.** A TV the user picks meanwhile keeps its fresher check. `connection$` is the selected
TV's detail that Apps and Info wait on (they load only once it says `connected`; `unauthorized` means the
TV is showing its "Allow USB debugging?" prompt). `choose(device)` is a row click: pick it, or re-check it
when it is already picked.

**Manage pages (Samsung, Android TV, LG) are one layout**, built from two shared components; do not give a
platform its own header or cards:
- `<app-manage-header>` (`shared/components/manage-header/`): title, "N devices saved", one primary
  **Add new device**, **Scan devices** beside it, and a **⋯ menu** (`[menu]` items `{key,label,icon,danger?,warn?,disabled?}`)
  for the rest (Samsung Requirements and Disconnect all; Android and LG Disconnect all and Delete all). It only
  emits `action` with a key; the page's `act(key)` does the work and `[busy]` says which key shows its spinner.
  `[scan]="false"` drops Scan devices, and an empty `[menu]` drops the ⋯ button (Apple TV has neither).
- `<app-device-list>` (`shared/components/device-list/`): one compact row per saved device — status dot, name,
  address. **A click on a row opens the device** (`openDevice`: select it, go to `/<platform>/apps`, as the Home
  stage does). On hover a row shows Edit (the one `EditDeviceComponent` dialog), Disconnect and Delete; they never
  open the device. Each hover button shows only when the page binds its output (Apple TV binds only Check connection: the
  pairing is Xcode's). There is no inline editing (tried on 2026-12-03 and dropped: Edit stays the regular dialog).
  Without `[statuses]` the list probes each port (`ReachabilityService`), so the dot means
  "the port answers"; Android TV passes adb's states. Do not use it for picking (that is `<app-device-picker>`).

**Check connection** (`ConnectionCheckService`, `core/services/connection-check.service.ts`) answers "are we really
connected to this TV?" with a verdict (`ok`, title, and why not), per platform, using each platform's own protocol rather
than a port probe: LG runs `echo ok` over SSH (port check first, 10 s cap, key/passphrase refusals named), Samsung does
the SDB CNXN handshake (`sdb.connect`; a refusal names the other programs that may hold the TV's one session), Android TV
asks adb what it holds (`liveStates`) and never runs `adb connect`, Apple TV asks devicectl for the TV's details (`atv_device_info`, which also wakes an idle TV). It is on the Manage rows (hover, pulse icon, result in a
dialog) and as a **Check connection** button in `<app-error-card>` when a page passes `[check]` (the four Apps pages).
A check from a Manage row also sets that row's status dot (`DeviceListComponent.mark`, verdict `status`: green, hollow, or amber
for Allow); it stays until the list's `statuses` change (a new scan) or the device set changes.
LG and Samsung must connect to find out, so a successful LG check leaves its SSH session in the pool.

**Edit is one dialog for every platform**, `EditDeviceComponent` (`shared/components/edit-device/`), in the
look of the add wizards: everything the device was saved with is filled in and changeable, and usually only the
address changes. It needs no connection to save (a TV that is off can be re-addressed), checks the address is
IPv4 and not another saved device's, and the state services' `replaceDevice(old, next)` swaps the entry in place,
so a new address leaves no copy behind and a picked TV stays picked. Samsung adds a **Signing certificate**
button that opens the certificate step; the certificate is otherwise left as it was. LG puts its own
`DeviceEditorComponent` (name, address, passphrase) inside the same dialog, which still fetches the TV's key.
Do not add another edit UI to a platform.

### Device Picker

Every platform's Apps and Info pages show the same thing until a device is open, and nothing is opened,
selected or connected before QA clicks a row:

- `<app-device-picker>` (`shared/components/device-picker/`) — rows of icon, name, address, a status
  dot and a chevron, a live search by name and IP (`<app-list-filter>` + `matches()`; **Enter does
  nothing**), and an *Add new device* row to the Manage page (`emptyLink`, `null` for phones). With no
  devices it renders `<app-empty-state>` itself. Inputs: `devices: PickerDevice[]` (`picker-device.ts`;
  `key` is what `pick` emits), optional `statuses` (without them the picker probes the devices that
  carry a `port`), `kicker`, `icon`. Give it a field, not a getter: a fresh array every change
  detection breaks Angular's checks.
  **Order:** connected devices first, then the one connected most recently (`PickerDevice.lastConnected`,
  `orderDevices()` in `picker-device.ts`), then the rest in saved order; `<app-device-list>` orders the
  same way. **Loading:** the picker shows a spinner instead of the list while the page is still finding
  out who is connected — `[loading]` (Android TV passes `state.scanning$`) or, without `statuses`, its
  own port probe — so rows never reorder under the cursor.
  **Scan devices:** a page that listens to `(scan)` gets a button beside the search box that searches
  the network for a new TV (the same `ScanDevicesComponent` as the Manage pages) and opens that
  platform's add wizard with the address filled in; the page then redraws its list. Android TV, Samsung
  and LG Apps and Info pages use it; phones and VIDAA do not. The scan-then-wizard step is one helper
  per platform (`scanAndAddTizen`, `scanAndAddAndroidTv`, `scanAndAddLg`), shared with the Manage pages.
  The empty state has no scan button (it is fixed to **Add new device**; Scan is one click further, on Manage).
  Android TV stamps `lastConnected` (in the saved device, `localStorage`) when adb holds a TV at scan
  time or a TV QA picked connects; `saveDevice` keeps it across an edit.
- `<app-device-chip>` — starts the toolbar once a device is open: a **Devices** button (back to the
  list) and the name. **There is no device dropdown anywhere.**
- `<app-status-dot>` — a dot, no text: filled green = answers, hollow grey = does not, pulsing grey =
  checking, amber (phones) = waiting for Allow; the tooltip says *Reachable* / *Not answering*.
- `ReachabilityService` (`core/services/`) → Rust `port_probe` (`plugins/net_scan.rs`, on `adb-manager`):
  opens a TCP connection to each `ip:port` and closes it, all at once, 1 s timeout. Ports: Android TV
  5555, Samsung 26101, LG its SSH port. It proves the port answers, not that adb or SDB will connect.
  Phones need no probe: `phoneStatus()` maps adb's USB state.
- The LG **Terminal** page keeps its own per-tab device list (a tab per device); only its `+` button needs
  a picked device and does nothing without one.

`unauthorized` gets `AdbApprovalComponent` (`android-tv/approval/`) — in the add-device dialog, Apps
and Info — instead of an error: it asks QA to press Allow on the TV, polls `adb devices` every 2 s
and carries on by itself once the TV lists as `device`. A first `adb connect` from a computer the TV
has not approved prints `failed to authenticate to <ip>:5555` and leaves it `unauthorized`; the TV
only prompts while that connection is open, so "Show the prompt again" is disconnect + connect. To
reproduce without revoking anything on the TV, run a second adb server with a throwaway key:
`HOME=$(mktemp -d) ADB_SERVER_SOCKET=tcp:localhost:5099 adb connect <ip>:5555`.

`AdbStateService` wipes device state on first launch per app installation (guarded by
`adb-state-initialized` flag). This is the "Persistent device state" open work item — the intent is
to keep state across reinstalls.

LG WebOS devices live in `~/.webos/ose/novacom-devices.json` (macOS/Linux) or `%APPDATA%\.webos\ose\`
(Windows) — a legacy path. `DeviceManager` clears this file once on first
run (`.initialized` marker) to drop stale entries.

### Unified Logging

`DeviceLogService` (`src/app/core/services/device-log.service.ts`) provides a platform-neutral log
stream with parsers: `parseAndroidLogcat(raw, deviceId)` for `adb logcat`, `parseTizenDlog(raw, deviceId)`
for `sdb dlog`.

---

## Platform Details

### Samsung Tizen (SDB)
- **Connection:** TCP port 26101, certificate-based auth (no PIN after first connect)
- **App format:** WGT / TPK
- **Commands:** user-installed `sdb` + `tizen` CLIs, orchestrated from Rust via `adb-manager` plugin

#### Signed WGT Install Flow (Critical — `tizen_install_signed` in Rust)
The CI build double-packages WGTs: files appear at root (unsigned) AND inside `.buildResult/` (signed).
The TV rejects unsigned WGTs with error `[118, -12]`.

Pipeline (`tizen_install_signed`) — **Samsung's `sdb.exe` is never started** (see "Smart App Control" below):
1. Match the certificate profile to the TV (see below) — reads the TV's DUID first, before anything
   holds the TV
2. Reach the TV with QA Tool's own SDB handshake (`sdb_connect`), up to 4 attempts, 1.5 s apart
3. Stage — strip root entries, keep only `.buildResult/` content, swap in the environment icon
4. Sign — `tizen package -t wgt -s <profile>` (needs no sdb; checked with sdb blocked)
5. Install on the TV (`install_on_tv`): push the package to
   `/home/owner/share/tmp/sdk_tools/<file>` over the app's own SDB connection, then run
   `0 vd_appinstall <app id> <path>` in the TV's shell (newer firmware: `0 appinstall <app id>
   <file>`, the file named relative to that folder). Two things found on a real TV on 2026-12-01,
   each of which made the first version stall for minutes:
   - **The path matters.** A retail TV answers a push to `/opt/usr/apps/tmp` with a sync `FAIL`
     ("You cannot push files to this path"); `sdk_tools` is accepted. The refusal arrives as a `WRTE`
     where an `OKAY` was expected, so every packet's acknowledgement has to be checked.
   - **The packet size is what we announce.** The TV takes no packet bigger than the `maxdata` of our
     own CNXN (`MAX_PAYLOAD`). With 4096 it refuses anything above 4088 data bytes (1 MB in 5.5 s,
     ~47 s for a 9 MB package); with 262144 it takes 32 KB messages (1 MB in 1.0 s). A 64 KB message
     and pipelining several packets before reading the acks both failed, so the chunk stays at
     32 KB (`SYNC_DATA_MAX`), one acknowledgement each. The TV serves one session at a time, so
     nothing else (the apps-page refresh) may connect during the push.
   Success is the Tizen
   CLI's own test: a line with `install completed`. This is what `tizen install` does for a TV
   (`tizen-new-cli.jar`: `SecureCmdVer1_0`, `InstallCLICommand`) — it is only that CLI's carrier,
   `sdb.exe`, that is left out. A TV answer containing "fail" is returned as it is
   (`install failed[118, -12]`…); only silence moves on to the other command.
   Read-only probes against a real TV on 2026-12-01: `vd_appinstall` answers
   `app_id[X.Y] install start … download failed[16]` for a missing package. **Not yet run with a
   package signed for that TV** — needs the team's certificate profile.

There is no `sdb disconnect` / `kill-server` step any more: they released a session a *local sdb
server* was holding, and none is started. If another program holds the TV (Device Manager,
TizenBrew, another sdb), the connect fails and the message says to close it.
`stage_wgt` always writes to a temp file, even when the WGT needs no restructuring — signing
rewrites the file in place and the source is the user's download. The temp file is deleted on every
exit path.

#### Remove And `[118, -11]` (an app of another author is already on the TV)

`install failed[118, -11], reason: Author certificate not match` means an app with the same id is
installed under a different author certificate (a Samsung Store build is re-signed by Samsung, so it
always differs); a TV only updates an app signed by the same author. The app has to go first.
`vd_appuninstall` / `pkgcmd -u` are undocumented, and web research on 2026-12-14 found no source that
says they work on Store apps (Samsung says `sdb shell` is for partners only; developers report
`sdb uninstall` stopped working on some 2021+ models). **Tried on a real TV the same day: it works.**
On a UE55DU8000 (2024), the Store's Free TV 1.32.2 (`mQW7KpVv5g.FreeTV`) was removed by Remove's
`vd_appuninstall` — `uninstall completed`, app count 21 → 20 (`live_uninstall`, ignored test).
Older models or firmware may still refuse, so `tizen_uninstall` reads the TV's answer (a refusal comes
back as ordinary output containing "fail", not as a shell error) and the page checks the app is gone
from the list; either failure opens "Couldn't remove <app>" telling QA to delete it on the TV
(Apps → Settings → app → Delete). The `-11` install message says Remove first, then the same fallback.

#### Environment Icon At Install

The badged icon goes *into the package*, replacing the entry `config.xml` names in `<icon src>`,
just before signing. Unlike webOS there is no post-install option: a retail Samsung TV answers
`You cannot push files to this path` for `/opt/share/webappservice/apps_icon/…`, and refuses `pull`
there too, so the packaged icon is the only one we can set. The install flow is already rebuilding
and re-signing the WGT, so the swap costs nothing extra.

`tizen_read_wgt_info` reads the id, name and `<widget version>` out of `config.xml` before the
install starts; the icon bytes travel to Rust as base64. Best-effort — a WGT we cannot read, or
artwork we cannot draw, installs with the icon it shipped.

**Tizen draws its badge rather than shipping one per environment.** The label carries the build
version (`PREPROD-1.26.0`), because QA installs several versions of the same environment in a day
and a tile reading `PREPROD` alone does not say which one is on the TV — so there is no finite set
of PNGs to bundle. `tizenEnvironmentIcon()` picks the artwork and the label;
`renderEnvironmentBadge()` (`src/app/shared/environment-badge.ts`) draws the pill on a canvas.

| | |
|---|---|
| Base artwork | `assets/tizen-icons/freetv-tizen-base-icon.png` — the unbadged green icon |
| Layout | two pills set diagonally: environment upper-left, version lower-right |
| Fill | environment `#C41F64` (sampled from the webOS icons); version a dark ground, so it reads as secondary |
| Font | **Arial** first — `Arial Black` renders ~11% wider and overruns the pill |
| Long labels | shrink the type; `fillText`'s `maxWidth` condenses glyphs and looks like another face |
| Decoding | `fetch` → `createImageBitmap`, **never** `new Image().src` — see below |

Two pills rather than one wide one along the bottom: a single pill holding environment *and*
version had to run nearly the icon's full width to stay legible, which crowded the logo.

**They are not in the corners.** A Samsung launcher crops the tile to a squircle, and a corner
badge loses its ends to that — the first attempt shipped and rendered as `REPROD` / `1.26.(` on a
real TV. Each pill is now placed against the *mask's* edge at its own vertical centre
(`maskHalfWidth`, a superellipse with `MASK_EXPONENT = 4`), so the layout follows the crop rather
than the square it is drawn in. Checked against rounder masks (n=3, n=2.4) and the longest labels
we ship, `PREPROD TEST` / `22.4.706`, since a rounder mask is the one that bites.

A release build serves the page from `tauri://localhost`, and WKWebView treats an image fetched
through that custom scheme as cross-origin: drawing it taints the canvas and `toBlob()` then
returns nothing, so the badge silently never appears. Everything works under `tauri dev`, which
serves over plain http — so this does not reproduce in development. Bytes fetched and handed to
`createImageBitmap` are origin-clean whatever the scheme.

The 2.0 rewrite is the exception: `freetv-tizen-2.0-icon.png` already carries a purple `2.0` pill in
the same place ours would go, so a 2.0 build installs that artwork unchanged and gets no version
badge. Giving it one needs an unbadged 2.0 base.

#### Prerequisites Check

**A page stands before Samsung, in both builds.** `/tizen-setup` (`TizenPrerequisitesComponent` with no
modal) guards every Samsung route (`tizenSetupGuard`). QA gets past it only with everything passing, by
pressing Continue — the first time even when all is installed (`smart-tv-qa-tizen-gate-passed`); later
Samsung opens at once. The page always shows **Back to Home** and **Check again**, plus **Continue** once
everything passes. It has no Device Manager / Certificate Manager buttons (those are on the dialog). It
blocks on Device Manager and Certificate Manager too, though list, launch and inspect need neither
(QA's call, 2026-12-22). The app downloads nothing from the list — there is no Download button, only links
QA opens on purpose.

Entering Samsung also runs `tizen_check_prerequisites` quietly (`TizenRequirementsService.autoCheck`), once
per app start while everything is there. Everything installed is remembered in `localStorage`
`smart-tv-qa-tizen-ready` (`saved-check.ts`); a miss clears the flag and goes back to the page. The list's
own check updates the flag too.

**Requirements**, next to Add New Device on the
Samsung Manage page, opens it any time, and turns amber while something is missing. The dialog also opens Tizen Studio's **Device Manager** and **Certificate
Manager** (on macOS through `open` on their `.app` bundles — the bare binaries the code used to
start are not there, or not executable).
The dialog (`plugins/tizen_prereq.rs` behind it) lists each check with ✓ / ! / ✕, what it found and how to fix it.
Only the signing needs anything on the machine — list, launch, kill, debug and the install itself
speak SDB over TCP themselves — so the checks are what that flow calls, plus the two Samsung tools
QA opens from this dialog. **Neither `sdb` is checked, because nothing starts either** (they were
removed on 2026-12-01; see "Smart App Control"):

| Check | Fails when |
|---|---|
| Tizen Studio | neither the saved path (`smart-tv-qa-tizen-studio-path`) nor a default location holds `tools/ide/bin/tizen`; a saved path that has gone missing fails even if another install is found, since the install uses the saved one |
| Tizen CLI | `tizen version` does not print `Tizen CLI x.y.z` |
| Java for the Tizen CLI | the Java `tizen.sh` would pick (`sdk.info` `JDK_PATH`, then `<studio>/jdk`, then `java` on the PATH) does not answer `-version` |
| Device Manager | the file QA Tool starts it from is missing (Windows `tools\device-manager\bin\device-ui*.jar`), **or on Windows the 32-bit Visual C++ 2013 runtime is missing** (`SysWOW64\msvcr120.dll`) |
| Certificate Manager | the file QA Tool starts it from is missing (Windows `tools\certificate-manager\plugins\org.eclipse.equinox.launcher_*.jar`). Not in the CLI installer; Samsung's package manager adds it |
Certificate profiles and the TVs they cover are not on the list (dropped in `34ecf28`): they are set up
after the install, and `tizen_install_signed` checks them per TV anyway.

**Another folder.** The Tizen Studio row has **Choose folder…** (saves `smart-tv-qa-tizen-studio-path`
and checks again) and, when a path is saved, **Use default location** (clears it). Saving a certificate
keeps a saved path.

**One-click install.** On the Tizen Studio guide the dialog offers **Install Tizen Studio CLI**
(`TizenPrerequisitesComponent.installStudio` → `SdbService.installTizenStudio` → Rust
`tizen_install_studio` in `plugins/tizen_install.rs`, on `adb-manager`). It downloads Samsung's CLI
installer (same URL as the guide) into the app cache, runs it with `--accept-license` into the default
folder (`C:\tizen-studio`, `~/tizen-studio` — one of `studio_candidates()`, so the re-check finds it),
and streams `StudioInstallProgress` over a `Channel`: download 0–50 %, install 50–95 % (the size of
the target folder against ~420 MB, since the installer prints almost nothing), check 96–100 %.
The button stays disabled until the user ticks **I accept Samsung's Tizen SDK licence** — the flag
accepts it on their behalf, so that has to be their explicit act. Nothing of Samsung's is hosted by
us: the file goes from `download.tizen.org` to the user's machine, as in the written steps.
One install at a time (`RUNNING`); a 30-minute cap; a short download is refused; on Apple Silicon a
failed install says to install Rosetta. The installer is launched without a console window on Windows
(`CREATE_NO_WINDOW`). **Not yet run through the app** — written on 2026-11-29 on a machine with no Rust
or Node, so it has not been compiled; the same installer command was run by hand and worked.

Below the list the dialog shows how to fix each miss **for the OS the check ran on** (the command
returns `std::env::consts::OS` / `ARCH`): what to download, numbered install steps and links that
open in the system browser (`appExternalLink`). The text lives in `tizen-fix-guides.ts`.

Tizen Studio is deprecated; its last release, **6.1** (14 April 2025), is what the guide links to
directly — `download.tizen.org/sdk/Installer/tizen-studio_6.1/web-{cli,ide}_Tizen_Studio_6.1_<os>`
(`macos-64.bin` / `.dmg`, `windows-64.exe`, `ubuntu-64.bin`; CLI-only ≈ 280 MB, IDE ≈ 650 MB).
Bump `STUDIO_VERSION` if a newer one ever appears.

**The guide installs the CLI only, without a window; Certificate Manager is its last, optional step.**
Both installers take `--accept-license`, which accepts Samsung's Tizen SDK licence for the user, so
the guide says so and names `--show-license` to read it first (from Samsung's install page; not run):

```bash
./web-cli_Tizen_Studio_6.1_macos-64.bin --accept-license ~/tizen-studio
# optional — only to create a new certificate:
~/tizen-studio/package-manager/package-manager-cli.bin install --accept-license Certificate-Manager,cert-add-on
```

**The licence forbids redistribution** ("copy, redistribute or sublicense the Tizen SDK to third
party", and no use of a component "independent from the Tizen SDK" — text from ScanCode's copy; the
official link `developer.tizen.org/tizen-sdk-license-agreement` now lands on the samsungtizenos.com
home page). So Samsung's files are never hosted by us — not in git, not on a release, not on a
server — the user downloads them from Samsung. Samsung's own package list,
`download.tizen.org/sdk/tizenstudio/official/pkg_list_macos-64`, has every package with a path and a
SHA256, and each zip is a `data/` folder to copy into the Studio root.

The CLI install already has everything a signed install needs: in that list `COMMON-CLI` →
`new-common-cli` → `embedded-java`, `sdb`, `certificate-generator`, `sdk-utils`, `sdk-utils-core`
(≈ 184 MB, 279 MB unpacked). Copies of those six packages were checked against the files of a working
Studio on 2026-11-22; a trimmed copy of that Studio signed a WGT with a throwaway certificate. The
package-by-package install itself was not run, and nothing was installed on a TV. Certificate
Manager and `cert-add-on` only create certificates (the latter is the Samsung Certificate Extension,
from an extension repository that is active by default); the command first updates every installed
package, then pulls `BASELINE-COMMON` — over 10 minutes and ≈ 2 GB in all. Run on macOS on 2026-10-29 into an empty `HOME` (with `JAVA_TOOL_OPTIONS=-Duser.home=…`, since
Java ignores `$HOME`); Windows and Linux use the same flags (`package-manager-cli.exe` on Windows).
**The CLI install was run on Windows 11 x64 on 2026-11-29**, from PowerShell: `& "$env:USERPROFILE\Downloads\web-cli_Tizen_Studio_6.1_windows-64.exe" --accept-license C:\tizen-studio`
took about 3 minutes (422 MB) and printed only `Setting up the jdk in temp folder`; afterwards `tizen version` →
`Tizen CLI 2.5.25`, `tools\sdb.exe version` → `4.2.25`, and `jdk\bin\java.exe -version` → OpenJDK 1.8.0_242
(`sdk.info` has no `JDK_PATH`, so the check falls back to `<studio>\jdk`). `%USERPROFILE%` is Command Prompt
syntax — PowerShell fails on it, so the guide uses `$env:USERPROFILE`. Linux was not run. Signing and
installing a WGT from that install was not tried — the TV Extensions are not in it.

**The optional Certificate Manager step failed on Windows on 2026-12-02 (`Network disconnected`), and it was
not the network.** `package-manager-cli.exe` (0.5.64) needs an administrator PowerShell
(`The requested operation requires elevation` otherwise) and `C:\tizen-studio\jdk\bin` on the PATH. Its
log (`%LOCALAPPDATA%\.package-manager\install-log\package-manager\`) shows the real cause: it downloads
`http://download.tizen.org/sdk/tizenstudio/distribution.info`, plain http, and `Expected file size => -1`.
`download.tizen.org` now sits behind Cloudflare and answers every file with `Transfer-Encoding: chunked` and
no `Content-Length` (curl, three tries); the same URL downloaded fine on 2026-12-01 (`Download Size: 174`),
over the same Wi-Fi, no proxy. Ruled out: a Windows-ROOT trust store
(`JAVA_TOOL_OPTIONS=-Djavax.net.ssl.trustStoreType=Windows-ROOT` changes nothing — the request is http, not
TLS) and a system proxy (none set). **Workaround that worked (2026-12-02):** a local Node HTTP proxy
that downloads each file in full and serves it with an exact `Content-Length` and Range support, with
Java pointed at it (`JAVA_TOOL_OPTIONS=-Dhttp.proxyHost=127.0.0.1 -Dhttp.proxyPort=8899`) — a fresh CLI
install plus `install --accept-license Certificate-Manager,cert-add-on` got through the update step and
into Certificate-Manager with no proxy errors (the final result was not seen when this was written).
It is not in the repo (a one-off script); the in-app guide still says to retry later. `install X`
first updates every installed package that has a newer version, which is why the download is large.

**Creating a Samsung certificate has no CLI.** The Samsung extension is only an Eclipse plugin
(`org.tizen.common.cert_*.jar`) that signs in through `account.samsung.com` in a browser and asks
`svdca.samsungqbe.com` for the author and distributor certificates; `tizen certificate` makes a
plain Tizen author certificate, which a retail Samsung TV refuses. Importing a profile the team
already made is CLI-only: `tizen security-profiles add -A -n <profile> -a author.p12 -p … -d
distributor.p12 -dp …`, which the certificate guide spells out. Device Manager is not needed either:
`sdb connect` / `devices` and our own DUID read cover what QA used it for.

Everything else is a page:

| Link | For |
|---|---|
| `download.tizen.org/sdk/Installer/` | folder listing — fallback if the 6.1 files move |
| developer.samsung.com *Installing TV SDK* / *Creating certificates* | TV Extensions + Samsung Certificate Extension (≥ 2.0.73; older ones can no longer create certificates), certificate profiles |
| `adoptium.net/temurin/releases/` | Java, only when Studio's bundled `jdk/` is gone |

`developer.tizen.org` / `docs.tizen.org` now redirect to samsungtizenos.com, and that site's
"Installation guide" link is a GitHub 404 — do not link either. Tizen Studio's binaries (`sdb`,
the bundled JDK) are x86_64 only, so on Apple Silicon the guide starts with installing Rosetta.
Windows installs to `C:\tizen-studio`, which is now one of the `studio_candidates()`.

`tizen version` starts a JVM (~4 s), so the dialog shows a spinner; each tool call is capped at
30 s. To see the result for this machine without the UI:
`cargo test -p qa-tool tizen_prereq -- --ignored --nocapture` (set `TIZEN_CERT_PROFILE` to check a
saved profile).

#### Certificate ↔ TV Matching (the other cause of `[118, -12]`)

A Samsung *distributor* certificate is issued for a fixed list of TV DUIDs. Signing with a profile
that does not list the target TV produces a perfectly well-formed, properly signed package that the
TV still rejects with `install failed[118, -12] … Unsigned file error` — the same code an actually
unsigned package gets. The message points at the package; the cause is the certificate.

The app stores one cert profile (`smart-tv-qa-tizen-cert-profile`) for all devices, so switching TVs
in the picker used to keep signing with the previous TV's certificate. `tizen_install_signed` now
resolves the profile per install instead:

- `read_duid(serial)` reads the TV's DUID over the raw SDB protocol, in the window between
  `kill-server` and `sdb connect`. **The order matters**: the TV's SDB daemon serves one session at
  a time, and while the local sdb server holds it every other socket to port 26101 is reset by peer
  (`ConnectionResetError`), so a DUID read placed after the connect silently returns nothing and the
  match falls back to the saved profile. Reading it first also fails a hopeless certificate before
  the install spends time connecting and signing.
  `0 getduid` is the command that answers on current firmware; `0 duid`, `0 /usr/bin/duid` and
  `0 getprop _duid` all return empty there and are kept only as fallbacks.
- `parse_cert_profiles()` reads `tizen-studio-data/profile/profiles.xml`, and for each profile's
  `distributor="1"` key follows the sibling `device-profile.xml` for its `<TestDevice>` DUIDs.
- The saved profile wins if it covers the DUID; otherwise the first profile that does is used and
  the progress dialog names it. If a DUID is known and no profile covers it, the install stops with
  the DUID and the profile → DUID table rather than letting the TV return `-12`.
- If the DUID read fails, or no profile declares any DUID, the saved profile is used unchanged.

DUID comparison is containment-based (`0 duid` can echo more than the bare id) and case-insensitive.

#### Stress Test / CDP
- Launch via `sdb.debug(serial, tizenId)` — launches the app AND returns the CDP port.
- **`sdb.debug` (Inspect, and anything else that asks for the port) restarts the app only when it has
  to.** A Tizen app has a DevTools port only if it was *launched* with `0 debug`; the TV never repeats
  the port (`0 debug` / `0 was_debug` on a running app print nothing) and an app opened normally has no
  DevTools target at all (checked on a real TV, 2026-12-17; port 7014 on the TV is a blank system page,
  not the app). So the first call on an app that was opened normally kills and relaunches it in debug
  mode. `tizen_debug` remembers that port per TV and app (`DEBUG_PORTS`, also kept in
  `<app cache>/tizen-debug-ports.json`, so it survives closing QA Tool) and, next time, asks
  `http://<tv>:<port>/json` whether it still answers; if so it returns the same port with **no restart**
  (19 ms, same page id, while a live channel was playing — `live_debug_reuse`, an ignored test). A closed
  port, a killed or normally relaunched app, or a port number taken by another app falls back to
  kill + `0 debug`. (A saved port that another, untracked debug launch has since taken would be reused
  for the wrong app; rare, and the page that opens shows which app it is.) LG has no such limit: its Inspect only opens the TV's always-on `:9998` inspector,
  which lists every running dev app.
- Tizen's `/json` returns `ws://localhost:PORT/...` — rewrite `localhost` to the actual TV IP before
  connecting the WebSocket.
- Verification selector: `h1.metadata__title`.

#### TizenBrew-Compatible Commands (vd_* protocol)

| Operation | Standard | TizenBrew |
|-----------|----------|-----------|
| Install | `tz install -p <file> -e <serial>` | `sdb push` + `shell 0 vd_appinstall <id> <path>` |
| List apps | `sdb shell 0 applist` | `sdb shell 0 vd_applist` |
| Launch | `sdb shell 0 execute <id>` | `sdb shell 0 was_execute <id>` |
| Debug | `sdb shell 0 debug <id>` | `sdb shell 0 debug <tizenId> 0` |
| Uninstall | `sdb uninstall <id>` | `sdb shell 0 vd_appuninstall <id>` |

#### Known FreeTV App IDs (Tizen)
- **Preprod:** `kY6012WvBv.FreeTVpreprod`

### Android TV (ADB)
- **Connection:** TCP port 5555, no auth after developer mode
- **App format:** APK
- **Commands:** bundled ADB sidecar binary, orchestrated from Rust via `adb-manager` plugin
- **The app list is what the TV's launcher shows**: `adb_list_packages` asks
  `cmd package query-activities` for every package with a MAIN activity under
  `LEANBACK_LAUNCHER` or `LAUNCHER`, so system and preinstalled apps appear too, not only the
  dozen-odd brands `app_name()` knows. That whitelist now only supplies display names and the
  brand ordering; anything else is named from its package id (`derived_name()`) and sorted
  alphabetically after the known brands. Firmware without `cmd package` falls back to
  `pm list packages`.
- **Icons in the app list** are bundled assets, resolved in `AndroidTvAppsComponent.setPackages()`:
  the badged environment icon for a FreeTV build (see [Environment Icons](#environment-icons)),
  otherwise the brand icon (`assets/brand-icons/`, the same set as Samsung — see
  [App List Icons](#app-list-icons-our-list-not-the-tv)), otherwise the ATV placeholder. **No icon is
  extracted from an APK:** the old `getAppIcon` pulled the APK and unzipped it with python3, and
  the `assets/app-icons/` it fed are gone. A new app gets its icon by adding its artwork to
  `brand-icons/` and a pattern to `app-brand-icons.ts`. Nothing is written to the device — an installed APK's launcher banner is baked into
  the APK and cannot be changed over ADB, so this is our list only, not the TV's home screen.

#### Pair Remote

**Pair remote** (Apps toolbar, top row beside Remote) opens the TV's own "add a remote / accessory" screen,
which starts the TV searching for a new Bluetooth remote — QA need not reach Settings with the old one.
`adb_open_remote_pairing` tries `am start` on `com.android.tv.settings/.accessories.AddAccessoryActivity`,
then the `ADD_ACCESSORY_SETTINGS` action, then `android.settings.BLUETOOTH_SETTINGS`; `am start` prints
`Error…` / `unable to resolve Intent` and still exits 0 when a target is missing, so the output decides.
**Not yet tried on a real TV** (the Mi Stick is the one to test on); the activity name is Android TV Settings'.
It is not the device-picker's *Scan devices*, which searches the network for a TV to add.

#### Remote

**Remote** (Apps toolbar, top row; enabled only while the TV is `connected`) opens a modal on-screen
remote, `AndroidTvRemoteComponent` (`android-tv/remote/`), opened by `AndroidTvAppsComponent.openRemote()`.
One popup at a time. It closes by itself when the connection leaves `connected`, when another TV
becomes the open one, or when the page is left. Its layout reuses the Tizen remote's stylesheet.

- **Keys:** every button is `adb shell cmd input keyevent KEYCODE_*` (`adb_key_event`). Keycodes
  are validated as bare names (letters, digits, `_`; `bad_keycode`), because `adb shell` hands the
  arguments to the TV's shell as one string. The **Settings** button is the exception: Google TV
  ignores an injected `KEYCODE_SETTINGS`, so Rust runs `am start -a android.settings.SETTINGS` in its place.
- **Text field:** `cmd input text` (`adb_input_text`): spaces sent as `%s`, the argument
  single-quoted for the TV's shell. **ASCII only** — `input text` drops Hebrew and accents and still
  exits 0, so `check_text` refuses them with a message ("English letters, digits and symbols only"),
  and the text goes back into the field. Text that fails to send for any reason is put back too
  (when the field is still empty).
- **Speed and the Xiaomi finding:** `cmd input` answers in ~70 ms where the firmware has it; plain
  `input` starts a new process and takes ~1 s, so it is the fallback when `cmd input` errors or prints
  anything (`run_input`). The Xiaomi MiTV-AFKR0 (Android 11, Google TV) has no `cmd input`: it prints
  `No shell command implementation.` to **stderr** and exits 0, so the command runs with `2>&1` — read
  from stdout alone, that looked like a successful press and no button reached the TV.
- **Batching:** presses made while one is in flight wait and then go together as one
  `input keyevent A B C` (four keys: 1.2 s instead of 3.6 s on that TV). Order is kept; typed text
  sits between the keys it was typed between.
- **Keyboard** (while the popup is open, ignored while typing in the field): arrows, Enter (OK),
  Backspace (Back), Home, Space (Play/Pause).

Checked on the MiTV-AFKR0 on 2026-11-02: there is no Menu button, because nothing on Google TV
answers `KEYCODE_MENU`. In FreeTV, Play/Pause opens the pause screen and Channel +/- the programme
grid, while number keys, Rewind and Fast-forward do nothing on a live channel (FreeTV's choice; the
same keys type into a text field). FreeTV sets `FLAG_SECURE`, so `screencap` of it is blank;
`uiautomator dump` still shows which overlay is up.

**Not tried:** the Mi Stick, the ATV14 TV, the two-row toolbar on a real TV, and the popup's
Enter / Space while a popup button has focus. The popup was built and unit-tested on 2026-12-11
(specs for the remote component and for the open / close logic in the apps component); its toolbar
layout was measured in a browser only.

#### Screenshot, Delete All, Reset

- **Screenshot** (Apps toolbar, beside Collect logs): `adb_screenshot` runs `screencap -p` into
  `/data/local/tmp` on the TV, `adb pull`s it to Downloads (`<name>_screenshot_<time>.png`) and
  deletes the temp file; a dialog shows the path. **Not `exec-out screencap -p`**: the shell
  plugin's `output()` splits stdout on every CR/LF and rejoins it with `\n`, which corrupts binary
  data — the PNG header gains a byte and Preview refuses the file. Protected video (DRM) is black.
- **Delete All** (Manage page, only with saved TVs): confirms, disconnects every TV, then
  `AdbStateService.removeAllDevices()` empties the list and clears the selection.
- **Reset** (the device picker on Apps and Info; `<app-device-picker>`'s `refresh` output, the
  button shows only when a page listens): `AdbStateService.reset()` saves the TVs adb holds over
  the network that are not saved yet (`ip:port` serials in state `device` whose
  `ro.build.characteristics` has `tv`, so a Wi-Fi phone stays out), then runs `scan()`. USB phones,
  mDNS serials (`adb-…._adb-tls-connect._tcp`) and TVs waiting for Allow are not picked up.

#### Disconnect All (Samsung Manage page)

The **Disconnect All** button is `sdb disconnect` with no address, **without starting `sdb`**:
`tizen_disconnect_all` talks to the sdb server already running on this computer (Tizen Studio's,
Device Manager's or a leftover one, `127.0.0.1:26099`) — four hex digits of length, then
`host:devices` (the TVs it holds) and `host:disconnect:` (empty address = all). That frees each TV's
one SDB session. The dialog lists the TVs that were held. With no server listening it says so; it
never starts one, so the "QA Tool starts no `sdb.exe`" rule still holds. Checked on 2026-12-02
against the bundled `sdb` 4.2.36 server with no TV attached (`host:devices` answers `OKAY0000`,
`host:disconnect:` answers `OKAY0000`); the list format with a TV connected is **not observed**, so
the parser only takes the first word of each line.

#### Info Page (Samsung)

Same cards as Android TV (`tizen-info.component.*`, the stylesheet is Android's): Device Name, **Model**
and **Tizen Version** (highlighted), IP Address, DUID. *Copy Info* copies only `Model:` and
`Tizen Version:`. `tizen_get_device_info` reads everything from the TV, none of it from a table, so a
firmware update that changes the version shows up by itself. Checked on a 2026 TV
(UE43M70HAUXSQ, `26_X22U_UHD`) on 2026-12-02:

| Value | Source |
|---|---|
| Model, model code (year), name, resolution, country, network, developer mode | `http://<ip>:8001/api/v2/` (`samsung_device_info`; unreachable while the TV is in standby) |
| **Tizen version** (`platform_version:10.0`), `profile_name`, `sdbd_version`, cpu | the SDB **`capability:` service** (`sdb_capabilities`) — OPEN `capability:`, read `key:value` lines. This is what `sdb capability` prints. The CNXN banner does **not** carry it: it is only `device::<model>::0` |
| DUID | `0 getduid` (`read_duid`) |

When a TV gives no `platform_version`, the version falls back to the model year's table (`os_for`), and
past its last year to `Tizen (<year> model)` rather than an invented number.

**Firmware version cannot be read from this TV.** `:8001/api/v2/` says `firmwareVersion: Unknown`
(common to many models), `capability:` has no firmware, UPnP `:9197` is closed, and the restricted
shell answers nothing to `0 help`, `version`, `getversion`, `firmware`, `getfirmware`, `vd_version`,
`vd_info`, `info`. Samsung's own route is `webapis.productinfo.getFirmware()`, which runs only inside an
app on the TV. Each probe above is one short SDB connection; the TV serves one session at a time, so
close them straight away.

#### Scan Devices (Manage Devices)

**Scan Devices** on the Android TV, Samsung and LG Manage pages finds TVs instead of typing an IP.
Each page lists only its own platform. One shared dialog, `ScanDevicesComponent`
(`shared/components/scan-devices/`), opened with the platform. Add opens that page's own add
flow with the IP and name filled in.

`lan_scan` (`plugins/net_scan.rs`, on `adb-manager`) probes every address in this computer's /24
(about 3.5 s) and tells the platform from the ports that answer. No MAC is read or shown.

| Platform | Recognised by | `ready` (can connect) | Name, model, year from (no dev mode needed) |
|---|---|---|---|
| Android TV | 5555 (ADB) | always | Google Cast `:8008/setup/eureka_info?params=name` — name only |
| LG webOS | 3000 **and** 3001 (SSAP), or an SSDP answer | 9922 open: Dev Mode on | SSDP `urn:lge-com:service:webos-second-screen:1` → description XML: `friendlyName` (`[LG] webOS TV ` dropped) and `modelNumber`; year from the model (`lg_year`) |
| Samsung Tizen | 8001 + 8002 (remote API), or 26101 | 26101 open: Developer mode on | `:8001/api/v2/` → `name` (HTML-escaped), `modelName`, and the year from `model` (`24_NKL_UHD_T09`) |

The OS is **by model year**, not read from the TV (`os_for`): Tizen 5.0 / 5.5 / 6.0 / 6.5 / 7.0 /
8.0 / 9.0 for 2019–2025; webOS 4.5 / 5 / 6 / 22 … 26. The exact firmware needs dev mode (SSH / SDB).
The dialog lists Developer mode on first, then off, each in IP order.

Completeness: pass 1 is the TCP probe (400 ms) with an SSDP search running beside it; pass 2 re-probes
every address the ARP table knows that showed no TV ports, 1.5 s, all ports at once (a TV on weak
Wi-Fi drops the first SYN); an LG that only SSDP found is added; an LG whose multicast answer was
lost is asked directly. An Android TV with ADB off shows only a Cast name, which a Chromecast shares,
so it cannot be told apart and is not listed. One LG on both Ethernet and Wi-Fi is two addresses
and is listed twice (its SSDP description comes from the wired one).

- Names are read with no prompt on the TV. ADB/SDB would give more, but ask the TV to allow it.
- Not ready = the platform's developer mode is off; the dialog says how to turn it on. A Samsung
  TV that is ready opens the add wizard past the developer-mode guide.
- LG device names must match `^[_a-zA-Z][a-zA-Z0-9#_-]*`, so `lgDeviceName()` turns the Cast
  name into `QNED86T6A`. The address reaches the old webosbrew wizard through the `scannedTv`
  injection token, next to `cancellable`.
- A TV in standby answers nothing. /24 only. Guest or office Wi-Fi with client isolation shows
  nothing; macOS may ask for Local Network permission the first time.
- On the real network: `cargo test -p qa-tool live_scan -- --ignored --nocapture`.

#### APK Library (Install from library)

A shared set of APKs — store builds per version, older releases to go back to — that the apps
page installs from. By default it is the team's server, `http://freetv-server:8090/` (Tailscale);
"Change" in the dialog points it at another server or a folder (a Google Drive folder synced by
Drive for Desktop works). Kept in `localStorage` (`freetv-android-tv-apk-library`).

**Server.** `scripts/apk-library-server.py`, standard-library Python, no sudo. `GET /` lists the
APKs as nginx-autoindex JSON, `PUT /<name>.apk` uploads (409 unless `?overwrite=1`). Install or update it from a Mac with
`sh scripts/install-apk-library-server.sh` — it copies the script to `~/apk-library/`, starts it on
the server's Tailscale address only, and adds an `@reboot` line to the user's crontab (the user
has no sudo and no lingering, so a systemd user unit would stop at logout). The client also reads
plain nginx/Apache/`python3 -m http.server` listings, which cannot take uploads.
**If the dialog says "The library is not answering" while Tailscale is up:** the server is reachable
but the process is down (`nc -zv freetv-server 8090` → refused, `nc -zv freetv-server 22` → ok).
Re-run the install script. Until 2026-12-14 the script silently wrote an *empty* crontab on a server
whose crontab was empty (`grep -v` exit 1 under `set -e`), so the `@reboot` line never existed and
the library stayed down after the server's first reboot (it died ~2 Dec 2026, found 14 Dec).

**Commands** (`plugins/apk_library.rs`, on `adb-manager`): `apk_library_list`,
`apk_library_fetch` (downloads to the app cache, `apk-library/`), `apk_library_upload`,
`apk_manifest` (package id and versionName out of the binary manifest), `play_store_listing`.

**Four tabs.** Store / PROD is the freetv-server library — every Google-signed store build of
`tv.freetv.androidtv`, the live one marked; Add version refuses any other package. UAT (and its
debug build) and PROD (and its debug build) come from Confluence (see [Confluence Release Pages](#confluence-release-pages)); Firebase lists Firebase App Distribution releases (see [Firebase App Distribution](#firebase-app-distribution)). Each store row is the version's leading number (`1.1.50-(26010150)` reads `1.1.50`), its date
and an Install button. The date is the file's mtime on the server — an upload stamps today, so
for back-filled builds set it to the Play Console date with `touch -d`, as was done for the
1.1.x–1.10.3 store builds.

**Tailscale.** A server library that does not answer is checked for a Tailscale address
(100.64.0.0/10) on a local interface (`tailscale_state`, via `ifconfig` / `ipconfig`); when there
is none the dialog says Tailscale is down and how to turn it on. With Tailscale up it also resolves the
server's host: a name that does not resolve (Tailscale's MagicDNS answering NXDOMAIN, seen 2026-11-11 while
the IP still answered) gets its own message — toggle Tailscale, or Change to the server's Tailscale IP. The tool never runs the
Tailscale binary and never starts its app — on macOS running `Tailscale.app/Contents/MacOS/Tailscale`
opens the GUI, which is the bug the old `tailscale status` / `tailscale up` button caused.

**Uploads are named from the manifest**, `<package>-<versionName>.apk`, so CI artifacts called
`app-release.apk` do not collide and the list sorts by version. A store build and a CI build of
the same version get the same name; replacing one asks first.

**Live on Google Play.** The dialog reads the public listing (version as `[[["1.10.3"]]`, date
as `[["Jul 27, 2026",[1785141668,…` in its embedded data) and marks the library row with that
version "On Google Play". Only the live version matters to QA, so no history of inactive
releases is kept; Play Console (Test and release → Latest releases and bundles) has that.

**Install.** `adb install -r -d` (`adb_install`'s `downgrade` flag). A retail TV
(`ro.debuggable=0`) honours `-d` only for a debuggable app, so downgrading a release build still
answers `INSTALL_FAILED_VERSION_DOWNGRADE`; a different signing key (store build over a CI one)
answers `INSTALL_FAILED_UPDATE_INCOMPATIBLE`. Both open the same prompt, from **Install → From
file**, a dropped file and **From library** alike (`install-refusal.ts`, `askToReplace` in
`android-tv-apps.component.ts`): one short sentence of ours, no adb text, and three solid buttons —
green **Downgrade, keep data**, red **Delete and install**, blue **Close** (focused, so Enter
deletes nothing). Keep data is for a downgrade only; it runs `adb uninstall -k` (`adb_uninstall`'s
`keep_data`), which removes the app but leaves its data, then installs the older file. A
different signing key cannot keep data (Android keeps the old signature with the data and refuses
again), so it offers Delete and Close only. If the install after a keep-data removal fails, the
dialog says the app is gone from the TV and its data is kept. The buttons are the message
dialog's `negativeStyle: 'danger'` / `alternativeStyle: 'success'` (`btn-safe` in `_btn.scss`).
**Not tried on a real TV yet:** whether the login survives keep data depends on the app (Android
Keystore keys, or an older build reading newer data). The phone page has its own copy of this
prompt and was not changed.

#### Firebase App Distribution

The Firebase tab of the library lists the releases of a FreeTV Android app in Firebase App
Distribution and installs one through the same `adb install -r -d` path. The panel is
`FirebaseBuildsComponent` (`android-tv/library/`). The Rust side is `plugins/firebase.rs` on
`adb-manager`, with the commands `firebase_account`, `firebase_sign_in`, `firebase_sign_out`,
`firebase_apps`, `firebase_releases` and `firebase_fetch`.

- **Who can use it:** project members as the console shows them. Tester-only accounts have no
  public API.
- **Sign-in:** Google's installed-app OAuth flow with PKCE.
  - The system browser opens the sign-in page, which redirects to a one-shot listener on
    `127.0.0.1:<random port>`.
  - A webview popup is not an option: Google refuses sign-in inside embedded webviews.
  - The scope is `cloud-platform openid email`.
  - The refresh token and the email live in the keychain (service `com.smarttv.qa-tool`, account
    `firebase-refresh-token`). The access token lives in memory only.
  - When Google answers `invalid_grant`, the saved sign-in is dropped and the tab asks again.
- **APIs:**
  - Apps: `firebase.googleapis.com/v1beta1/projects/-:searchApps`, Android only, FreeTV first.
  - Releases: `firebaseappdistribution.googleapis.com/v1/projects/<number>/apps/<appId>/releases`.
    The project number is the second field of the app id.
- **Download:** `binaryDownloadUri` is signed and lasts about an hour, so `firebase_fetch` reads
  the release again right before downloading. The APK goes to the app cache, under `firebase/`.
- **OAuth client:** a "Desktop app" client in the FreeTV Firebase project, compiled in from
  `FIREBASE_OAUTH_CLIENT_ID` / `FIREBASE_OAUTH_CLIENT_SECRET` (`option_env!`).
  - Locally, export both before `npm run start` / `npm run build`.
  - CI takes them from repo secrets of the same names.
  - Without them the tab says sign-in is not configured.
  - Changing them needs a clean Rust rebuild, because `option_env!` is not tracked:
    `touch src-tauri/src/plugins/firebase.rs`.
- **One-time setup in Google Cloud for that project:**
  1. Enable the *Firebase App Distribution API* and the *Firebase Management API*.
  2. Set the OAuth consent screen to **Internal**. That limits sign-in to freetv.tv accounts and
     needs no Google verification.
  3. Create the Desktop OAuth client.

#### Confluence Release Pages

UAT, PROD/PREPROD and debug builds are published on `confluence.redge.com` (Data Center, space
`KRS`): **Releases Android TV** and **Releases Smart TV** (Samsung, LG, VIDAA), one table row per
version — Version, Release day, then cells of attached files. `plugins/confluence.rs` reads them
over the REST API (`/rest/api/content?spaceKey=KRS&title=…&expand=body.storage`) and downloads
attachments from `/download/attachments/<pageId>/<file>` into the app cache.

Auth is the user's **Personal Access Token**, Bearer. It is checked against
`/rest/api/user/current` before it is kept, and kept only in the OS keychain (`keyring`, service
`com.smarttv.qa-tool`, account `confluence-token`) — never in a file or `localStorage`, and the
frontend has no command that reads it back. A refused token brings the token form back.

On Linux the keychain is the Secret Service (GNOME Keyring / KWallet), which `keyring` reaches
only with the Linux-only `sync-secret-service` feature in `src-tauri/Cargo.toml`. Without it
`keyring` silently falls back to an in-memory mock: the token is "saved", gone by the next call,
and the token form keeps coming back. Building it needs `libdbus-1-dev`.

Rows show only the version and its release day (and a Debug tag) — the tab says what the build
is. The UI is one shared panel, `ConfluenceBuildsComponent`: it takes a page and a list of build
kinds, each a file-name pattern, and shows the newest row that carries each kind. Newest *per
kind*, not the top row — 1.28.2 on Releases Smart TV has Samsung but no LG builds.

| Where | Kinds (file name) |
|---|---|
| Android TV → library → UAT / PROD | `nodebugTesting-FreeTVUat`, `debug(Testing\|Developer)-FreeTVUat`; `release-FreeTVProd`, `debug(Testing\|Developer)-FreeTVProd`. Store / PROD is the Google-signed store library. `.aab` skipped |
| Samsung → From Confluence, tabs PREPROD / UAT | `samsung-tizen-preprod-*.wgt`, `samsung-tizen-uat-*.wgt` → the signed install |
| LG → From Confluence, tabs PREPROD / UAT | `lg-webos-uhd-preprod-*.ipk`, `lg-webos-uhd-uat-*.ipk` (UHD only; HD builds are ignored) → `installByPath` |

VIDAA is not here: its install links never change (`vidaa-presets.ts`). **There is no Samsung store
build**: Samsung re-signs a published app and offers no download of it, and a retail TV refuses
to hand an installed app back over `sdb`.

### Android Phone (ADB over USB)

`/android-phone` (`src/app/android-phone/`) has the same Apps / Info / Manage pages as the other
platforms. `PhoneStateService` polls the USB phones every 2 s while the section is open. The **current**
phone is only the one QA picked, while it is still plugged in — nothing is picked for QA, not even a single
ready phone. With none picked, Apps and Info show `PhoneStatusComponent`: adb broken (it is the bundled
sidecar, so that means a broken install: reinstall, or `npm run setup`), no phone (numbered setup steps,
keeps waiting), or the list of plugged-in phones (`<app-device-picker>`, dots from `phoneStatus()`).
A picked phone waiting for Allow or still connecting gets its card with a **Devices** back button.
Manage lists every phone. The shell owns the "Allow USB debugging?" popup.

It shows the few apps QA tests on phones. It shares the bundled adb and the install / uninstall / force-stop
commands with Android TV; what differs lives in `plugins/adb_phone.rs` (on `adb-manager`):

| Command | Does |
|---|---|
| `adb_list_usb_devices` | `adb devices -l`, only entries with a `usb:` field (TVs over TCP have none); `model:` with `_` → space. The page polls it every 2 s, so a phone appears when it is plugged in |
| `adb_list_packages_matching` | installed packages matching patterns (exact id, or a prefix ending in `*`) — no patterns means every user-installed package — with `versionName` from `dumpsys package` |
| `adb_launch_launcher` | `monkey -p <id> -c android.intent.category.LAUNCHER 1`. Android TV's `am start -a MAIN -p <id>` does not resolve on a phone without the LAUNCHER category |
| `adb_install_multiple` | one app's APKs together: `install-multiple -r -d` (one path: `install -r -d`). A `Failure [` line on stdout counts as an error even with exit code 0 |
| `adb_install_xapk` | unzips an XAPK (APKPure-style: base + split APKs, `manifest.json`, optional `Android/obb/…`) to a temp dir, installs the APKs together, pushes OBB files to the same path under `/sdcard`; returns `package_name` |
| `adb_save_logcat` | `logcat -d -v threadtime` written to the path the save dialog returned (Downloads by default, `<model>_logcat_<time>.txt`) |
| `brew_installed` | whether Homebrew is there (PATH, `/opt/homebrew/bin`, `/usr/local/bin`); without it the scrcpy popup starts with brew.sh's install command |
| `scrcpy_open` | mirrors the screen in a scrcpy window; `false` when scrcpy is not installed, and the page then shows `ScrcpyHelpComponent` with the install command for the OS |

**Live logs (Logs on each app row).** The same viewer Android TV uses, `LogViewerComponent`
(`shared/components/log-viewer/`), opened at `/android-phone/logs` with route data `logsOnly: true`,
which hides its **Network** tab. It takes `serial`, `pkg` and `name` from the URL's query params (the
TV's Logs link passes its serial the same way), streams `adb_logcat_start` (`logcat -v threadtime`,
only the lines of the app's pid) and has level, search, pause, clear and *Show tokens*.
Why no Network tab: the TV debug build writes `HttpCurlLoggingInterceptor` request lines, the phone
build does not. Checked on 2026-12-10 on a Samsung SM_S928B with `tv.freetv.mobile.android` 1.56.1 (a
release React Native build): 0 such lines, even while an episode started playing; it logs the player
config and tracking instead. **The UAT build (`.uat`) was not tested.** If a phone build ever prints
the curl lines, drop `logsOnly` from the route. `maskLine` also hides session ids
(`/sessions/<uuid>`, `sessionId=<uuid>`), which that player log carries. The Apps toolbar matches
Android TV's (Mirror screen, **Collect logs**, Screenshot, Install; the old **Pull logs** button was
removed there on 2026-12-10, the Manage page's per-phone Logs save button stays). **Collect logs** is Android TV's `CollectLogsComponent`
(`shared/components/collect-logs/`, `kind = 'phone'` for the wording): it clears the phone's log,
streams the whole device live (every app and the system, all lines kept in memory) and saves it to a
file when QA clicks *I finished testing*.

**Open manifest (Network tab, any platform).** The player (Media3 ExoPlayer on Android) fetches the DASH
manifest itself, so it is **not** a call in the list; only the app's API calls (`HttpCurlLoggingInterceptor`)
are. The address is in the `…/videos/playlist` response (`sources.DASH[0].src`, protocol-relative), and a call
whose body has that shape gets an **Open manifest** button (`manifestUrl()` in `viewers.ts`, specced; reads
the body with a pattern, since the logger can cut a long body). It opens the system browser, which usually
*downloads* the `.mpd`. Checked on a Google TV Streamer on 2026-12-17 (FreeTV 2.4.0, channel 12): the manifest
is `type="dynamic"`, `minimumUpdatePeriod` PT16S, and carries `UTCTiming` `urn:mpeg:dash:utc:http-head:2014`,
which Media3 logged once as `E DashMediaSource: Unsupported UTC timing scheme` (PREVIEW player, not the MAIN
one). **The button itself has not been clicked in the running app** — only the helper is unit-tested.

**Arrow keys and Save log (every platform's viewer, `LogViewerComponent`).** Checked in the running app on
2026-12-17 (Samsung / LG).
- **Up / Down move the selection** in the Network list to the previous / next request instead of scrolling it; Home /
  End jump to the first / last (`nextRow()`, `viewers.ts`, specced; `onRowKey` on the `.rows` box). A click on a row
  also focuses it (`pick()`): WebKit does not focus a button on click, so without that the keys never reach the list.
  Rows keep their DOM node across the 250 ms refresh (`track c.id`), so the focus survives new requests.
- **Save log** (filter bar, beside Show tokens) opens the save dialog (`plugin-dialog` + `plugin-fs`, as Collect logs
  does) and writes **what the open tab lists, all of it, not only what the filter leaves**: on **Log** the log lines, on
  **Network** every request as text (`callsToText()`: heading, then request and response as `rawText`). Network is
  saved as requests because a web TV's feed has no curl lines in the log. Tokens (Cookie, Authorization, session ids)
  are masked line by line unless *Show tokens* is on, like the screen. File name `<app>_log_<time>.txt` /
  `<app>_network_<time>.txt`; the button is off while the tab is empty and the result shows beside it.

**Network table: resize, sort, right-click (Charles' Sequence).** The logic is `network-table.ts` (specced); the
header lives *inside* the `.rows` scroller (sticky), so it scrolls sideways with the rows when the columns are wider
than the window.
- **Resize:** drag the grip on a header's right edge (`resize()`). Every column has a pixel width and a minimum; a
  trailing empty `1fr` track takes the spare room, so a border moves only its own column. Widths are per open
  viewer, not saved.
- **Sort:** click a header — ascending, descending, then back to arrival order (`nextSort()`); the arrow shows the
  state. Numbers (Code, Duration, Size) sort as numbers with an empty cell first; text ignores case; ties keep arrival
  order. **While a sort is on the list does not follow the newest request** (`flush`), since new rows land in the middle.
- **Right-click a request** (`openMenu`, selects it first, as Charles does): Copy URL, Copy cURL Request, Copy Cell Value
  (the column under the pointer, `data-col`), Save Request… / Save Response… (the body, masked unless *Show tokens*),
  Open Manifest (when the response has one), **Focus** (puts the host in the filter box), **Ignore** (adds `-host`, the
  filter's own "hide" syntax) and Delete. Not there: Repeat, Breakpoints, Map Local/Remote, No Caching — Charles is a
  proxy, the viewer only reads what the TV reports. Menu closes on click, Escape, scroll, resize and other right-clicks.
- The request rows are `.call`, **not `.row`**: Bootstrap's `.row` gives a −12 px side margin that cut the first column.
- Not tried in the real app with a live TV's feed (checked 2026-12-18 in the browser with injected requests: sort,
  resize, menu, Focus, Ignore); Save Request / Save Response and Delete are unclicked.

**Plugging a phone in** goes through adb states: `authorizing` / `connecting` / `offline` for a
moment (the card shows a spinner, "Connecting"), then `unauthorized` until someone taps Allow, then
`device`. While a phone is `unauthorized`, `PhoneApprovalComponent` pops up — the same message as
Android TV's `AdbApprovalComponent` — and the phone list closes it once the phone lists as
`device` (or is unplugged). Closed by hand, it does not reopen until the phone is re-plugged; the
card's "Allow on phone" badge reopens it.

**Install APK / XAPK** takes several files at once. APKs are grouped by the package their manifest
declares (`apk_manifest`), so the split APKs of one app go in together; each XAPK is its own
install. Apps install one after another; a refused replace (other key, release downgrade) asks to
uninstall first, per app, and one failure does not stop the rest — a summary lists each.

**The app list is every app the user installed** (`pm list packages -3`, system apps left out),
narrowed by the filter box. `PHONE_APPS` in `phone.service.ts` only gives FreeTV
(`tv.freetv.mobile.android*`, so `.uat` and any other environment suffix too) and Mizrahi Tefahot's
account app (`com.MizrahiTefahot.nh`) a name and icon; any other app is named by its package id.

**scrcpy is not bundled.** It is found on PATH and in the places a GUI app's PATH misses
(`/opt/homebrew/bin`, `/usr/local/bin`, WinGet's `%LOCALAPPDATA%\Microsoft\WinGet\Links`), and
started with `--always-on-top` (a child of the tool opens behind its window otherwise) and
`ADB=<our sidecar adb>`: Homebrew's or scrcpy's own adb is usually another version, and
two adb versions keep killing each other's server, which drops every connected TV. A scrcpy that
exits within 1.5 s is reported with its `ERROR` lines (its log goes to
`$TMPDIR/scrcpy-<serial>.log`). Install: `brew install scrcpy`, `winget install --exact
Genymobile.scrcpy`, `sudo apt install scrcpy` — <https://scrcpy.org/>.

### Logs On Samsung And LG (Network + Console in the app)

**Logs** on a Samsung or LG app row opens the same viewer Android TV uses (`LogViewerComponent`, Charles-style
Network tab and a Log tab), in the app instead of the browser. **Inspect stays** for Elements and breakpoints. The
routes are `/tizen/logs` and `/lg/logs`, with route data `feed: 'cdp'` and query params `host`, `port`, `name`, `match`.

The feed is the DevTools protocol, not logcat (a web app writes no curl lines): `cdp-session.ts` reads the TV's
`/json` list through the Tauri HTTP plugin (the TV sends no CORS headers), then opens the page's WebSocket from the
webview (`csp` is `null`, as the old stress test did). `cdp.ts` (`CdpTranslator`, pure and specced) turns
`Network.*`, `Runtime.consoleAPICalled` / `exceptionThrown` and `Log.entryAdded` into the viewer's `NetworkCall` /
`LogLine`; `pickTarget` rewrites `localhost` in the WebSocket address to the TV's.

- **Samsung:** Logs does the debug launch itself (`sdb.debug`, once: it restarts the app) and uses the port it returns.
- **LG:** Logs launches the app, then attaches to port 9998. webOS lists the app id in the target's `description`
  (`tv.freetv.portal.preprod`), not in the page URL, so `match` is the app id and `pickTarget` reads `description`.
- **Capture starts at attach**; CDP does not replay earlier requests. Bodies of media (video, audio, image, font) are
  not read, a body over 10 MB is cut (the home page's `sections/main` and
  `products/available/list` are over 2 MB), and a body the TV has already dropped is left empty. WebSockets, SSE and
  worker or iframe requests are not captured. Levels map console to I / D / W / E, so the Log filter's V has nothing.
- **Console** (`cdp.ts`): `console.*` goes through the browser's own format (`%s %d %i %f %o %O %j`, `%c` dropped),
  `console.error` / `trace` / `assert` carry their stack as the rows after them, `console.group` indents what is
  inside, an uncaught error is one row a line (its own stack), and a thrown string is shown as `Uncaught "…"`.
  Objects are one line from their preview (no expanding); there is no input line. Messages the page wrote before
  attaching arrive too (`Runtime.enable` replays them, seen on the LG, not tested on its own).
- **Type filter** (Network tab, web TVs only): All / API / Media / Images / Analytics / Other, by `callKind()` in
  `cdp.ts`. Compared with DevTools on an LG (2026-12-23), no request or console call was missing; what differed was
  that about 30 API calls sat among manifest polls, images and analytics posts.
- **Console objects are whole:** `expandArgs` asks the page for the JSON of each plain object or array
  (`Runtime.callFunctionOn`, cut at 20,000 characters); console lines queue behind it so they stay in order.
- **Reload app** (web TVs): `Page.reload` on the same session, so the startup requests are listed.
- **Search box, every tab and platform** (`console-filter.ts`, specced): a word after `-` hides the lines or
  requests holding it (`player -[events] -npaw`); plain words are matched as typed. The Log tab has **Collapse
  repeats**: runs of the same message, numbers aside, fold into one row with `×N` (the LG's `[events] time …` every
  350 ms goes from 1000 rows to 1). A web TV's level list starts at D (the console has no Verbose).
- **Checked on 2026-12-17** against an LG at `192.168.50.52` (FreeTV preprod): Network list with headers, Log with
  console lines, `-word` and Collapse repeats on the live stream, in the browser pane with a mocked Tauri layer.
  **Not seen live:** stack rows and groups (that page logged no `console.error` in the minutes watched; specs only),
  the button in the real Tauri window, and Samsung on a TV.

### LG WebOS (Luna API)
- **Connection:** SSH port 22 / 9922, Ed25519 key auth
- **App format:** IPK
- **Architecture:** SSH connection pool (`conn_pool/`, `session_manager/`) via `libssh-rs`; Luna
  service calls over SSH
- **Status:** Fully functional; planned migration to `DeviceProvider` interface

#### Removed On 2026-12-06 (code cleanup)
The LG **Files**, **Terminal**, **Debug** and **More** screens had no link left in the shell and are
gone, with `RemoteShellService`, `RemoteLogService`, the `remote-shell` and `lg-remote` Rust plugins
(SSAP remote control and its webOS 26 pairing workaround), the Homebrew repo browser
(`AppsRepoService`, channel / details dialogs) and the xterm packages. The Homebrew Channel *install
path* stays (`installByPath`, `getHbChannelConfig`, `hbchannel-remove`). Get any of it back from git
history.

#### Inspect Opens The App First

`AppsComponent.inspectApp(id)` (the row's **Inspect**) opens the TV's own inspector at `http://<tv>:9998`,
which lists only apps that are *running*. So a closed app used to show nothing there. Now Inspect asks
`AppManagerService.isRunning()` (`luna://com.webos.applicationManager/running`; `null` when the TV does
not answer), launches the app unless it is known to be running, then polls up to 10 s for it to appear
before opening the inspector. The button shows **Opening** meanwhile. Launching an already open app only
brings it forward, so an unknown answer counts as closed. **Not yet tried on a real LG TV** — the `running`
method and its `running: [{id}]` answer are from the webOS API, not observed here.

#### Environment Icons After Install
`AppManagerService.applyEnvironmentIcons()` runs as the last install step and overwrites the
`icon` / `largeIcon` files of every sideloaded FreeTV build over SFTP with the badged icon for its
environment (see [Environment Icons](#environment-icons)).

Developer partition only, and best-effort — an unmapped environment or a failed write leaves the
packaged icon. It re-runs on every install because installing the IPK puts the packaged icon back.

It walks the whole developer list rather than the app that was just installed: appinstalld does not
reliably report a `packageId`, and reinstalling the same version is invisible to a before/after diff
of the app list, so neither identifies the app well enough to rely on. Walking the list also repairs
an app whose earlier stamp failed. Each run logs one of `[Install] Stamped environment icons: …`,
`[Install] No installed app matches a bundled environment icon`, or `[Install] Could not stamp …` —
start there when an icon does not turn up.

**Missing icon files are repaired first, for any sideloaded app** (`repairMissingIcons`). webOS
file names are case-sensitive and the IPK tooling does not check them: Cellcom TV (1.0.0, 1.0.1)
ships `largeicon.png` but declares `largeIcon.png`, so the launcher finds no icon and draws a
maroon `iconColor` tile with no logo. For each developer app whose `appinfo.json` names an icon the
folder lacks (`missingIcons()`, `src/app/shared/webos-icon-repair.ts`), the file is created — from
the app's bundled brand artwork (`brandIcon()`, which then also replaces its other declared icons so
both tiles match), otherwise from the file that differs only in case. Logged as
`[Install] <id>: created largeIcon.png (was largeicon.png) from …`. Like the stamp, it has to
re-run after every install, since installing the IPK takes the file away again.

### Environment Icons

Every FreeTV build ships the same green icon, so two of them side by side — on a TV's home screen,
or in our own app list — are indistinguishable. `src/app/shared/app-environment-icons.ts` maps the
environment `appEnvironment()` reports onto the badged icon for that platform:

| Environment | webOS (`assets/lg-icons/`) | Android TV (`assets/android-tv-icons/`) |
|---|---|---|
| PreProd | `freetv-lg-preprod-icon.png` | `freetv-atv-preprod-icon.png` |
| PreProd Test, Test | `freetv-lg-prod-test-icon.png` | `freetv-atv-prod-test-icon.png` |
| UAT, Prod on UAT | `freetv-lg-uat-icon.png` | `freetv-atv-uat-icon.png` |
| Prod | `freetv-lg-store-icon.png` | `freetv-atv-store-icon.png` |
| *(no marker)* | — | `freetv-atv-store-icon.png` |
| **2.0 rewrite** | `freetv-lg-2.0-icon.png` | `freetv-atv-2.0-icon.png` |

The two families are byte-identical artwork, kept one folder per platform so QA can redraw one
without disturbing the other. **Tizen is not in this table** — its badge carries the build version,
so it is drawn at install time from `assets/tizen-icons/freetv-tizen-base-icon.png` rather than
picked from a bundled file. See [Environment Icon At Install](#environment-icon-at-install).

FreeTV builds only — every bundled icon is a FreeTV one. An environment with no icon of its own
(Staging, QA, Debug) is left alone.

Only icons drawn in the current style are referenced: the logo large in the middle with one wide
badge, white-outlined, below it. `freetv-atv-prod-icon.png` and both files under
`lg-icons/previews/` are the older style — small badge tucked into a corner — and are deliberately
unused, which is why a prod build takes the STORE icon on both platforms. `freetv-lg-uat-icon.png`
was in that older style too and has been replaced with the current one.

The 2.0 row is the `version2` field, matched on app id rather than environment: the rewrite ships
as `com.freetv.smarttv` (webOS, Android TV) and `Plusdrie00.FreeTV` (Tizen), carries no environment
marker, and has its own artwork — dark ground with a gradient logo, taken from the app repo's
`platforms/lg/icon.png` — rather than a badge over the 1.x icon. A 2.0 build that *does* carry an
environment marker keeps that environment instead.

The unmarked row is the `unmarked` field of each platform's `IconFamily`. What QA installs on an
Android TV is prod or uat and only uat carries a marker, so an unmarked FreeTV APK —
`tv.freetv.androidtv` — is the prod build and gets the PROD badge. webOS has no such default: there
the icon is written to the TV, and an unmarked build there is the Content Store one. Tizen follows
webOS for the same reason — the icon becomes the app's real icon, so an unmarked build keeps the
artwork it shipped rather than being labelled on a guess.

Where the icon is applied differs per platform, because what each one lets us write differs:

#### App List Icons (our list, not the TV)

Samsung and Android TV show **every app the TV reports** — Samsung from `0 vd_applist` (under two dozen
on a retail set), Android TV from the launcher query. They
used to keep only the brands `isKnownApp` matched, which silently hid whatever QA had just
installed — `13+` among them. That whitelist is gone from `src/app/shared/known-apps.ts`, which
now only supplies the FreeTV-first sort (`isPriorityApp`) and `appEnvironment`. LG lists
sideloaded (developer) apps only.

The Tizen list draws bundled artwork per app — Disney, Netflix, yes+, HOT and the rest — because
webOS's approach does not port: a retail Samsung TV refuses `sdb pull` from
`/opt/share/webappservice/apps_icon/`, and its `sdb shell` is the restricted `vd_*` one with no
`cat`, so the app's real icon is unreachable. `src/app/shared/app-brand-icons.ts` matches on a
brand pattern rather than an id table, because the ids differ per platform and per store listing
(`Di0N6xZMEA.disneyplus` on Samsung, `com.disneyplus` on Android TV) while the brand in the id or
title does not. Artwork lives in `assets/brand-icons/`.

A FreeTV row is the exception: it renders the same badge the install writes, from the version the
list already fetched, so two PreProd builds are as distinguishable in our list as on the TV.

| Platform | Where | What | When |
|---|---|---|---|
| webOS | the app's `icon` / `largeIcon` files on the TV, over SFTP | bundled PNG per environment | after every install |
| Tizen | `icon.png` inside the WGT, before signing | drawn, `PREPROD-1.26.0` | during install |
| Android TV | nowhere on the device — our app list only | bundled PNG per environment | n/a (the APK's banner is baked in) |

### Apple TV (Xcode `devicectl`)

**Mac only, and Xcode must be installed.** Everything goes through `xcrun devicectl` (Xcode 699.4 checked),
from `plugins/apple_tv.rs` (commands `atv_*` on `adb-manager`); no new crate, no bundled tool. On Windows
and Linux the platform is hidden. Without Xcode every command answers "Apple TV needs Xcode. Install it
from the App Store, open it once, then try again." Xcode does not have to be open while QA Tool runs
(**not proven** — Xcode was open during every check).

**Builds come from TestFlight**, so there is no Install button: the Apps toolbar has **Open TestFlight**
(launches `com.apple.TestFlight` on the TV) beside **Collect logs** and **Screenshot**. There is no screen
recording (built, then removed on 2026-12-17 at QA's request).

Test TV **gen4**: `Apple TV 4K (4th generation)`, `AppleTV18,1` (A3593), tvOS 27.3 (24K312), on Ethernet.
Checked 2026-12-17:

| What | Command | Result |
|---|---|---|
| Device list | `devicectl list devices -j <file>` | ✅ entries with `deviceType: appleTV` that are not `reality: simulated`; `tunnelState: connected` = reachable. Polled every 5 s while the section is open (a tick is skipped while the previous call, up to 30 s, is still running). **An idle TV drops its tunnel** (`disconnected`, and `reality` / `marketingName` are then missing), and any devicectl call to it brings it back within seconds — so the Apps and Info pages always try, say "isn't reachable" only when the call fails, and refresh the list when it works |
| Details | `device info details` | ✅ name, model, tvOS + build, serial, UDID, developer mode |
| Apps | `device info apps --include-all-apps` | ✅ only `removable: true` are shown (the user's apps). **Without `--include-all-apps` only 2 come back** |
| Launch | `device process launch --terminate-existing <bundleId>` | ✅ ~0.5 s |
| Kill | `device info processes` → pid → `device process terminate --pid --wait-timeout 5`, then `--kill --wait` on error 10015 (still running); error 10014 (already gone) counts as done | ✅ 3 of 3 on gen4. A bare `terminate` only sends SIGTERM and returns: FreeTV was once still running 2 s later. Prod and UAT FreeTV both run as `FreeTV.app/FreeTV`, so the pid is found by the **full bundle path**, skipping `/PlugIns/` (app extensions) |
| Screenshot | `device capture screenshot --destination x.png` | ✅ 4K **HDR 16-bit, ~29 MB**, so it is turned into a 1080p JPEG (`sips … -Z 1920`, ~0.2 MB) in Downloads, `<name>_screenshot_<YYYY-MM-DD_HH-MM-SS>.jpg`. The first capture after pairing can fail (`CoreDeviceError 25004`): retried once. The Settings pairing screen captures black |
| Collect logs | Instruments: `xcrun xctrace record --device <udid> --template Logging --all-processes --output x.trace`, stopped with SIGINT, then `xctrace export --xpath '…table[@schema="os-log"]'` → text, **streamed**: `export_log` reads the export's stdout in chunks, cuts it into `<row>…</row>` (`drain_rows`, on bytes) and writes the file itself, so a long session is never held in memory or sent through the IPC (cap 10 min) | ✅ on gen4: 8 s → 6,948 lines, 794 from FreeTV. Starts in ~2 s (the very first run on a TV took over a minute), saves in ~1 s. The shared Collect logs dialog in its recording mode (`LogSource.finish(path, filter)`): no live lines; it shows **Starting…** (buttons off) until `atv_log_start` answers, then *Recording*; the file is written when QA presses *I finished testing*; it starts empty, so nothing older is kept. **The recording takes every process on the TV, so the file is filtered when it is saved** (`LogFilter`, `atv_log_finish(path, filter)` → `{kept, total}`, told to QA afterwards): **From** FreeTV only (default; both builds are the process `FreeTV`, named from the bundle folder by `atvProcessName`) / My apps / Everything, **Show** Everything / Network / Requests only (`ATV_LOG_VIEWS`, topics = starts of `<subsystem>:<category>`, `LogFilter.topics`), **Level** everything / no Debug or Info / Error and Fault only, **Contains** any text. **Network lines exist but carry no URLs** (checked on gen4, 2026-12-17, a 30 s recording with FreeTV launched: 3,696 FreeTV lines, 1,652 of them CFNetwork / `com.apple.network`): `com.apple.CFNetwork:Summary` is one line per request (`summary for task success {response_status=200, protocol="h2", domain_lookup_duration_ms, connect_duration_ms, secure_connection_duration_ms, request_bytes, response_bytes}`; also `summary for redirection` with its 302, and `summary for unused connection`), 91 of them here; `com.apple.network` is connection, TLS (`boringssl`) and DNS detail. A host is `Hostname#<hash>:443` or `<private>`, never a name, and there are no paths, headers or bodies, so *which endpoint* needs a proxy (Charles; not possible on an unsupervised TV, see below). Real-trace check: `ATV_TRACE=x.trace cargo test -p qa-tool export_network_from_a_real_trace -- --ignored --nocapture`. `xctrace export` cannot filter rows itself: its XPath matched nothing by process (checked 2026-12-17), because the XML writes a process in full only the first time and refers back with `ref="…"` after. `parse_oslog`'s regexes were once compiled on every call — 1.9 ms a row, 13 s for 7,000 lines and 131 s for 70,000 (release build); compiled once (`LazyLock`) it is 0.36 s and 3.6 s. A recording still running when the app exits is killed and its trace deleted (`RunEvent::Exit`, `discard_recording_now`). Lines read `<time since start> <process (pid)> [<subsystem>:<category>] <<type>> <message>`; `<private>` values stay hidden. Apple Configurator's `cfgutil syslog` was tried first and dropped: it lost a TV paired through Xcode's Device Hub and could not pair it again |
| Remove | `device uninstall app <bundleId>` | **not tried** on a TV. The page reloads the list after it and, if the app is still there, says to delete it on the TV |
| App icons | `device info appIcon -d <udid> --app-bundle-id <id> --destination x.png` | ✅ gives the app's real icon (UAT FreeTV: a **1280×768 landscape** PNG, 0.47 MB, 2026-12-17), so it would need cropping for the square row frame — **not used yet**. `cfgutil get-app-icon` failed for every app. The rows still use the Android TV badged icons for FreeTV (unmarked = prod = store icon) and the brand icons for the rest |

**Pairing is Xcode's** (Manage → Add new device shows these steps and closes itself when the TV appears):
1. On the TV: Settings → Remotes and Devices → **Remote App and Devices** — the TV only advertises for
   pairing while this screen is open.
2. Xcode → Devices (⇧⌘2) → the TV → **Pair** → type the code the TV shows.
3. On the TV: Settings → Privacy & Security → **Developer Mode** → On (the TV restarts).

Apple Configurator's pairing is separate: `devicectl` does not see a TV paired only there.

**Configuration profiles go in with `devicectl`, signed** (checked on gen4, unsupervised, 2026-12-17):
`security cms -S -N "<Apple Development identity>" -i x.mobileconfig -o signed.mobileconfig`, then
`xcrun devicectl device profile install -d <udid> --type configuration signed.mobileconfig`. An unsigned
file is refused ("CMS/PKCS#7 envelope is invalid", error 22104). The profile is only *transferred*: QA
approves it on the TV in Settings. A profile with a Global HTTP Proxy payload was transferred and then
never appeared on the unsupervised TV; the same Charles root certificate alone installed. Check with
`devicectl device profile list -d <udid> --type configuration`.

**Not tried:** the Collect logs dialog's filter controls by hand in the running app, a recording longer than a few minutes (how long `xctrace export` takes on a big trace is unmeasured), Remove, `devicectl manage pair` (pairing from a terminal), a second Apple TV, a TV in
deep sleep, network logs.

**Network logs (Charles) are not possible on an unsupervised TV.** A Global HTTP Proxy profile installs only
on a supervised device (`cfgutil install-profile` answers 625), and supervising erases the TV (Apple
Configurator → Prepare). Postponed.

The platform logo `assets/platform-logos/apple-tv.webp` is the same style as the other five: 512 px, transparent corners, dark rounded square with the cyan edge (replaced the placeholder on 2026-12-17).

### VIDAA TV (Hisense)

Install, list, Launch, Close and Remove work, and were verified on our U9 test set on 2026-10-06.
Logs and Inspect do not, because the TV's DevTools port is closed. Design, protocol, research and
open questions are in [VIDAA (Hisense) — Implementation Plan](#vidaa-hisense--implementation-plan).

- **Connection:** the TV's DevKit app → *Connect to PC* shows a 6-character code. The `vidaa`
  plugin (`plugins/vidaa.rs`) trades it for a session on VIDAA's DevKit relay. There is no browser,
  no partner login, and no LAN connection to the TV: both sides reach the relay over the internet.
- **App format:** none. A hosted app is an app URL plus an icon URL; the TV names it `debug-<AppName>`.
- **UI:** `src/app/vidaa/`:
  - the code field and connection state
  - an **Install App** form for any URL, with a quick-fill for the FreeTV PreProd / UAT / Prod builds (`vidaa-presets.ts`)
  - Launch / Close / Remove per row
  - an Info tab with TV_INFO and the DevKit log

  The session lives in Rust and survives page navigation. It does not reconnect by itself:
  after a drop the page asks for a new code.
- **Close** launches a `data:` page that calls `window.close()`. DevKit has no close command, but
  launching any URL replaces the app on screen, and a page that closes itself hands the screen back
  to the launcher. It closes whatever is on screen, because the TV runs one web app at a time.
- **Debug / logs: Inspect → Chrome DevTools (Console, Network, Elements) without the TV's port.** The
  TV's own DevTools port (9226) is closed on our set, so `plugins/vidaa_devtools.rs` serves the app
  instead:
  - **Installs are always direct.** The TV's app entry points at FreeTV's own URL, so the
    installed app opens without the Mac or DevKit. An earlier "With DevTools" install option, which
    stored the proxy's URL on the TV, was dropped for that reason. Rows that still carry such a URL
    show **Needs Mac**.
  - **Inspect is per session and installs nothing.** It launches the build once through
    `http://<this-mac>:<port>/apps/…` (DevKit launches any URL) and opens DevTools on it. The port
    is 8765 for `uat-web.freetv.tv` (PreProd, UAT) and 8766 for `web.freetv.tv` (Prod), or any free port
    when that one is held (a second QA Tool). Opening
    the app from the TV again runs it directly. Inspect needs the TV on this Mac's network.
  - That listener is a **reverse proxy**: every request goes to the real host, so page, JS and
    `/api` share one origin, as on `uat-web.freetv.tv`.
  - The only change is to the app's `index.html`: its own origin becomes the proxy's, and
    **Chii's `target.js`** is injected first in `<head>`. Chii is MIT, from github.com/liriliri/chii,
    and its DevTools frontend ships as an app resource (folder `vidaa-devtools/`, copied from the `chii` npm devDependency by `tauri.conf.json`).
    `target.js` speaks the DevTools protocol from inside the page (chobitsu). The same listener
    relays it at `/__devtools/target/<id>` ↔ `/__devtools/client/<id>?target=<id>`.
  - Once the page attaches, Inspect opens `…/__devtools/front_end/chii_app.html?ws=…` in the default
    browser. Use Chrome or Edge.
  - **Limits:**
    - Network lists JS requests (XHR / fetch: the API, the player's segments), not images or CSS.
    - No breakpoints in Sources.
    - The app runs from `http://<mac>`, so DRM and https-only features may behave differently.
      Confirm such bugs on a normal install.
  - Verified on our U9 set on 2026-10-06: live Console (FreeTV logs and uncaught errors with
    stacks), Network (160 requests, including `live.livx` segments) and Elements.

#### Saved TVs And The Add Wizard

VIDAA works like the other platforms: saved TVs (`VidaaStateService`, `localStorage`
`smart-tv-qa-vidaa-devices`: name, ip, port 36669, mac), a Manage page (`vidaa/devices/`), the device picker
on Apps and Info, Scan devices (36669 open; name from the UPnP descriptor on `:18400`), Check connection
(reads the app list), **Pair with a PIN** on a saved TV's row (every pairing uses a new client id) and saved TVs on the Home stage. Nothing is selected until QA picks.

The wizard (`vidaa/wizard/`): prepare the TV → **DevKit code** (6 characters; fills the IP; can be skipped)
→ name and IP (MAC from the ARP table, `lan_mac`; typed only when
that fails) → client certificate and key (once per computer, paths only; checked with `vidaa_mqtt_check`) →
PIN (always asked for; when a saved token for that MAC still works, **Keep the saved pairing** skips it).

**The DevKit code stays per session** and cannot be saved. After a restart the Apps page asks for it again, only for
Install, Kill and Remove, and "Connect once with a DevKit code" works without certificate files.

**Connection file** (Manage → ⋯ → Export / Import, `plugins/vidaa_file.rs`): the saved TVs, the certificate,
the private key and each TV's token in one JSON, written owner-only. Import copies the certificate into the
app data folder, so no wizard and no PIN. It holds secrets: never commit it. **Not tried:** a token used from a
second computer, and what happens to the other copy when one renews it.

#### Local MQTT Link (all installed apps)

Plan: `docs/vidaa-all-apps-plan.md` (`plugins/vidaa_mqtt.rs`, on the `vidaa` plugin). `vidaa_mqtt_pair_start`
makes the TV show its PIN, `vidaa_mqtt_pair_pin` trades it for tokens, `vidaa_mqtt_apps` logs in with the token
(renewing it a day ahead) and returns `applist`; `vidaa_mqtt_check` only connects. Tokens: app data
`vidaa-mqtt/token-<MAC>.json`, mode 0600. TLS with the client certificate (PEM, unencrypted key), no server
verification; never commit the files. The connect check, pairing and the app list passed on a real TV
(43E70QEVS, 2026-12-31). **Launch over MQTT is checked only against a fake broker.** Kill, Remove and Install
need DevKit. The Apps page merges DevKit's list with `applist` by id (`vidaa/merge-apps.ts`); store rows get
Remove where `isunInstalled` is true: DevKit `UNINSTALL_APP` with the store `appId`, its answer ignored, success
only when `applist` no longer has it (`listWithout`). Tests: `live_mqtt` (`VIDAA_IP`, `VIDAA_CERT_FILE`,
`VIDAA_KEY_FILE`) and `live_pair` (a broker on `127.0.0.1:36669` that accepts PIN 1234), both `--ignored`.

### TV DevTools On 9226 Is Open (2026-12-31)

This replaces the "closed" findings elsewhere in this file. After **Open DevTools** (DevKit / Developer app →
Advanced Features) port 9226 answers on our 43E70QEVS (Chrome 111). The TV has to be unplugged only the first
time; while the button reads Close DevTools the port is open.
**Inspect** on a DevKit-installed row opens the TV's own inspector
(`http://<tv>:9226/devtools/inspector.html?ws=…`, pages from `vidaa_tv_pages`), starting the app first; with the
port closed, a FreeTV build falls back to the proxy described above. **Not yet tried from the app.** `/json/list` shows DevKit-installed apps
(FreeTV PreProd), not store apps (YouTube gave no target). `Page.captureScreenshot` returns a real 1920x1080
PNG in about 1.2 s; where the page draws nothing (the video plane) it is transparent. **Screenshot** on the VIDAA Apps toolbar (`vidaa_screenshot`,
`plugins/vidaa_screenshot.rs`) saves a JPEG to Downloads (a PNG is transparent
at the video; JPEG makes it black); no DevKit code needed.

### Devkit Install — App And Icon URLs

FreeTV on VIDAA is a hosted web app: the devkit installs it from an app URL plus an icon URL, with
nothing packaged. These are the pairs QA installs with:

| Environment | App URL | Icon URL |
|---|---|---|
| PreProd | `https://uat-web.freetv.tv/apps/smarttv/preprod/hisense/index.html` | `https://raw.githubusercontent.com/boris-sionov/qa-tool/main/src/assets/lg-icons/freetv-lg-preprod-icon.png` |
| UAT | `https://uat-web.freetv.tv/apps/smarttv/web/index.html` | `https://raw.githubusercontent.com/boris-sionov/qa-tool/main/src/assets/lg-icons/freetv-lg-uat-icon.png` |
| Prod | `https://web.freetv.tv/apps/smarttv/web/index.html` | `https://raw.githubusercontent.com/boris-sionov/qa-tool/main/src/assets/lg-icons/freetv-lg-store-icon.png` |

The icons are the webOS badged ones (see [Environment Icons](#environment-icons)), served from this
repo's `main` — renaming or moving those files breaks every Hisense install that points at them.
TVs installed before the repo was renamed point at `boris-sionov/smart-tv-qa-tool`, which GitHub
redirects; a later repo called `smart-tv-qa-tool` would take those URLs over.

FreeTV hosts no icon of its own for these builds. `uat-web.freetv.tv` answers **every** unknown path
with the app's index page and a 200, `icon.png` included, so a 200 there proves nothing — check the
`Content-Type` is `image/png`. The only real images next to each build are the unbadged
`1280x720-logo.png` / `1920x1080-logo.png`.

---

## Sidecar Binaries

`tauri.conf.json` declares `externalBin: ["binaries/adb", "binaries/sdb"]`. Tauri resolves these
per **target triple**, so `src-tauri/binaries/` must contain e.g. `adb-aarch64-apple-darwin`,
`sdb-x86_64-pc-windows-msvc.exe`. A build fails with "binary not found" when the triple for the
current target is missing — `npm run setup` fetches the host ones; CI copies/duplicates them for
cross-compiled targets (see `.github/workflows/release.yml`).

### Building On Linux ARM64 (e.g. Asahi Ubuntu)

Checked on Ubuntu 26.04 arm64, 2026-11-04. Build deps, all from Ubuntu's own repositories:

```bash
sudo apt-get install -y build-essential pkg-config cmake perl file libssl-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev libxdo-dev libdbus-1-dev rustc cargo nodejs npm adb
```

- **adb:** Google publishes no arm64 Linux platform-tools, so `download-adb.sh` fetches an x86_64
  binary that does not run. Use Ubuntu's: `cp /usr/bin/adb src-tauri/binaries/adb-aarch64-unknown-linux-gnu`.
- **sdb:** Samsung publishes x86_64 only. `download-sdb.sh` still places it, which the build needs,
  but it cannot run without x86 emulation — **Tizen does not work on an ARM Linux host.**
- **Build** only the `.deb` (`npm run build -- --bundles deb`); AppImage needs linuxdeploy for arm64.
- **Install:** the `.deb` puts the sidecar at `/usr/bin/adb`, which Ubuntu's `adb` package owns, so
  `apt install` refuses. The files are identical, so `sudo dpkg -i --force-overwrite <deb>`. Removing
  the app later deletes `/usr/bin/adb`; `sudo apt install --reinstall adb` puts it back.
- Logs: `~/.local/share/com.smarttv.qa-tool/logs/qa-tool.log`.

---

## CI

- `.github/workflows/build-verify.yml` — build on push/PR to `main` across Linux, macOS, Windows
  x64 + Windows ARM64.
- `.github/workflows/release.yml` — on published release (or manual dispatch), builds all targets
  (Windows x64, Linux x86_64 + ARM64, macOS universal) with `--features=vendored-openssl` and
  attaches bundles to the release.
  **One installer per OS, two variants (QA Tool, Lite) = 8 files** — it was 26 (changed 2026-12-06,
  because nobody could tell which to download): Windows `-setup.exe` only (`--bundles nsis`; the
  `.msi` does not run `installer-hooks.nsh`, so no VC++ runtime or firewall rules), Linux `.deb` only,
  macOS `.dmg`. Dropped: Windows 32-bit and ARM64, `.msi`, `.rpm`, `.AppImage`. To bring one back, add
  its target or format to the matrix / `--bundles` and to the `case` in "Name Installers By Platform".
  A local `npm run build` still makes every format in `tauri.conf.json` (`targets: all`).
  Each installer is renamed `QA-Tool_<version>_<platform>` first (`windows-x64`,
  `macos-intel-and-apple-silicon`, `linux-x86_64`, `linux-arm64`), since Tauri names bundles by
  architecture alone. The `notes` job then appends a "Which file do I need?" table to the release
  notes (once; skipped if the notes already have it).
- **Download page** — `site/index.html`, published at `https://boris-sionov.github.io/qa-tool/` by
  `.github/workflows/pages.yml` (only `site/`, never `docs/`, which holds internal specs). Layout, as
  Zed (Stable / Preview) and VS Code do it: a home view with two equal choices, **QA Tool** and
  **QA Tool Lite**, each linking to `#full` / `#lite`; those views show four tiles (Windows, Mac,
  Linux, Linux on ARM), the visitor's own highlighted. One file, hash routing, no build step.
  It reads `api.github.com/.../releases?per_page=5` in the browser, so a new release needs **no
  deploy**; the workflow runs only when `site/` changes. It finds each file by the name ending in
  `PLATFORMS` (`_windows-x64-setup.exe`, `_macos-intel-and-apple-silicon.dmg`, `_linux-x86_64.deb`,
  `_linux-arm64.deb`) and the variant's prefix (`QA-Tool_`, `QA-Tool-Lite_`): **rename a release file
  or add a platform and `PLATFORMS` / `VARIANTS` must change too.** A release is published before its
  installers are attached, so each tile uses the newest release that has the file and the page says
  the newer one is still building. API failure or rate limit (60/h per IP) falls back to a link to
  the releases page. `site/icon.png` and `site/logos/` are copies of `src-tauri/icons/128x128@2x.png`
  and `src/assets/platform-logos/`; re-copy them if the artwork changes.
  One-time setup (done 2026-12-06): Settings → Pages → Source = GitHub Actions
  (`gh api -X POST repos/boris-sionov/qa-tool/pages -f build_type=workflow`). The Mac and Windows
  "not signed" steps on the page go away only when the builds are signed.

---

## Progress Dialog

Install flows (Samsung, Android TV, Android Phone) show **one title and one bar**, no step list and no
timings: `dialog.update('Installing on the TV', percent)`. Samsung's percent is a time model, not a
stage count (`tizen_install_signed`): preparing ~7 s, the push is the package size over the speed
measured while sending (assumed 1.5 MB/s at first), the TV's own install ~4 s. The step list below
still exists for flows that want it.

## Progress Dialog Step List

`src/app/shared/components/progress-dialog/progress-dialog.component.ts`

```typescript
dialog.setSteps([{key: 'step1', label: 'Step One'}, ...]);
dialog.update(message, percent, stepKey);  // advances active step
dialog.fail(stepKey);                      // marks step red ✕
```

Step states: `pending` → `active` (spinner) → `done` (✓) → `failed` (✕).

---

## Design System

Glassmorphism dark theme. Colors: background `#0F172B`, primary `#5B9FF5`, danger `#FF6B6B`,
success `#4ADE80`, text `#FFFFFF` / `#A8B8CC` (secondary). Blur effects, 12–20px rounded corners,
smooth transitions.

---

## Platform Status

| Platform | Status | Protocol |
|----------|--------|----------|
| Samsung Tizen | ✅ Full — install, launch, kill, inspect, stress test | SDB + tz CLI |
| Android TV | ✅ Full — install, launch, kill, device info | ADB (Rust sidecar) |
| LG WebOS | ✅ Working — install, launch, kill, inspect, stress test | SSH + Luna API |
| VIDAA (Hisense) | ✅ Working — install, launch, close, remove (no logs / inspect yet) | VIDAA DevKit relay (WebSocket) |
| Android Phone | ✅ USB phones: FreeTV + Mizrahi apps — install, launch, kill, remove, logcat, scrcpy mirror | ADB over USB |
| Apple TV | ✅ Mac only — list, launch, kill, screenshot, open TestFlight, device info, collect logs (Instruments; checked on gen4 from the backend, not yet through the app; remove untried; no install) | Xcode `devicectl` |

---

## Open Work

| Priority | Item | Notes |
|----------|------|-------|
| Now | One-click ADB setup (Android) | Check adb, **Install ADB** button, add to PATH; likely fixes Android on Windows (bundle lacks `AdbWinApi.dll`) — plan in `docs/superpowers/specs/2026-11-05-adb-setup-design.md` |
| Now | VIDAA logs / Inspect | Ask VIDAA via the PEM to open DevTools (9226) — [questions](#vidaa-hisense--implementation-plan) |
| Soon | LG WebOS into `DeviceProviderFactory` | Wrap `RemoteLunaService` / `RemoteCommandService` in `WebOSProvider` |
| Soon | Screenshot from Samsung TV | `sdb shell 0 screencapture` + `sdb pull` (not on all firmware), or CDP `Page.captureScreenshot` on a debug build |
| Later | Persistent device state | Stop wiping on startup |
| Later | Mac .dmg distribution build | |

---

## VIDAA (Hisense) — Implementation Plan

Status: **phases 1 and 2b shipped. Install, launch, close and remove work on our TV. Logs and Inspect wait on VIDAA** (October 2026). Goal: the same per-app **Launch / Close** buttons,
install and logs that Tizen, LG and Android TV have, for FreeTV on a Hisense VIDAA TV.

### How QA does it by hand today

1. On the TV: open the **DevKit** app (VIDAA App Store → focus the search button without pressing OK,
   type `2775379`; a per-TV secure code from the VIDAA contact unlocks it) → **Connect to PC**. The TV
   shows a 6-character **Connection Code** and the DevKit Web URL.
2. On the PC: open `https://partner-doc.vidaa.com/vdocs/more/devkitweb.html`, sign in with the VIDAA
   partner account, enter the connection code.
3. Tabs **Index / App Sideload / Logger**. App Sideload lists the installed apps and has the install
   form: AppUrl (+ **Launch**), Type, AppName, IconUrl, configUrl, **Install**, **Clear**. The URL/icon
   pairs QA uses are in [Devkit Install — App And Icon URLs](#devkit-install--app-and-icon-urls).

### Our test TV

| | |
|---|---|
| Model | `43E70QEVS_10` |
| VIDAA | `U09.60`, firmware `V0000.09.60W.Q0612(release)` |
| Platform | `MTK9603_EU_A` |
| LAN IP | `192.168.50.234` |

First port probe from the QA Mac (October 2026, DevKit connected, FreeTV **not** confirmed in the foreground):
- the TV answers ping
- **36669 (MQTT) is open**
- 9222 / 9223 / 9224 / 9226 / 9229 all refuse

A second probe returned the same result. A *refused* TCP connection means nothing is listening on the
port, so this is not the "direct HTTP access is deprecated" caveat in the official docs. The VIDAA
docs say some models ship with the port closed and that VIDAA opens it on request. Unless phase 0
shows it opening while a sideloaded app runs, **ask VIDAA through our PEM (partner manager) to enable
DevTools on this set.**

### Research findings

**DevKit Web is a thin client over a public WebSocket relay, which we can call directly. It was
read from its JS and exercised on our TV on 2026-10-06.**
- **The documentation pages need the partner login; the API does not.** Every `*.html` under
  `partner-doc.vidaa.com/vdocs/` redirects to the VIDAA partner OAuth login (WordPress + reCAPTCHA).
  The DevKit SPA's JS chunks under `/vdocs/assets/js/` are public: `app.<hash>.js` holds the whole
  partner documentation, and the DevKit components are `DevKitWeb-*` chunks (`Home` = 15,
  `AppInstaller` = 29, `TvManager` = 20, `Logger` = 25). The API itself is plain axios against
  `execute-api.us-east-1.amazonaws.com`, with no cookies and no partner token, so the 6-character
  connection code shown by the TV is the only credential.
- **Handshake:**
  1. `POST https://t71feyeud8.execute-api.us-east-1.amazonaws.com/verifyConnectionCode`
     with `{"connectionCode":"<CODE>"}` returns `{"authCode":"…"}`.
  2. Open `wss://0007z5zfh1.execute-api.us-east-1.amazonaws.com/pc?authCode=<urlencoded authCode>`.
  3. Send `{"action":"connectPC","data":{"connectionCode":"<CODE>","messageId":n}}`.
  4. The reply is `{"responseTypeCode":1,"resultCode":0,…}`, meaning the PC is online.

  Result codes: 0 OK, 1 server error, 2 duplicate code, 3 wrong code, 4 target offline, 5 already
  online, 6 app failure.
- **Keepalive:** the page sends the text frame `heartbeat` every 9 minutes, and reconnects on close
  with the same `authCode`.
- **Commands:** `{"action":"sendMessage","data":{"typeCode":T,"payload":P,"messageId":n}}`. Every
  send is acked with `{"responseTypeCode":2,"resultCode":0}`, and the TV's answer follows as
  `{"typeCode":…,"resultCode":…,"sourceTypeCode":…,"payload":…}`.

  | T | Name | Payload (PC → TV) | TV → PC |
  |---|---|---|---|
  | 0 | TV_INFO | — | pushed on connect: VIDAA Version, Platform, Model, Firmware, LAN IP/MAC, Device Code/ID, `Support Background Running` |
  | 2 | INSTALL_APP | `{"name","url","IconUrl","currentUpdateDate":"","resolution":"hisense","configUrl":""}` | type 8 feedback, then a fresh type 4 list |
  | 3 | DEEPLINKING (Launch) | `{"url","type":"hisense"}` | ack only |
  | 4 | INSTALLED_APPS | — | pushed: `[{Id:"debug-<name>",AppName,URL,IconURL,StoreType,InstallTime,RunTimes,…}]` |
  | 5 | WEBLOG | — | streaming-test log lines |
  | 6 | STREAMING_TEST | test payload | — |
  | 7 | OTHER_SIDE_OFFLINE | — | TV went away; the page logs out |
  | 8 | INSTALL_FEEDBACK | — | `resultCode` 0 = done, 6 = failed; `sourceTypeCode` tells install / edit / uninstall |
  | 9 | EDIT_APP | install payload + `Id` | type 8 |
  | 10 | UNINSTALL_APP | `{"Id":"debug-<name>"}` | type 8 |
  | 11 | TV_Log | — | log lines, pushed by the TV only |

- **Field values and gotchas:**
  - `resolution` / `type` values: `store` = 720P, **`hisense` = 1080P**, `hbbtv`, `opera` = Vewd, `netrange`.
  - `configUrl` is one of the fixed JSON URLs (Ads, Pay&Account, IOT, NavigateTo, Game, CrossDomain,
    All) listed in chunk 29, or `""`.
  - **Do not send `"Id":""` on install.** The TV answers `resultCode 6` (seen live). Leave `Id` out,
    as the form does.
  - The app name must match `^[a-zA-Z0-9_\s]*$`.
  - The id becomes `debug-<name>`.
  - The page refuses to install a URL that is already in the list. Use EDIT_APP for that.
  - Launch disconnects the PC session unless TV_INFO says `Support Background Running: Yes`. Ours
    does, so launching kept the session.
- **Logs: DevKit carries no app logs.** The Logger tab is passive: it only shows TV_Log (11) frames
  the TV pushes, and has no "start" request. Tested on 2026-10-06 with `data:` probe pages, listening
  on the relay for 40 s each time:
  - FreeTV PreProd running: nothing arrived.
  - A page writing `console.log` / `info` / `warn` / `error` every 2 s and throwing one uncaught
    error: 0 log frames.
  - The same page calling **`Hisense.log(...)`**, a function on the `Hisense` global next to
    `Hisense.VirtualKeyboard`, with one, two and object arguments: 0 log frames.
  - What TV_Log is for stays unknown; one of the PEM questions asks.
  - `omi_platform` exposes only `addPlatformEventListener` / `sendPlatformMessage`.
- **FreeTV cannot be wrapped for logging.** Its bundle (v1.28.2) has no remote-log / vConsole /
  Sentry / `?debug` hook, though it calls `console.*` about 125 times. Its hosts send no CORS headers,
  so a wrapper page cannot fetch and re-host it with a console hook, and running it from another
  origin would break its storage and API calls.
- **So app logs need one of two things:**
  - VIDAA opening DevTools (9226) on our sets
  - the FreeTV team adding an opt-in console forwarder, e.g. an app-URL parameter pointing at a
    receiver in the QA tool
- **Verified end to end on our TV:**
  - QA deleted FreeTV PreProd on the TV.
  - Install over the socket: `debug-FreeTV PreProd` with the PreProd badged icon appeared, on the TV
    and in the list.
  - Launch over the socket: the app opened on the TV.

  Both were driven through the page's socket in a CDP-controlled Chrome.
  - **No browser needed, verified the same day.** A plain Node script, with no cookies and no partner
    login, took a fresh TV code through `verifyConnectionCode` (200, `authCode`) and `connectPC`
    (OK). It then received TV_INFO and the installed-apps list, including `debug-FreeTV PreProd`.

**The TV can expose Chrome DevTools, the route for logs and Inspect, but on our U9 set it is closed.**
- **The documented switch is in DevKit, and it is not enough on our set.** VIDAA's partner docs
  ("Enable Chrome devtools") give these steps:
  1. With DevKit authorized by the PEM's SecureCode, open DevKit → **Advanced Features** →
     **Open DevTools**.
  2. Do an AC reboot (unplug from the wall).
  3. Open an app installed through DevKit.
  4. Browse to `http://<tv-ip>:9226`.

  On our 43E70QEVS (U09.60, DevKit 3.4.5), on 2026-10-06, all of this was done: Advanced Features
  shows **Close DevTools**, meaning it is on; the TV was unplugged; FreeTV PreProd was opened from
  My Apps; the Mac was on the same LAN, where 36669 and 18400 answer. 9222 / 9224 / 9226 / 9229
  were still refused. That is the docs' "some models do not open the DevTools port by default —
  contact VIDAA" case, and it is with the PEM.
- Advanced Features also has **Environment Setting**, which switches the TV between Production / Test
  / On-site Test / Partner environments. Leave it on **Production Env**. The docs warn that
  switching can leave the TV's data inconsistent.
- Current official page: <https://partner-doc.vidaa.com/vdocs/development/devtools.html> (behind the
  partner login). Its port table:
  - **U4 and above: 9226**
  - U2.5: 9222

  It recommends Chrome's `chrome://inspect` → *Configure* → `<tv-ip>:9226` over opening the port by
  HTTP, and says the DevTools frontend should be a Chromium matching the WEBRUNTIME version. It also
  says some models do not open the port by default ("contact VIDAA"), and that TV system logs (as
  opposed to the app console) are exported only with VIDAA, through the PEM.
- Official *WebApp Development Guide for VIDAA* §9 ("Enable remote devtools"): open
  `http://<tv-ip>:9226` from a Chromium browser on the LAN (9222, sometimes 9224, on MT5658/5659 and
  MSD6586). It provides the console, DOM, network, timeline and heap tools. U4-era production sets need
  `hisense://debug` → **debug_on** + a power cycle. Some models keep it closed ("contact us").
  The guide's original URL now 404s. Wayback copy:
  `https://web.archive.org/web/2023id_/https://www.vidaa.com/wp-content/uploads/2020/12/WebApp_Development_Guide_for_VIDAA.pdf`
- BlackBox QA (<https://www.blackboxqa.ca/hisense-debugging>) describes the current QA flow: with
  DevKit installed and the app sideloaded, `http://<tv-ip>:9226` shows "Inspectable WebContents", one
  entry per app → Chrome Inspect.
- It is the same CDP we already use for the Tizen / LG stress test, so `/json` lists the page targets
  and a WebSocket gives `Runtime.consoleAPICalled`, `Runtime.exceptionThrown`, `Log.entryAdded`,
  `Runtime.evaluate`.
- Risk: U9 firmware is reported to reject `hisense://debug`
  (<https://github.com/NoobyGains/stremio-vidaa-tv/issues/36>). Whether 9226 is open with DevKit on
  our sets is **not verified**.
- Engine: Chromium-based throughout (Chrome 77 on U4, 88 on VIDAA 6, 100–120 on VIDAA 7, 111 on VIDAA 9).

**There is no close command, but launching a self-closing page closes the app.** Verified on 2026-10-06.
- DevKit Web shows no close command. The guide (§5.1 / §5.4) says an app exits via `window.close()`,
  and that Exit / Menu are system keys.
- The TV accepts a `data:text/html,…` URL on DEEPLINKING (3). The DevKit docs say the URL "should
  start with http", but this works.
- The launched page replaces the app on screen: FreeTV PreProd went away, and a probe page ran in
  its place. Its `window.close()` returned the TV to the launcher.
- That is the **Close** button (`CLOSE_PAGE` in `vidaa.rs`). A probe page that lists the globals
  made the same trip.
- **The probe's view of the JS environment on our set:**
  - UA `Chrome/111.0.0.0 Odin/111.5563.5.1 … VIDAA/9.0(Hisense;SmartTV;43E70QEVS;MTK9603;V0000.09.60W.Q0612;UHD;43E7QE;)`
  - Globals: `HiUtils_createRequest`, `Hisense`, `omi_platform`, and about 100 `Hisense_Get*` info
    getters, `Hisense_SetVolume`, `Hisense_SetRemoteKeyboard`, `Hisense_RegisterObserver`, and
    `Hisense_enableVKB` / `disableVKB`.
  - **Absent:** `Hisense_Exit`, `Hisense_CloseApp`, `Hisense_setDebugPort`, `Hisense_installApp`,
    `Hisense_uninstallApp`. Nothing an app can call opens DevTools.
- Other close routes, should this one stop working:
  - `KEY_EXIT` over MQTT (below)
  - `Runtime.evaluate("window.close()")` on the app's CDP target (needs 9226)

**MQTT (port 36669, "RemoteNOW") is the automation channel on U9**, and it is open on our TV.
Our TV's UPnP descriptor (`http://<tv-ip>:18400/MediaServer/rendererdevicedesc.xml`, `modelDescription`)
reports **`transport_protocol=3290`**, which is the "modern" (VIDAA 2.0, 2024+) profile. Working
2024–2026 implementations: stevene1919/hisense_vidaa (most active), warrenrees/pyvidaa (best write-up,
`VIDAA_PROTOCOL_ANALYSIS.md`), and Empi9245/Sidee (tested on U09.60 `V0000.09.60A.Q0707`).

- **Transport:** TLS 1.3 to 36669. The server cert is `CN=127.0.0.1` signed by a self-signed
  `CN=RemoteCA, O=hh` (seen on our TV). Skip the name check; optionally pin RemoteCA. MQTT 3.1.1,
  clean session, QoS 0. **One connection per client id:** a second one kicks the first.
- **Client certificate is mandatory.** Without it, TLS succeeds but CONNECT returns rc=5, and the TV
  says the app is "no longer compatible".
  - The cert that works is `CN=VidaaAppAndroidV01` (valid 2024–2034). It comes from the official
    *VIDAA Smart TV* Android APK (`com.universal.remote.multi`). Inside the APK it is a `.p12` under
    `res/` (the name is obfuscated per build, e.g. `El.p12`), with password
    `186e990688070325a1c4b0ce275d2388`. It uses legacy PBE, so it needs `openssl pkcs12 -legacy`.
  - Some repos publish the key. **We do not commit it:** it is Hisense's private key. Either ask VIDAA
    for a client cert through the PEM, or have QA supply the `.p12` locally.
- **Credentials (modern profile),** from pyvidaa's live captures:
  ```
  PATTERN = "38D65DC30F45109A369A86FCE866A85B"   # MD5("&vidaa#^app").upper()
  SALT    = "h!i@s#$v%i^d&a*a"
  XOR     = 6239759785777146216
  uuid    = random MAC-shaped string, generated once and persisted (tokens are bound to it)
  ts      = TV clock: the HTTP Date header of the UPnP descriptor above
  client_id = f"{uuid}$his${MD5(PATTERN+'$'+uuid)[:6]}_vidaacommon_001"
  username  = f"his${ts ^ XOR}"
  password  = MD5(f"{ts}${MD5(f'his{sum(digits(ts)) % 10}{SALT}')[:6]}")   # MD5 hex uppercase
  ```
  Test vector: `56:b8:88:4e:f7:19`, ts `1766974704` gives `…$his$256DBF_vidaacommon_001`,
  `his$6239759786168176024` and `C3BA44782E18ABF4892AC44D79A622D2`.
- **Pairing (once per uuid):**
  1. Subscribe to `/remoteapp/mobile/CID/ui_service/data/{authentication,authenticationcode,…}` and
     `…/platform_service/data/tokenissuance`.
  2. Publish `/remoteapp/tv/ui_service/CID/actions/vidaa_app_connect`.
  3. The TV shows a 4-digit PIN. Send it with `actions/authenticationcode` as `{"authNum":1234}`.
  4. Publish `platform_service/CID/data/gettoken`. The reply carries the access and refresh tokens and
     their lifetimes (read them from the payload).

  Later sessions connect with `password = accesstoken`. A deep power-off wipes the tokens, so the
  client then has to re-pair.
- **Commands** (`/remoteapp/tv/<service>/CID/actions/<x>`):
  - `ui_service/applist`: the reply is JSON entries `{appId,name,url,urlType,storeType,isunInstalled,…}`.
    It can exceed rumqttc's 10 KB default, so raise the packet limit.
  - `ui_service/launchapp`: echo the applist entry plus `"urlType":37,"appName","appUrl"`.
  - `remote_service/sendkey`: `KEY_EXIT` / `KEY_HOME` / `KEY_RETURNS` / arrows / `KEY_OK` / `KEY_POWER`.
    **Sources disagree on the payload:** plain text, or `{"KeyName":…}`. Try both on our TV.
  - App state is pushed on the retained `/remoteapp/mobile/broadcast/ui_service/state` (`statetype`
    `app` + `name`, `remote_launcher` = home screen, `fake_sleep_0` = standby).
  - Sidee installs hosted web-app tiles with `ui_service/uievent`
    `{"type":"app_install","app_info":{"Title","StoreType":99,"Id","Image","URL",…}}`.
- **What MQTT does not do:**
  - There is no close action. Close is `KEY_EXIT`.
  - No working uninstall. `uninstallapp` exists in an old APK action table but gets no answer on VIDAA 9.
    Uninstall is the launcher tile's Remove.
  - No logs.
- **Unverified on our TV:** whether `launchapp` starts a DevKit-sideloaded app. It should, if DevKit
  registers a launcher tile; Suitest says those get the id `debug-<AppId>`.

**Rejected or deferred:**
- vidaa-edge / `Hisense_installApp`: needs DNS-spoofing `vidaahub.com`, and newer firmware removed it.
- weinre: deprecated.
- vConsole / Eruda: draw on the TV screen.
- Chii through a rewriting proxy: full DevTools on any firmware, but the app then runs on our
  origin (storage, DRM licence and CORS risk). Only if 9226 is closed.

### Design

**CDP** is the Chrome DevTools Protocol, the JSON-over-WebSocket protocol that DevTools itself uses
to control a Chromium browser. Playwright and Puppeteer are wrappers around it. We use it on the TV
(once 9226 is open) and used it to explore DevKit Web. **The product does not need it for DevKit:**
the DevKit protocol above is spoken directly.

**DevKit client in Rust, with no browser:**
- `reqwest` for the verify POST and `tokio-tungstenite` for the socket. Both are already dependencies.
- QA types the 6-character code the TV shows (DevKit → Connect to PC) into our app once per session.
  Nothing else is manual.
- One socket per TV, kept alive with `heartbeat`, and reconnected on close with the same `authCode`.
  TV_INFO and INSTALLED_APPS arrive as pushes and update the UI.
- Requests are correlated by `messageId`. Install, edit and uninstall resolve on the type 8 feedback.
- Verified without a browser (see above). If the relay ever starts requiring the partner session, fall back to the CDP-driven Chrome:
  `--remote-debugging-port`, a persistent `--user-data-dir`, the user signs in once, and frames are
  sent through the page's own socket (`Home` component → `sendMessage`). That is how the first test ran.

**Where each operation comes from:**

| Operation | Primary | Fallback | Depends on |
|---|---|---|---|
| List installed apps | DevKit INSTALLED_APPS (4), pushed | MQTT `applist` | connection code |
| Install | DevKit INSTALL_APP (2), with presets from the URL table and `resolution:"hisense"`. **Verified.** | MQTT `uievent` `app_install` | connection code |
| Launch | DevKit DEEPLINKING (3) `{url,type}`. **Verified.** | MQTT `launchapp` | connection code |
| Close | DevKit DEEPLINKING (3) of a `data:` page that calls `window.close()`. **Verified.** | MQTT `sendkey KEY_EXIT`; TV CDP `window.close()` | connection code |
| Uninstall | DevKit UNINSTALL_APP (10) `{Id}`. **Verified** (Remove button). | the launcher tile's Remove | connection code |
| Running app / standby | MQTT retained `broadcast/ui_service/state` | — | client cert |
| Inspect | open the target's DevTools frontend (`devtoolsFrontendUrl` from `/json/list`), as `chrome://inspect` does | `http://<tv-ip>:9226` | 9226 opened by VIDAA |
| Live logs | TV CDP: `Runtime.enable`, `Log.enable` → `DeviceLogService` | DevKit TV_Log (11), if the TV ever pushes it (it did not for FreeTV) | 9226 opened by VIDAA |
| Environment / version | `appEnvironment()` on the app URL; the version from the hosted bundle's `APP_VERSION`, as `lg-hosted-app-version.service.ts` does | — | — |

**Debug mode on U9: what does not work, so nobody retries it.**
- `hisense://debug` and its `debug_on` button were removed in 2023+ firmware. AVForums reports it on
  U7; NoobyGains/stremio-vidaa-tv#36 reports it on a U9 `V0002.09.60C`.
- The "1234 in About" developer unlock has no effect on U9.
- There is no ADB: VIDAA is not Android. The Chinese "海信开发者模式 ADB" guides are for Hisense
  Android TVs.
- CDP on 9223 only worked on 2016-era firmware.
- The DNS-spoofed `Hisense_installApp` "succeeds" on U9 but adds no tile.
- Repeated probes of our TV, with FreeTV in the foreground, found none of 9222–9230 open. Opening it is VIDAA's call (see
  the PEM questions).

**Questions for VIDAA through the PEM.** Send them with the TV's MAC, Device Code and Device ID from
the DevKit home screen.
1. The DevTools port is closed on 43E70QEVS (MTK9603_EU_A, U09.60, V0000.09.60W.Q0612): TCP 9222–9230
   are refused even with a DevKit-sideloaded app in the foreground. Which port does MTK9603/9.60 use,
   and what secure key, debug firmware or DevKit setting opens it?
2. What is the remote-debug procedure on U9 now that `hisense://debug` / `debug_on` is gone? Can an
   app enable it through `Hisense_setDebugPort()`?
3. How do we uninstall a DevKit-sideloaded app? Is there an API (DevKit Web or otherwise) to install,
   launch, close and uninstall from automated QA?
4. What does the DevKit **Logger** tab capture (app `console.log`, errors, network)? Can it export?
5. Can you issue a client certificate for local RemoteNOW MQTT (36669) control of our own test sets?
6. Is there an emulator or local SDK, or is DevKit on a device the only path?

### Phases

**Phase 0: checks on a real TV.**
1. ~~DevTools port probe~~: closed. Send the PEM questions.
2. ~~DevKit install + launch~~: verified on 2026-10-06 (see above).
3. ~~Connection code from a non-browser client~~: verified. No partner login is needed.
4. ~~Uninstall over the socket (type 10)~~: verified from the app's Remove button.
5. ~~Close~~: solved without MQTT (the self-closing `data:` page). An MQTT spike is now only worth it
   for the running-app state topic and remote keys.
6. ~~Record the TV model and VIDAA version~~: done.

**Phase 1: platform skeleton.**
- **Done**, apart from the Platform / LogPlatform types and a saved-TV list. The code is per session,
  so a device list adds little.
- Lazy `/vidaa` module with `apps` / `info` / `devices`, mirroring `tizen.module.ts`.
- Enable the VIDAA card in `platform-selector.component.html`, and add a VIDAA chip in the
  platform switcher of the Tizen, Android TV and LG shells.
- `VidaaStateService`: saved TVs `{name, ip}` in localStorage, keys `smart-tv-qa-vidaa-*`.
- Info tab: model and firmware from the UPnP descriptor; `transport_protocol` decides the auth profile.

**Phase 2a: MQTT control: Close, keys, state (if the phase 0 spike passes).**
- New Rust plugin `vidaa` (`plugins/vidaa.rs`) using `rumqttc` with `TlsConfiguration::Rustls`:
  - a verifier that accepts RemoteCA without the name check
  - client auth from PEM
  - `set_max_packet_size(1<<20, 1<<20)`
  - one long-lived connection per TV
- Credential derivation with unit tests on the vectors above.
- Commands: `vidaa_pair`, `vidaa_submit_pin`, `vidaa_list_apps`, `vidaa_launch`, `vidaa_send_key`, and
  `vidaa_state` as an event channel.
- Tokens and uuid stored per TV in the app data dir, not localStorage.
- The cert is loaded from a `.p12` QA picks once. It is converted in-app with the known password and
  never committed.
- UI:
  - Pair (PIN dialog)
  - the app list with environment badge and version
  - **Launch / Close** per row, the same buttons as Tizen
  - a small remote (arrows, OK, Back, Home, Exit)

**Phase 2b: DevKit client. Done.**
- `plugins/vidaa.rs`:
  - commands `vidaa_connect(code, onEvent)`, `vidaa_disconnect`, `vidaa_status`, `vidaa_install`,
    `vidaa_launch`, `vidaa_close`, `vidaa_uninstall`
  - pushes (TV_INFO, INSTALLED_APPS, TV_Log / WEBLOG, offline) over a Tauri `Channel`
- Commands are serialized per session, because replies carry no message id. Install and uninstall
  resolve on the type 8 feedback; launch and close resolve on the relay's send ack.
- **Not done:**
  - EDIT_APP (9)
  - auto-reconnect with the same `authCode`
  - `'vidaa'` in the `Platform` / `DeviceProvider` types, which the factory does not use anyway

For either plugin, list every command in all three places (see
[Adding a Tauri Command](#adding-a-tauri-command--three-places-not-one)), and extend `acl_tests` to it.

**Phase 3: TV DevTools (once VIDAA opens the port).**
- Inspect button.
- A persistent CDP log stream into `DeviceLogService`, plus a log viewer component (filter, search,
  copy). Nothing consumes `DeviceLogService` today, so the same viewer can later serve Tizen
  (`sdb dlog`) and Android TV (`logcat`).
- The stress test, reusing the Tizen CDP check. Until then, stress can run launch → wait → state
  topic says `app` → `KEY_EXIT`, without the title check.
- Until 9226 opens: the DevKit Logger tab, if phase 0 shows it carries the console.

**Phase 4: docs and tests.**
- Rust unit tests for credential derivation, browser discovery and CDP target selection.
- Update this section with what phase 0 found.

### Risks

- **The DevKit relay is undocumented:** VIDAA can change the endpoints or the `typeCode`s. Keep them
  in one Rust module. If the API ever starts requiring the partner session, fall back to the
  CDP-driven browser.
- **Sessions expire, or the TV goes offline (type 7):** detect it and ask for a fresh code. Never
  retry or guess the connection code.
- **9226 closed on our firmware** (repeated probes confirm it): ask VIDAA via the PEM to open it. Until then, full console logs need the DevKit Logger, Chii, or a debug flag from the FreeTV team.
- **MQTT client certificate:** Hisense's own key, extracted from their app. Don't commit or redistribute
  it; prefer a cert from VIDAA. Hisense can rotate it: the 2018 one is already rejected.
- **MQTT tokens vanish on a deep power-off:** detect rc=4/5, try a refresh once, then ask to re-pair.
- **DevTools frontend version mismatch:** VIDAA asks for a Chromium matching the TV's WEBRUNTIME. Our own log stream speaks raw CDP (`Runtime` / `Log` domains, stable across versions), so this only affects the Inspect window.
- **A DevKit-sideloaded app may not get the URL as its CDP target title:** match targets by URL first,
  then by title.

---

## Key Conventions

### Serial Format
- Tizen: `<ip>:26101` (e.g. `192.168.50.180:26101`)
- Android TV: `<ip>:5555`
- `tizenSerial(device)` helper builds this from a `TizenDevice` object

### App ID Fields (Tizen)
- `app.runtimeId || app.id` — use for `launch` and `kill`
- `app.tizenId` — use for `debug` and `inspect` (format: `kY6012WvBv.FreeTVpreprod`)

### DeviceProviderFactory
Never import `SdbService`, `AdbService`, etc. directly in UI components. Always use:
```typescript
const provider = DeviceProviderFactory.get('tizen');
```

### Tauri Commands
All platform operations use `invoke('plugin:adb-manager|<command>', {...})`. The plugin name `adb-manager` covers both ADB and Tizen SDB commands (legacy naming).

### .gitignore Rules
- `*.wgt`, `*.apk`, `*.tpk`, `*.ipk` — never commit build packages
- `.history/` — VS Code local history plugin
- `SESSION_SUMMARY_*.md` — session notes

---

## Known FreeTV App IDs

| Platform | Environment | App ID |
|----------|-------------|--------|
| Tizen | Preprod | `kY6012WvBv.FreeTVpreprod` |
| Tizen | UAT | TBD (`kY6012WvBv.FreeTVuat`?) |
| LG | Preprod | `tv.freetv.portal.preprod` |
| LG | UAT | `tv.freetv.portal.uat` |
| Android TV | Preprod | `tv.freetv.androidtv` (check package name) |

---

## Code Origins

### LG WebOS
**Based on:** an open-source Tauri + Angular LG developer manager (Apache-2.0, see `LICENSE`)
- We kept: SSH connection pooling, Luna service layer, device manager, SFTP
- We added: FreeTV/Smart TV branding, stress test, Inspect shortcut, custom dark theme, unified platform selector

### Samsung Tizen
**Built from scratch** using:
- Samsung's official `sdb` (Smart Development Bridge) CLI — analogous to ADB
- Samsung's `tz` / `tizen` CLI — for signing and installing WGT packages
- Reverse-engineered TizenBrew's `vd_*` protocol for sideloading

### Android TV
**Ported from:** `/PycharmProjects/AndroidQATool` (internal Python/PySide6 tool)
- ADB logic (~300 lines Python) translated to Rust in `src-tauri/src/plugins/adb.rs`
- UI rebuilt in Angular with the unified design system

---

## Session History

### June 2026 Session

#### Samsung Tizen — Signed WGT Install
The build system produces double-packaged WGTs with files at both root (unsigned) and `.buildResult/` (signed). TV rejects the unsigned root with `[118, -12]`.

**Pipeline in `samsung_tizen.rs → tizen_install_signed`:**
1. **Graceful disconnect** — `sdb disconnect <ip>:26101` tells TV daemon to release session
2. **Kill server** — `sdb kill-server` drops TizenBrew reverse tunnel
3. **Wait 1s** — TV port needs time to free
4. **Connect with retry** — `sdb connect` up to 4 attempts, 1.5s apart
5. **Match certificate** — read the TV's DUID, pick the profile issued for it
6. **Repack** — strip root duplicates, keep only `.buildResult/` content, remove old signatures
7. **Sign** — `tizen package -t wgt -s <profile>`
8. **Install** — `tizen install -n file.wgt -s <ip>:26101`
9. **Disconnect** — cleanup

**`[118, -12]` has two causes, not one.** Besides the unsigned root above, a distributor certificate
is issued for a fixed list of TV DUIDs — signing with a profile that does not cover the target TV
yields the *same* "Unsigned file error" on a package that is signed correctly. The app keeps one
global cert profile for all devices, so picking a different TV in the dropdown used to silently sign
with the previous TV's certificate. Step 5 now reads the DUID (`read_duid`) and cross-references the
`<TestDevice>` entries in each profile's `device-profile.xml` (`parse_cert_profiles`), overriding the
saved profile when it does not cover the TV and failing with the DUID when nothing does.

**Key insight:** TizenBrew creates a reverse tunnel (TV→Mac). `kill-server` alone only kills the Mac side — the TV still holds the session. Must `sdb disconnect` first for the TV to release the port immediately.

#### Progress Dialog — Visual Step List
`src/app/shared/components/progress-dialog/`

Replaced bare progress bar with a step list during long operations:
- `○` pending (dimmed) → `⟳` active (spinning blue) → `✓` done (green) → `✕` failed (red)
- API: `dialog.setSteps([...])` then `dialog.update(msg, pct, stepKey)`

#### Samsung Tizen — Stress Test
In `src/app/tizen/apps/tizen-apps.component.ts`:
- **Stress button** next to Inspect on each app
- Each cycle: launch via `sdb.debug()` (gets CDP port without restart) → wait 30s → WebSocket CDP eval for `h1.metadata__title` → kill → wait 10s
- Results table: cycle, Live/VOD badge, title, channel, action buttons, FOUND/MISSING

**Two critical fixes discovered:**
1. Must call `sdb.debug()` at launch time (not after waiting) — `debug` restarts the app
2. Tizen's `webSocketDebuggerUrl` uses `localhost` — must rewrite to TV's IP before WebSocket connect

#### Other Fixes
- LG WebOS app buttons: fixed wrapping (5 buttons: Inspect/Launch/Kill/Stress/Remove stayed on one row by switching from `grid` with hardcoded 4 columns to `flex`)
- Dead code removed: `extract-icons.ts`, `samsung-tizen.service.ts`, `permissions/vidaa/` (since re-added for the VIDAA plugin), `permissions/samsung-tizen/`, `icon.png` (root), `scripts/generate-lg-badge-previews.js`
- Workspace file renamed: `FreeTV-QA-Tool.code-workspace` → `Smart-TV-QA-Tool.code-workspace` (now `QA-Tool.code-workspace`)
- `.gitignore` updated: added `*.wgt`, `*.apk`, `.history/`, session notes

---

See also `README.md` (user-facing setup).
