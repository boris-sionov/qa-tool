# Android Phone Live Logs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A **Logs** button on every Android Phone app row that opens the same live, app-filtered logcat viewer Android TV has, with the Log tab only.

**Architecture:** Move the TV log viewer to `shared/components/log-viewer/` (declared and exported by `SharedModule`), make it read the device serial from the route's query params instead of `AdbStateService`, and add a `logsOnly` route-data flag that hides its Network tab. TV and phone each get a `logs` route that uses it. No Rust changes: `adb_logcat_start` / `adb_logcat_stop` are already device-generic.

**Tech Stack:** Angular 18.2 (NgModules, not standalone), Karma + Jasmine in a Tauri window, Tauri 2 `invoke` through `AdbService.logcatStart`.

**Spec:** `docs/superpowers/specs/2026-12-10-phone-logs-design.md`

## Global Constraints

- **No commits.** Boris's rule: keep every change local, do not commit or push. Each task ends with "leave uncommitted".
- Moves use `git mv` so history follows. Do not create `CLAUDE.md`; project rules stay in `AGENTS.md`.
- Angular tests: `npm run ng -- test --browsers=TauriDesktop --include='<glob>' --watch=false` (never `npx ng`, never `--browsers=Tauri`).
- Port 4281 must be free before `npm run start` (`lsof -i :4281`).
- Do not touch `adb_save_logcat` / **Pull logs**, or any Rust file.
- Phone Network tab is off. The TV viewer must behave exactly as before.
- Test from source (`npm run start`), never build a Mac app for testing.
- The existing button reads **Show tokens / Hide tokens**; keep that wording (the spec's "Show secrets toggle" means this button).
- Uncommitted edit already in `src/app/android-tv/logs/android-tv-logs.component.ts` (use `CURL_TAG` in `flush()` and import it) must survive the move.

## Review Focus

1. Opening `/android-phone/logs` (or the TV's) with no `serial` or no `pkg` in the URL: the viewer shows the red "No device or app selected" note, starts no stream. Pinned in Task 1 by `readLogTarget` spec.
2. Session ids written upper-case, or followed by `,` / `"` in a log line: still masked. Pinned in Task 3.
3. TV regression: the TV's Logs link must carry `serial`, otherwise the TV viewer would say "No device selected". Pinned by Task 1's manual check on a TV row.
4. Leaving the viewer (Back to Apps) must stop the logcat stream; `ngOnDestroy` already calls `logcatStop`, keep it. Checked in Task 4.
5. Phone unplugged while the viewer is open: status turns to **Stream ended**, no crash. Checked in Task 4.

---

### Task 1: Move the viewer to shared and make it device-agnostic

**Files:**
- Move (`git mv`) from `src/app/android-tv/logs/` to `src/app/shared/components/log-viewer/`:
  - `android-tv-logs.component.ts` → `log-viewer.component.ts`
  - `android-tv-logs.component.html` → `log-viewer.component.html`
  - `android-tv-logs.component.scss` → `log-viewer.component.scss`
  - `logcat.ts`, `logcat.spec.ts`, `viewers.ts`, `viewers.spec.ts` (same names)
- Create: `src/app/shared/components/log-viewer/log-target.ts`, `src/app/shared/components/log-viewer/log-target.spec.ts`
- Modify: `src/app/shared/shared.module.ts`, `src/app/android-tv/android-tv.module.ts`, `src/app/android-tv/apps/android-tv-apps.component.html:77-80`
- Stays: `src/app/android-tv/logs/collect-logs.component.*` (the TV's own dialog).

**Interfaces:**
- Produces: `interface LogTarget { serial: string; pkg: string; name: string; logsOnly: boolean }` and `readLogTarget(query: ParamMap, data: Data): LogTarget | null` in `log-target.ts`. Returns `null` when `serial` or `pkg` is missing or empty; `name` falls back to `pkg`; `logsOnly` is `data['logsOnly'] === true`.
- Produces: `LogViewerComponent` (selector `app-log-viewer`), declared and exported by `SharedModule`. Route query params `serial`, `pkg`, `name`.
- Consumes: `AdbService.logcatStart(serial, pkg, onLine)` / `logcatStop()` (unchanged).

- [ ] **Step 1: Write the failing spec** `log-target.spec.ts` (import `convertToParamMap` from `@angular/router`):
  - `'reads serial, pkg and name'`: `{serial: 'R5CX', pkg: 'tv.freetv.mobile.android', name: 'FreeTV'}` → `{serial: 'R5CX', pkg: 'tv.freetv.mobile.android', name: 'FreeTV', logsOnly: false}`.
  - `'name falls back to the package id'`.
  - `'returns null without a serial'` and `'returns null without a pkg'`.
  - `'logsOnly comes from route data'`: data `{logsOnly: true}` → `logsOnly === true`; data `{}` → `false`.

- [ ] **Step 2: Run it, confirm it fails** — `npm run ng -- test --browsers=TauriDesktop --include='**/log-target.spec.ts' --watch=false`. Expected: compile error, `./log-target` not found.

- [ ] **Step 3: Create `log-target.ts`** with the interface and `readLogTarget` above.

- [ ] **Step 4: Run it, confirm it passes** (same command, all 5 specs green).

- [ ] **Step 5: `git mv` the seven files** listed above. Rename the class `AndroidTvLogsComponent` → `LogViewerComponent`, selector `app-log-viewer`, `templateUrl`/`styleUrls` to the new names. In the scss change line 1 to `@use '../../../../styles/btn' as *;`. Imports inside `log-viewer.component.ts` (`./logcat`, `./viewers`) stay as they are; fix `../../core/...` and `../adb-state.service` paths for the new depth (`../../../core/services/adb.service`, `../../../core/utils/error.utils`).

- [ ] **Step 6: In `LogViewerComponent`** drop the `AdbStateService` / `deviceSerial` imports and constructor parameter. Add fields `serial = ''` and `logsOnly = false`. `ngOnInit` calls `readLogTarget(this.route.snapshot.queryParamMap, this.route.snapshot.data)`; on `null` call `this.fail('No device or app selected — open this from the Apps list.')` and return (message unchanged); otherwise set `pkg`, `name`, `serial`, `logsOnly`, and `this.adb.logcatStart(this.serial, this.pkg, …)` as before. Keep the `CURL_TAG` edit from the working tree.

- [ ] **Step 7: `SharedModule`** — import `LogViewerComponent` from `./components/log-viewer/log-viewer.component`, add it to `declarations` and `exports`. **`AndroidTvModule`** — remove the `AndroidTvLogsComponent` import and its declaration, point the `logs` route at `LogViewerComponent` (import it from the shared path; the module already imports `SharedModule`, which exports it).

- [ ] **Step 8: TV link carries the serial.** In `android-tv-apps.component.html` the Logs `<a>` becomes `[queryParams]="{pkg: pkg.id, name: pkg.name, serial: serial}"` (`serial` is the component's existing getter).

- [ ] **Step 9: Verify.** `npm run ng -- test --browsers=TauriDesktop --include='**/log-viewer/*.spec.ts' --watch=false` — `logcat.spec`, `viewers.spec`, `log-target.spec` all pass (moved specs unchanged). Then `npm run ng -- build --configuration=development` — no errors. Leave uncommitted.

---

### Task 2: Phone route, `logsOnly` flag and the Logs button

**Files:**
- Modify: `src/app/shared/components/log-viewer/log-viewer.component.ts`, `src/app/shared/components/log-viewer/log-viewer.component.html:7-12`, `src/app/android-phone/android-phone.module.ts:15-22`, `src/app/android-phone/apps/phone-apps.component.html:53-61`

**Interfaces:**
- Consumes: `LogViewerComponent.logsOnly` (Task 1), `PhoneAppsComponent.serial: string` (existing field).

- [ ] **Step 1:** In `LogViewerComponent`, when `logsOnly` is true set `tab = 'log'` (in `ngOnInit`, right after reading the target).

- [ ] **Step 2:** In the template wrap the **Network** tab button in `@if (!logsOnly) { … }`; the **Log** button stays. With only one tab left, the Log button still shows, as the page's title tab.

- [ ] **Step 3:** In `android-phone.module.ts` add the route `{path: 'logs', component: LogViewerComponent, data: {logsOnly: true}}` between `apps` and `info`; import `LogViewerComponent` from the shared path (the module already imports `SharedModule`).

- [ ] **Step 4:** In `phone-apps.component.html` add, between the Launch and Kill buttons, the same anchor the TV uses with phone data: `<a class="app-action secondary" aria-label="Logs" routerLink="../logs" [queryParams]="{pkg: pkg.id, name: pkg.name, serial: serial}"><i class="bi bi-terminal"></i><span>Logs</span></a>`. If the phone apps component does not import `RouterModule`, it already gets it through the module's `SharedModule`/`RouterModule.forChild`; confirm the build.

- [ ] **Step 5: Verify.** `npm run ng -- build --configuration=development` passes; `npm run ng -- test --browsers=TauriDesktop --include='**/log-viewer/*.spec.ts' --watch=false` still passes. Leave uncommitted.

---

### Task 3: Mask session ids in log lines

**Files:**
- Modify: `src/app/shared/components/log-viewer/logcat.ts:38-40` (`maskLine`)
- Test: `src/app/shared/components/log-viewer/logcat.spec.ts`

**Interfaces:**
- Consumes/Produces: `maskLine(raw: string): string` — same signature; it keeps hiding the header values it hides today.

- [ ] **Step 1: Add failing specs** to `logcat.spec.ts` (new `describe('maskLine')` block if none, else extend it), with these exact lines from the phone's real log:
  - `'hides a session id in a URL path'`: `maskLine('prolongUrl":"https://web.freetv.tv/api/tenants/freetv/contexts/299786/types/VIDEO/sessions/5f47af48-0fed-4dac-9c6e-1f133cc8b517/prolong"')` does not contain `5f47af48`, and still contains `/sessions/` and `/prolong`.
  - `'hides sessionId= and keeps the rest'`: `maskLine('trackingConfig TrackingConfig(url=https://tdbc.redgalaxy.com/, sessionId=5f47af48-0fed-4dac-9c6e-1f133cc8b517, customerId=15)')` does not contain `5f47af48`, still contains `customerId=15`.
  - `'masks an upper-case session id'`: the same id upper-cased is masked.
  - `'leaves a line without ids alone'`: `maskLine('Running "redgalaxyportal"')` is unchanged.
  - `'still hides Authorization'`: `maskLine("-H 'Authorization: Bearer abc'")` contains `••••` and not `abc`.

- [ ] **Step 2: Run, confirm the three session specs fail** — `npm run ng -- test --browsers=TauriDesktop --include='**/logcat.spec.ts' --watch=false`.

- [ ] **Step 3: Extend `maskLine`**: after the existing header replacement, also replace `(/sessions/)<uuid>` and `(sessionId[=:]\s*)<uuid>` (case-insensitive, global, uuid = `[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`) with `$1••••`.

- [ ] **Step 4: Run, confirm all pass.** Leave uncommitted.

---

### Task 4: Real-device check and docs

**Files:**
- Modify: `AGENTS.md` (the "App Lists Look The Same On Every Platform" and "Android Phone" sections)

- [ ] **Step 1:** `lsof -i :4281` is empty, then `npm run start`. Phone `R5CX11GE2YA` plugged in, USB debugging allowed.

- [ ] **Step 2 (phone):** Android Phone → Apps → **Logs** on `tv.freetv.mobile.android`. Expect: header shows the app name and package, one **Log** tab, status **● Live**. Open an episode in the app: lines appear within ~1 s (`VideoPlayerConfigMapper`, `RCTVideoPlayerViewManager`). With **Show tokens** off, no session uuid is visible; with it on, it is. Level filter, search, Pause, Clear work. **Apps** (back) returns to the list and stops the stream (check `adb shell ps | grep logcat` shows no leftover logcat from the app).

- [ ] **Step 3 (phone, unplug):** unplug the phone with the viewer open: status becomes **● Stream ended**, no error dialog.

- [ ] **Step 4 (direct URL):** open `/android-phone/logs` with no query string: the red "No device or app selected" note shows.

- [ ] **Step 5 (TV regression):** with an Android TV connected, **Logs** on an app row opens the viewer with **both** Network and Log tabs, as before; **Collect logs** still works.

- [ ] **Step 6: AGENTS.md.** In the app-list row description and the Android Phone section, say the phone row also has **Logs** (Log tab only, `logsOnly` route data; why: the mobile build prints no `HttpCurlLoggingInterceptor` lines, checked 2026-12-10 on tv.freetv.mobile.android 1.56.1) and that the viewer lives in `shared/components/log-viewer/`, taking `serial`, `pkg`, `name` as query params. Mention that UAT was not tested. Leave everything uncommitted and tell Boris what is ready to review.
