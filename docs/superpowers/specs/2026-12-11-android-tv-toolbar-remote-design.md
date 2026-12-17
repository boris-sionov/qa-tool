# Android TV Apps toolbar: two rows, and the remote as a popup

Status: **draft for approval**, 2026-12-11. Size: a small change (one page's toolbar plus bringing an
existing feature forward). Not committed.

## Why

QA tests FreeTV on an Android TV and needs the TV's remote while doing it (move around the app, answer a
prompt, type a search) without reaching for the physical one. That feature exists, unmerged, on
`feat/atv-remote` (3 commits, 2026-11-02, a dialog with a d-pad, Back/Home/Power/Settings, media, volume,
channel, number keys and a text field; every key checked on a Xiaomi MiTV). It is 207 commits behind
`main` and conflicts in six files.

Adding it as a fifth button would crowd the toolbar, which already holds four labelled buttons (Collect
logs, Screenshot, Pair remote, Install). Hiding things behind icons or a Tools menu was tried as mockups
and rejected: icons were unclear, and a menu makes Screenshot and Collect logs two clicks.

## Goals

- All five actions stay visible, with their words: **Remote, Pair remote, Screenshot, Collect logs, Install**.
- The toolbar is twice as tall (about 56 px to 112 px) and its buttons sit in two rows, two over three.
- **Remote opens as a popup window**, the dialog the branch already has.
- `feat/atv-remote` reaches `main`, current with it, in one PR.

## Non-goals

- No Tools menu, no icon-only buttons.
- No change to the other platforms' toolbars (Android Phone's has Mirror screen, Collect logs, Screenshot,
  Install and may want the same treatment later; Samsung has its own remote dialog and keeps it).
- No new remote keys beyond what the branch has.

## Anti-goals (a failure even if it works)

- Typing in the app filter or the remote's own text field must never also press keys on the TV.
- The popup must not be able to stay open by accident after the TV changes or the page is left.

## Approaches considered

| | Verdict |
|---|---|
| Fifth button next to the four | Too wide and crowded: the reason for this work |
| Icon-only secondary buttons | Icons were not clear enough |
| One **Tools** menu (Remote outside it) | Looked good, but hides Screenshot / Collect logs behind a click; Boris chose the two-row bar instead |
| **Two rows, all five visible** | **Chosen** |
| **Remote as a popup window** (as on the branch) | **Chosen**: Boris's call |
| Remote as a docked side panel | Proposed first (it would stay open beside the list), rejected by Boris |

## Design

**Toolbar** (`android-tv-apps.component.html/.scss`). The device chip and name stay on the left, centred in
the taller bar. On the right a 6-column grid, about 470 px wide, equal row widths:

```
‹ Devices  ATV14 TV ●        [   Remote   ] [ Pair remote ]
                             [ Screenshot ] [ Collect logs ] [ Install ▾ ]
```

Top row: **Remote**, **Pair remote** (the remote topic). Bottom row: **Screenshot**, **Collect logs**,
**Install ▾** (the install menu keeps its own dropdown). The buttons use the existing button mixins
(`btn-secondary`, `btn-primary`), 40 px high, as the current ones do. **Remote** is disabled unless
the TV's connection is `connected`.

**Popup.** **Remote** opens the branch's dialog, centred, closed by its X or Escape. It holds the d-pad,
Back / Home, Power / Settings, rewind / play-pause / fast-forward, volume, mute, channel, number keys, a
text field and an error line. The Remote button is enabled only while the TV is `connected`.

**Component.** `AndroidTvRemoteComponent` is taken from the branch as it is, still a modal opened with
`NgbModal`; `openRemote()` on the Apps page opens it with `device` and `serial`. Its logic stays: presses
made while one is in flight are batched into one `input keyevent` call, text is sent between the keys it
was typed between, and the keyboard map (arrows, Enter, Backspace, Home, Space) is ignored whenever focus
is in an `input` or `textarea`. It reuses the Tizen remote dialog's stylesheet.

**Rust and services.** Unchanged from the branch: `adb_key_event` (`cmd input keyevent`, with the plain
`input` fallback and `2>&1` for firmware without `cmd input`) and `adb_input_text` (spaces as `%s`, ASCII
only). Both go in all three places (`generate_handler`, `build.rs`, `permissions/default.toml`) next to
`adb_open_remote_pairing`; `acl_tests` must pass.

**Getting it onto `main`.** New branch `feat/atv-remote-toolbar` from `main`; the branch's three commits are
brought over by hand where they conflict (the lists in `adb.rs`, `samsung_tizen.rs`, `default.toml`,
`adb.service.ts`, the Apps component and template), keeping both sides. The branch's `AGENTS.md` text is
not copied as it stands: parts of it (the old `getAppIcon` and icon notes) are stale on `main`. Only the
remote notes come over, rewritten for the popup and the two-row toolbar.

## My calls (change any of them)

- Remote is disabled until the TV is `connected`, as on the branch.
- Pair remote keeps its name and sits next to Remote.
- The popup is modal, like the branch's; making it non-blocking (no dark backdrop, so the list stays
  clickable behind it) is possible later if QA wants it.
- Screenshots of the remote on a real TV are not required; the keys are re-checked on the Mi Stick before merge.

## Left to the builder

Exact paddings and the toolbar's responsive behaviour below the window's usual width; the `title` text on
each button.

## Not yet verified

The branch was checked on a Xiaomi MiTV (Google TV) in November 2026. The Mi Stick and the ATV14 TV have not
been tried with it, and neither has the two-row toolbar.
