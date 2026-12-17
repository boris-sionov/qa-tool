# Android TV Install Refused Dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **No commits** — the project owner commits himself (see `AGENTS.md`).

**Goal:** When an APK install on Android TV is refused because the TV has a newer version (or a different signing key), show a short message in our own words instead of the raw adb error, with **Downgrade, keep data** (newer-version case only), **Delete and install** and **Close**.

**Architecture:** `installApkFile` (Install → From file, and drag-and-drop) currently shows `extractMessage(e)` — the full `adb: failed to install … INSTALL_FAILED_VERSION_DOWNGRADE …` text — in a "Failed to install" dialog. `installFromLibrary` already catches the same two refusals (`REPLACE_REFUSED`) and asks "Uninstall first?" with Cancel. This plan moves the detection and the wording into one small helper, and makes both install paths use one dialog: our own text and three buttons. **Downgrade, keep data** runs `adb uninstall -k <package>` (removes the app but keeps its data and cache) and then installs the file, so the login can survive; **Delete and install** is the full uninstall; **Close** does nothing.

**Tech Stack:** Angular 18.2 (`AndroidTvAppsComponent`, `MessageDialogComponent`), Karma + Jasmine (`npm run ng -- test --browsers=TauriDesktop`).

**Spec:** the request in chat, 2026-12-15 (screenshot of the `INSTALL_FAILED_VERSION_DOWNGRADE` dialog for `YesTV5.0.82_50082_release_app.apk` over a newer installed build). No separate spec file.

## Global Constraints

- UI copy is English, one short sentence (at most 90 characters), no adb text, no version codes (`50082` / `50237`). The buttons carry the rest; the tool is private, so QA knows what Keep data and Delete mean.
- Look (chosen 2026-12-15): the header icon is the normal **blue info icon** (it is blue by itself while the main button is the blue one). **Close stays exactly as today**: the blue primary button, rightmost, focused by default so Enter never deletes anything. All three buttons are **solid**, like Close. `Delete and install` is the solid red of a delete dialog's confirm button (`btn-danger-solid`, existing). `Downgrade, keep data` is solid green (`btn-safe`, new): green reads as the safe choice, red as destructive, blue as dismiss. Order left to right: `Downgrade, keep data` (pushed to the left edge), `Delete and install`, `Close`. Dialog size `md` (three buttons do not fit `sm`).
- `Downgrade, keep data` is offered **only** for a downgrade refusal. A signature refusal cannot keep data (Android keeps the old signature with the data and refuses again), so it shows `Close` and `Delete and install` only.
- The app name in the text is per app: the display name from `this.packages` for the file's package id (`Yes+`), else the package id. It is never hard-coded.
- Delete clears the app's data and login — the text says so; Keep data says the data is kept and that the login may or may not survive.
- Android TV only. The phone page (`phone-apps.component.ts`) has its own copy of this flow and is **not** touched.
- Use `adb.uninstall(serial, packageId, keepData)` then `adb.install(serial, path)`; the package id comes from `adb.apkManifest(path)`.
- Any other failure keeps today's behaviour (the "Failed to install" dialog with the message and **Close**).

## Review Focus

- Refusal is `INSTALL_FAILED_UPDATE_INCOMPATIBLE` (different signing key), not a downgrade: needs its own sentence, same buttons.
- The user clicks **Close**: nothing is uninstalled, the app list is not reloaded, no error dialog follows.
- The uninstall works but the second install fails: the user must see a failure dialog (the app is now gone from the TV), not silence.
- `apk_manifest` cannot read the file: fall back to the ordinary "Failed to install" dialog rather than a broken prompt.
- A second drop or click while the prompt is open must not start another install (`this.installing` stays `true` until the whole flow ends).
- **Keep data** removed the app but the install of the older file then fails: the app is now missing from the TV (its data is still kept), so the failure dialog must say that and not just show adb's error.
- **Keep data is not verified on a real TV.** Whether the login survives depends on the app (Android Keystore keys, or older code reading newer data). The manual check in Task 2 is part of the work, and `AGENTS.md` records the result.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/app/android-tv/apps/install-refusal.ts` (new) | Pure functions: recognise a refusal in an adb error, and write the dialog text |
| `src/app/android-tv/apps/install-refusal.spec.ts` (new) | Specs for the two functions |
| `src/app/android-tv/apps/android-tv-apps.component.ts` | Both install paths use the helper and one shared dialog method |
| `src/app/shared/components/message-dialog/message-dialog.component.{ts,html}`, `src/styles/_btn.scss` | Optional `negativeStyle` / `alternativeStyle` so the two side buttons can be solid red / solid green; new `btn-safe` mixin |
| `src-tauri/src/plugins/adb.rs`, `src/app/core/services/adb.service.ts` | `adb_uninstall` / `uninstall` take an optional keep-data flag |
| `src/app/android-tv/apps/android-tv-apps.component.spec.ts` | Component specs for the flow |
| `AGENTS.md` | One paragraph under Android TV |

### Task 1: The helper

**Files:**
- Create: `src/app/android-tv/apps/install-refusal.ts`
- Test: `src/app/android-tv/apps/install-refusal.spec.ts`

**Interfaces:**
- Produces:
  - `export type InstallRefusal = 'downgrade' | 'signature';`
  - `export function installRefusal(message: string): InstallRefusal | null` — `'downgrade'` when the text contains `INSTALL_FAILED_VERSION_DOWNGRADE`, `'signature'` for `INSTALL_FAILED_UPDATE_INCOMPATIBLE`, otherwise `null`.
  - `export function refusalDialog(kind: InstallRefusal, appName: string): {title: string; message: string}`

- [ ] **Step 1: Write the failing specs** in `install-refusal.spec.ts`:
  - `installRefusal` on the exact text from the screenshot (`adb: failed to install /Users/x/YesTV5.0.82_50082_release_app.apk: Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected: Update version code 50082 is older than current 50237]`) returns `'downgrade'`.
  - `…Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: …]` returns `'signature'`.
  - `…Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]` and `''` return `null`.
  - `refusalDialog('downgrade', 'Yes+')`: `title` is `'Newer version on the TV'`; `message` contains `'Yes+'`, is at most 90 characters, and does **not** match `/INSTALL_FAILED|adb|\d{5}/`. Same call with `'Netflix'` contains `'Netflix'` and not `'Yes+'` (the name is not hard-coded).
  - `refusalDialog('signature', 'Yes+')`: `title` is `'Different signature'`; `message` contains `'Yes+'`, is at most 90 characters, and does not match the same regex.

- [ ] **Step 2: Run** `npm run ng -- test --browsers=TauriDesktop --watch=false --include='**/install-refusal.spec.ts'`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement** the three exports in `install-refusal.ts`. Message wording (copy exactly):
  - downgrade: `{appName} on the TV is newer than this file. Android only downgrades after removing it.`
  - signature: `{appName} on the TV is signed differently. It has to be deleted first.`

- [ ] **Step 4: Run the same command.** Expected: PASS.

### Task 2: Keep-data uninstall, and coloured side buttons in the message dialog

**Files:**
- Modify: `src-tauri/src/plugins/adb.rs` (`adb_uninstall`), `src/app/core/services/adb.service.ts` (`uninstall`)
- Modify: `src/app/shared/components/message-dialog/message-dialog.component.ts` and `.html`, `src/styles/_btn.scss`, `src/app/shared/components/message-dialog/message-dialog.component.scss`
- Test: `src-tauri/src/plugins/adb.rs` (a unit test module, as the file's other tests do), `src/app/shared/components/message-dialog/message-dialog.component.spec.ts` (new)

**Interfaces:**
- Produces:
  - Rust: `adb_uninstall(app, serial: String, package_id: String, keep_data: Option<bool>)` — with `Some(true)` runs `adb -s <serial> uninstall -k <package_id>`, otherwise as today. The args come from a small pure fn `uninstall_args(serial: &str, package_id: &str, keep_data: bool) -> Vec<String>` so it can be unit-tested. The command is already in all three ACL lists (`build.rs`, `default.toml`, `generate_handler!`); an optional argument needs no change there.
  - TS: `AdbService.uninstall(serial: string, packageId: string, keepData = false): Promise<void>` passes `keepData` through `invoke` (`{serial, packageId, keepData}`). `uninstallApp` (the `DeviceProvider` method) keeps calling it without the flag.
  - `MessageDialogConfig.negativeStyle?: 'secondary' | 'danger'` and `alternativeStyle?: 'secondary' | 'success'`, both defaulting to `'secondary'` (today's glass look), so no other dialog changes. The template adds `negative-<style>` / `alternative-<style>` classes; the SCSS maps `danger` to `btn-danger-solid` and `success` to the new mixin `@mixin btn-safe` in `_btn.scss`, built like `btn-danger-solid`: white text, gradient `#2FD070` to `#16A34A`, `rgba(255,255,255,.16)` border, the same shadow and hover (brightness 1.08, lift 1px). The header icon needs no change: it is blue unless `positiveStyle === 'danger'`, and the main button stays primary.

- [ ] **Step 1: Write the failing tests.**
  - Rust: `uninstall_args("tv:5555", "a.b", true)` equals `["-s","tv:5555","uninstall","-k","a.b"]`; with `false` equals `["-s","tv:5555","uninstall","a.b"]`.
  - `message-dialog.component.spec.ts`: `negativeStyle: 'danger'` gives the negative button the class `negative-danger`; `alternativeStyle: 'success'` gives the alternative button `alternative-success`; with neither set both are as today (no extra class) and the `.header-icon` has no `danger` class.

- [ ] **Step 2: Run** `cargo test -p qa-tool uninstall_args` and `npm run ng -- test --browsers=TauriDesktop --watch=false --include='**/message-dialog.component.spec.ts'`. Expected: FAIL.

- [ ] **Step 3: Implement** the Rust fn and the `keep_data` argument, the service parameter, the two style fields with their template classes, the SCSS mapping and `btn-safe`.

- [ ] **Step 4: Run both commands again.** Expected: PASS.

### Task 3: One dialog for both install paths

**Files:**
- Modify: `src/app/android-tv/apps/android-tv-apps.component.ts` (`REPLACE_REFUSED` at the top, `installApkFile`, `installFromLibrary`)
- Test: `src/app/android-tv/apps/android-tv-apps.component.spec.ts`

**Interfaces:**
- Consumes: `installRefusal`, `refusalDialog` (Task 1); `AdbService.install(serial, path, downgrade?)`, `.uninstall(serial, packageId, keepData?)`, `.apkManifest(path)` and the two style fields (Task 2).
- Produces: `private async askToReplace(kind: InstallRefusal, packageId: string): Promise<'keep' | 'delete' | 'close'>` — opens `MessageDialogComponent` with `refusalDialog(kind, name)`, `size: 'md'`, `positive: 'Close'` (primary, `positiveAction: () => 'close'`, `autofocus: 'positive'`), `negative: 'Delete and install'` (`negativeStyle: 'danger'`, `negativeAction: () => 'delete'`) and — only for `kind === 'downgrade'` — `alternative: 'Downgrade, keep data'` (`alternativeStyle: 'success'`, `alternativeAction: () => 'keep'`). A dismissed dialog (`result` rejects) resolves `'close'`. `name` is the display name from `this.packages` for that id, else the package id.

- [ ] **Step 1: Write failing component specs.** The existing spec builds the component with `new AndroidTvAppsComponent(adb, state, modal, checks)`; pass a fake `adb` with spies (`install`, `uninstall`, `apkManifest` → `{packageId: 'il.co.yes.yesplus', versionName: '5.0.82'}`, `listPackages`), and a `modal.open` that returns a ref whose `result` the test resolves with the clicked button's action value. Drive it through `onDrop(['/x/yes.apk'])`. Specs:
  1. `install` rejects with the downgrade text → `modal.open` is called with `size: 'md'`, `positive: 'Close'`, `negative: 'Delete and install'`, `negativeStyle: 'danger'`, `alternative: 'Downgrade, keep data'`, `alternativeStyle: 'success'`, no `positiveStyle: 'danger'`, and a `message` with no `INSTALL_FAILED`.
  2. Same with the signature refusal → no `alternative`.
  3. The name in `message` is the list name when `this.packages` holds the id (`Yes+`), else the package id.
  4. Result `'delete'` → `uninstall('192.168.1.20:5555', 'il.co.yes.yesplus', false)` then a second `install`, in that order.
  5. Result `'keep'` → `uninstall(..., true)` then the second `install`.
  6. Result `'close'` or a dismissed dialog → `uninstall` not called, `install` called once, no failure dialog.
  7. After `'keep'`, the second `install` rejects → a failure dialog whose message says the app was removed from the TV but its data was kept (not only adb's text).
  8. After `'delete'`, the second `install` rejects → a "Failed to install" dialog.
  9. `install` rejects with `INSUFFICIENT_STORAGE` → today's dialog (title `Failed to install`, positive `Close`, no `negative`), `apkManifest` not called.
  10. `apkManifest` rejects → today's dialog.
  11. `installing` stays `true` while the prompt is open (a second `onDrop` calls `install` no more times).

- [ ] **Step 2: Run** `npm run ng -- test --browsers=TauriDesktop --watch=false --include='**/android-tv-apps.component.spec.ts'`. Expected: the new specs FAIL.

- [ ] **Step 3: Implement.**
  - Delete the `REPLACE_REFUSED` constant; use `installRefusal(message)`.
  - Add `askToReplace` as specified above.
  - `installApkFile`: in the `catch`, call `installRefusal(extractMessage(e, ''))`. If `null`, show today's dialog. Otherwise read the package id with `apkManifest` (on failure → today's dialog) and `await askToReplace(...)`; `'close'` → just `return` (the `finally` still clears `installing` and closes the progress dialog); `'keep'` / `'delete'` → `uninstall(serial, id, choice === 'keep')`, then `install`, then `invalidatePackages` + `loadPackages()`. A failure inside that second attempt shows a "Failed to install" dialog; after `'keep'` its message is our own sentence (app removed, data kept) instead of the raw error.
  - `installFromLibrary`: replace its inline "Uninstall first?" `MessageDialogComponent.open` with `askToReplace`, keeping its `-d` install and its progress percentages. The Cancel button becomes Close; it gets the keep-data button too.

- [ ] **Step 4: Run the same command, then the full suite** `npm run ng -- test --browsers=TauriDesktop --watch=false` and `cargo test -p qa-tool`. Expected: all PASS.

- [ ] **Step 5: Check it in the running app** (`npm run start`; first `lsof -i :4281` — a stale server there shows the old build). Use a non-critical app that is logged in, with a newer build on the ATV14 TV than the file. Install → From file, pick the older APK. Expected: blue info icon, title "Newer version on the TV", no adb text, three buttons (solid green Keep data, solid red Delete, solid blue Close). **Close** leaves the app untouched. **Downgrade, keep data**: after the install, launch the app — record whether it is still logged in. **Delete and install**: installs and the app starts logged out. Repeat once via drag-and-drop (`AGENTS.md` says drop-to-install was never tried with a real drag).

### Task 4: Document it

**Files:**
- Modify: `AGENTS.md` (Android TV section, near "APK Library → Install", which currently says "Both make the dialog offer uninstall-and-install")

- [ ] **Step 1:** Add: Install → From file / drop and Install → From library show the same prompt (`install-refusal.ts`, `askToReplace`) for `INSTALL_FAILED_VERSION_DOWNGRADE` and `INSTALL_FAILED_UPDATE_INCOMPATIBLE`: plain-words message, **Downgrade, keep data** (solid green, `adb uninstall -k`, downgrade only), **Delete and install** (solid red), **Close** (solid blue, as before); `MessageDialogConfig.negativeStyle` / `alternativeStyle` and `btn-safe`; the phone page keeps its own copy. Write down what Task 3 step 5 found — whether the login survived keep-data and on which TV — or say it was not tried.

## Self-review

- Request coverage: no full error (Task 1 wording; specs assert no `INSTALL_FAILED` or digits); own words saying a downgrade needs a removal (Task 1); blue Close kept, blue icon, red Delete, green Keep data (Task 2 styles, Task 3 `askToReplace`); the app name follows the app (Task 1 spec with `Netflix`, Task 3 spec 3); keep-data button (Task 2 flag, Task 3 `'keep'`).
- Names match across tasks: `installRefusal`, `refusalDialog`, `askToReplace`, `InstallRefusal`, `negativeStyle`, `alternativeStyle`, `btn-safe`, `keepData` / `keep_data`, `uninstall_args`.
- Assumptions to confirm: the library path is changed too; a different-signature refusal gets Close + Delete only; the phone page is left alone; keep-data may not keep the login on every app (checked in Task 3 step 5).
