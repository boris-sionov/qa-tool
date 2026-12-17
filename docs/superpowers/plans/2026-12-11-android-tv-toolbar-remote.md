# Android TV Toolbar And Remote Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the Android TV remote (old branch `feat/atv-remote`) onto current `main` as a popup opened from a two-row Apps toolbar that shows all five buttons with words.

**Architecture:** The branch's Rust commands (`adb_key_event`, `adb_input_text`), service methods and modal `AndroidTvRemoteComponent` are cherry-picked onto a new branch from `main`, hardened where the Review Focus asks, and wired to a **Remote** button. The Apps toolbar becomes a 6-column, 2-row grid (top: Remote, Pair remote; bottom: Screenshot, Collect logs, Install ▾).

**Tech Stack:** Tauri 2 / Rust (`src-tauri/src/plugins/adb.rs`), Angular 18.2 (non-standalone `AndroidTvModule`), ng-bootstrap `NgbModal`, Karma + Jasmine in a Tauri window.

**Spec:** `docs/superpowers/specs/2026-12-11-android-tv-toolbar-remote-design.md`

## Global Constraints

- Work on a new branch `feat/atv-remote-toolbar` cut from current `main`. `feat/atv-remote` (and its worktree `../smart-tv-qa-tool-remote`) stay untouched.
- **No commits, pushes or PR until Boris says so** (Task 6). Until then every step leaves changes uncommitted (`git cherry-pick -n`).
- Toolbar: all five buttons visible **with full words**, no Tools menu, no icon-only. Height 64 px → **112 px** (2 × 40 px buttons + 8 px gap + 12 px padding top and bottom). Right side is a 6-column grid **470 px** wide; top buttons span 3 columns, bottom buttons span 2. `‹ Devices`, name and status dot stay on the left, vertically centred.
- Remote opens as a **modal popup** (`NgbModal`, `{centered: true}`), the branch's dialog unchanged in look. Remote is disabled unless `connection.status === 'connected'`.
- Other platforms' toolbars are not touched. Samsung keeps its own remote dialog.
- A new Tauri command goes in all three places (`generate_handler!` in `samsung_tizen.rs`, `build.rs` command list, `permissions/adb-manager/default.toml`); `cargo test -p qa-tool acl_tests` must pass.
- Buttons use the mixins of `src/styles/_btn.scss` (`btn-base(40px)`, `btn-secondary`, `btn-primary`), no new colours.
- AGENTS.md is the only instruction file (never create `CLAUDE.md`); no `§` symbol; do not commit the generated `src/build-info.json` (`git checkout src/build-info.json` after `npm run start`/`build`).
- Run Angular through `npm run ng -- …`, never `npx ng`. Make sure port 4281 is free (`lsof -i :4281`) before `npm run start`.

## Review Focus

1. **Enter / Space with a button focused in the popup** — Boris clicks "Up", then presses Enter: the browser would click "Up" again *and* we press OK. Expect exactly one key (the mapped one); `onKey` must `preventDefault()`.
2. **Typing in the popup's text field** must never press TV keys (Backspace, Space, arrows, Home, Enter inside the field). Tested via the `input, textarea` guard.
3. **Hebrew (or any non-ASCII) in the text field** — `input text` cannot type it and fails silently. Expect a clear error in the popup, not a silent no-op.
4. **A keycode that is not a bare name** (`KEYCODE_UP; reboot`, empty string) must be refused before it reaches the TV's shell.
5. **Remote double-click, TV drops, page leave, device change** — expect one popup only, and the popup closes itself when the connection is no longer `connected`, the serial changes, or the Apps page is destroyed. A press that fails shows its error in the popup and the next press still works.

---

### Task 1: Branch and Rust backend

**Files:**
- Modify: `src-tauri/src/plugins/adb.rs`, `src-tauri/src/plugins/samsung_tizen.rs`, `src-tauri/build.rs`, `src-tauri/permissions/adb-manager/default.toml`
- Test: `src-tauri/src/plugins/adb.rs` (`mod tests`)

**Interfaces:**
- Produces (Rust, `#[tauri::command]`): `adb_key_event(app, serial: String, keycodes: Vec<String>) -> Result<(), Error>`, `adb_input_text(app, serial: String, text: String) -> Result<(), Error>`.
- Produces (private helpers, tested): `fn bad_keycode(keycodes: &[String]) -> Option<&String>`, `fn check_text(text: &str) -> Result<(), String>`, `fn input_text_args(text: &str) -> String`.

- [ ] **Step 1: Create the branch and bring the three commits over without committing**

Run: `git switch -c feat/atv-remote-toolbar main && git cherry-pick -n 088ff29 dab104b 50b588a`
Expect conflicts. Resolve them keeping **both sides** in `adb.rs`, `samsung_tizen.rs`, `build.rs`, `default.toml`, `adb.service.ts` (the command lists next to `adb_open_remote_pairing` and the service methods `keyEvent` / `inputText` after `forceStop`). Resolve `AGENTS.md` to **main's version** (`git checkout HEAD -- AGENTS.md`; Task 5 writes the notes). In `android-tv-apps.component.{html,ts}` take **main's version** too (`git checkout HEAD -- …`; Tasks 3 and 4 wire the button), but keep the new files `android-tv/remote/*` and the `android-tv.module.ts` declaration.
Verify: `git status --short` lists exactly `adb.rs`, `samsung_tizen.rs`, `build.rs`, `default.toml`, `adb.service.ts`, `android-tv.module.ts`, `android-tv/remote/*` (3 new files) and the untracked spec and plan docs; `grep -n "<<<<<<<\|>>>>>>>" -r src src-tauri/src src-tauri/build.rs src-tauri/permissions` prints nothing.

- [ ] **Step 2: Write the failing tests** in `adb.rs` `mod tests` (keep the existing `input_text_survives_the_shell`):

```rust
#[test]
fn bad_keycode_lets_names_and_numbers_through() {
    let ok = vec!["KEYCODE_DPAD_UP".to_string(), "66".to_string()];
    assert_eq!(bad_keycode(&ok), None);
}

#[test]
fn bad_keycode_refuses_shell_text_and_empty() {
    let bad = vec!["KEYCODE_HOME".to_string(), "KEYCODE_UP; reboot".to_string()];
    assert_eq!(bad_keycode(&bad), Some(&"KEYCODE_UP; reboot".to_string()));
    assert!(bad_keycode(&["".to_string()]).is_some());
}

#[test]
fn check_text_is_ascii_only() {
    assert!(check_text("free tv 123 & co").is_ok());
    assert!(check_text("שלום").is_err());
    assert!(check_text("café").is_err());
}
```

- [ ] **Step 3: Run them and see them fail**

Run: `cargo test -p qa-tool bad_keycode check_text`
Expected: FAIL, `bad_keycode` / `check_text` not found.

- [ ] **Step 4: Implement** `bad_keycode` and `check_text` in `adb.rs`, and call them: `adb_key_event` returns `Error::new(format!("Invalid keycode: {bad}"))` when `bad_keycode` finds one (move the branch's inline check into the function: every char `is_ascii_alphanumeric() || '_'`, non-empty). `adb_input_text` returns `Error::new(message)` when `check_text` fails; the message names the problem for QA: *"The TV's text input takes English letters, digits and symbols only (no Hebrew or other scripts)."*

- [ ] **Step 5: Run the Rust tests**

Run: `cargo test -p qa-tool`
Expected: PASS, including `acl_tests` (3 tests) and the three new ones plus `input_text_survives_the_shell`.

---

### Task 2: Service check and the Remote popup, with its tests

**Files:**
- Modify: `src/app/android-tv/remote/android-tv-remote.component.ts` (only if a test below fails against the branch's code)
- Create: `src/app/android-tv/remote/android-tv-remote.component.spec.ts`

**Interfaces:**
- Consumes: `AdbService.keyEvent(serial: string, keycodes: string[]): Promise<void>`, `AdbService.inputText(serial: string, text: string): Promise<void>` (from Task 1's cherry-pick, `adb.service.ts`); `AndroidTvRemoteComponent` public API: `press(keycode: string): void`, `sendText(): void`, `onKey(event: KeyboardEvent): void`, fields `text`, `error`, `pressing`.
- Produces: a component the Apps page opens with `inst.device` and `inst.serial` set.

The component is built by hand in tests, no TestBed: `new AndroidTvRemoteComponent({dismiss() {}} as NgbActiveModal, adbStub as unknown as AdbService)`.

- [ ] **Step 1: Write the spec** `android-tv-remote.component.spec.ts`. `adbStub.keyEvent` / `inputText` are `jasmine.createSpy` returning promises the test resolves by hand. Tests:
  - `'sends presses made while one is in flight as one call, in order'`: press A (held), press B, press C, release A → `keyEvent` calls `[['A'], ['B','C']]`.
  - `'keeps typed text between the keys it was typed between'`: press A (held), `text = 'x'; sendText()`, press B, release all → order `keyEvent(['A'])`, `inputText('x')`, `keyEvent(['B'])`.
  - `'maps arrows, Enter, Backspace, Home and Space and prevents the default'`: `onKey({key: 'Enter', target: document.body, preventDefault: spy})` → `keyEvent(['KEYCODE_DPAD_CENTER'])` and `preventDefault` called once (Review Focus 1); same for `' '` → `KEYCODE_MEDIA_PLAY_PAUSE`.
  - `'ignores keys typed in the text field'`: event whose `target` is a real `<input>` element → no `keyEvent` call, `preventDefault` not called (Review Focus 2).
  - `'ignores keys it does not map'`: `{key: 'a'}` → nothing sent.
  - `'shows a failed press and still takes the next one'`: first `keyEvent` rejects with `new Error('boom')` → `error` contains `boom`; second press resolves → `error` is `null`.

- [ ] **Step 2: Run the spec**

Run: `npm run ng -- test --browsers=TauriDesktop --watch=false --include='**/android-tv-remote.component.spec.ts'`
Expected: all six pass against the branch's component. Fix the component only where a test shows a real defect (the `preventDefault` and the `input, textarea` guard are already in the branch's `onKey`).

- [ ] **Step 3: Check the build is still clean**

Run: `npm run ng -- build --configuration development`
Expected: no errors (the module already declares the component and, if `ngModel` complains, import `FormsModule` in `AndroidTvModule`).

---

### Task 3: Two-row toolbar

**Files:**
- Modify: `src/app/android-tv/apps/android-tv-apps.component.html`, `src/app/android-tv/apps/android-tv-apps.component.scss`
- Modify: `src/app/shared/components/install-menu/install-menu.component.ts`, `.html`, `.scss`

**Interfaces:**
- Produces: `InstallMenuComponent` gets `@Input() fill = false` — when true the host is `display: block` and the button (single-source button or dropdown toggle) is 100 % wide and 40 px high, so it fills its grid cell. Other platforms leave it off and look as before.

- [ ] **Step 1: Install menu `fill` input** — add the input, a host class binding `[class.fill]="fill"`, and in `install-menu.component.scss`: `:host(.fill) { display: block; }`, `:host(.fill) .d-inline-block { display: block !important; }`, `:host(.fill) .btn { width: 100%; height: 40px; }`.

- [ ] **Step 2: Toolbar markup** — replace `.install-btn-container` with `<div class="toolbar-actions">` holding, in this order: **Remote** (`class="toolbar-btn span-3"`, `bi-controller`, `[disabled]="!serial || connection.status !== 'connected'"`, `(click)="openRemote()"`, `title="Control the TV with an on-screen remote"`), **Pair remote** (`span-3`, existing icon, handler and title), **Screenshot** (`span-2`, existing), **Collect logs** (`span-2`, existing), `<app-install-menu class="span-2" [fill]="true" …existing bindings>`. Rename the old `collect-logs-btn` class to `toolbar-btn` in this template and its scss.

- [ ] **Step 3: Toolbar styles** — in `android-tv-apps.component.scss`: `.manager-toolbar` `min-height` and `height` 64px → `112px`. Add `.manager-toolbar .toolbar-actions { display: grid !important; grid-template-columns: repeat(6, 1fr); grid-template-rows: repeat(2, 40px); gap: 8px; width: 470px; align-content: center; flex: 0 0 auto; }` — the `!important` and the two-class selector are needed because `.manager-toolbar > div` forces `display: flex !important`. `.span-3 { grid-column: span 3 }`, `.span-2 { grid-column: span 2 }`, `.toolbar-btn { @include btn-base(40px); @include btn-secondary; width: 100%; justify-content: center; white-space: nowrap; }`. Delete the now unused `.install-btn-container` block.

- [ ] **Step 4: Check the layout in the browser** — `npm run start` (port 4281 free first), open `http://localhost:4281/android-tv/apps` in the built-in browser with a saved device seeded in `localStorage` key `freetv-android-tv-devices` (one device `{name, ip, port: 5555}`, as `AdbStateService` stores them) so the toolbar shows. Expect: toolbar 112 px tall, Remote and Pair remote on top, Screenshot / Collect logs / Install ▾ below, every label fully visible, `‹ Devices` + name centred on the left; Remote disabled (no TV). Remove the seeded key afterwards. Screenshot as proof.

---

### Task 4: Open the Remote popup from the Apps page

**Files:**
- Modify: `src/app/android-tv/apps/android-tv-apps.component.ts`

**Interfaces:**
- Consumes: `AndroidTvRemoteComponent` (`device`, `serial` inputs), `NgbModal` (`this.modalService`, already injected), `NgbModalRef`.
- Produces: `openRemote(): void`; private field `remoteRef: NgbModalRef | null`.

- [ ] **Step 1: Implement `openRemote()`** — returns when `!this.selected || !this.serial || this.remoteRef` (no second popup, Review Focus 5); otherwise `modalService.open(AndroidTvRemoteComponent, {centered: true})`, sets `device` and `serial` on `componentInstance`, stores the ref, and clears it in `ref.result.finally(...)` (use `.catch(() => {})` for the dismiss rejection).

- [ ] **Step 2: Close it when it stops being valid** — in the existing `connection$` subscription (`this.sub.add(this.state.connection$.subscribe(...)`, where `this.connection = conn`), call `this.remoteRef?.dismiss()` when `conn.status !== 'connected'` or the serial differs from the one the popup was opened with. In `ngOnDestroy` dismiss it too.

- [ ] **Step 3: Build and run the unit specs**

Run: `npm run ng -- build --configuration development` then `npm run ng -- test --browsers=TauriDesktop --watch=false`
Expected: build clean, all specs pass.

- [ ] **Step 4: Try it from source** — `npm run start`; with a real TV open on Apps: Remote opens the popup; a second click while it is open does nothing; pressing **Devices** (back) or unplugging the TV closes it; with no TV Remote is disabled. Record what was seen.

---

### Task 5: AGENTS.md

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Write the notes** under Android TV, after the "Pair Remote" subsection, as a **Remote** subsection (not copied from the branch's stale text, which also repeated `getAppIcon` / `assets/app-icons`). Facts to carry over: popup opened from the Apps toolbar (`AndroidTvRemoteComponent`, `android-tv/remote/`, modal); buttons are `adb shell cmd input keyevent KEYCODE_*` (`adb_key_event`), text field is `cmd input text` (`adb_input_text`, spaces as `%s`, argument single-quoted for the TV's shell, **ASCII only — Hebrew is refused with a message**); `cmd input` ~70 ms, plain `input` ~1 s fallback when `cmd input` errors or prints anything; the Xiaomi MiTV-AFKR0 (Android 11, Google TV) prints `No shell command implementation.` to **stderr** and exits 0, hence `2>&1`; presses made while one is in flight go together as one `input keyevent A B C` (four keys 1.2 s instead of 3.6 s); keyboard map (arrows, Enter, Backspace, Home, Space) ignored while typing in the field; keycodes are validated as bare names; the popup is closed when the connection leaves `connected`, the device changes or the page is left; layout reuses the Tizen remote's stylesheet. Checked on that TV 2026-11-02: Google TV ignores injected `KEYCODE_SETTINGS` (Settings runs `am start -a android.settings.SETTINGS`), no Menu button, FreeTV's reactions (Play/Pause opens the pause screen, Channel ± the programme grid, number keys / Rewind / Fast-forward do nothing on live), FreeTV sets `FLAG_SECURE`. State what was **not** tried: the Mi Stick, the ATV14 TV, the two-row toolbar on a real TV unless Task 4 Step 4 did.
- [ ] **Step 2: Update the neighbours** — in "App Lists Look The Same On Every Platform" (toolbar line) and the "Pair Remote" subsection ("Apps toolbar, beside Screenshot"): the Android TV toolbar is two rows, top **Remote** · **Pair remote**, bottom **Screenshot** · **Collect logs** · **Install ▾**, 112 px, other platforms unchanged.
- [ ] **Step 3: Check** `git diff --stat AGENTS.md` shows only these additions and edits; no `§`.

---

### Task 6: Hand over, then commit, push and PR on Boris's word

- [ ] **Step 1: Final verification** — `cargo test -p qa-tool`, `npm run ng -- build --configuration development`, `npm run ng -- test --browsers=TauriDesktop --watch=false` all green; `git checkout src/build-info.json` if dirty; `git status --short` shows only intended files.
- [ ] **Step 2: Ask Boris to try it** (`npm run start`, a real TV: all remote keys, Settings, text, Hebrew refusal, popup closing) and **wait for his go**. Do not commit before.
- [ ] **Step 3: On his go** — commit in logical commits (backend; remote popup + spec; toolbar; docs including the spec and this plan), each ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; `git push -u origin feat/atv-remote-toolbar`; open one PR whose body ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`; then `mcp__ccd_pr__get_status` and `bind_pr` if unbound.
- [ ] **Step 4: Clean up** — stop the visual-companion server (the brainstorming skill's `scripts/stop-server.sh` on `/private/tmp/claude-501/s/877945876254/scratchpad/.superpowers/brainstorm/42831-1796982037/`). Leave `feat/atv-remote` and its worktree for Boris to delete.
