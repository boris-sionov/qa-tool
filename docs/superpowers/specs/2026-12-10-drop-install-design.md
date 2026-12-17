# Drop a file to install it (Android TV, Android Phone, Samsung, LG)

## Intent
QA drags a package from Finder / Explorer onto an Apps page and it installs, instead of
Install → From file → pick. The drop first checks the file can go on *this* platform: an `.apk`
works on Android TV and phones, not on Samsung or LG, and so on.

## Goals
- Same install as "From file" (same progress and error dialogs), reached by dropping.
- Verdict shown while hovering, before the drop: green "Drop to install on <device>" or red with
  the reason ("app.apk is an Android app, which Samsung TV can't install — it takes .wgt, .tmg, .tpk").
- Rejected drops do nothing.

## Non-goals / anti-goals
- VIDAA (no files). Drops with no device open, or while a dialog is open, are ignored.
- No content sniffing: the check is by extension, like the file picker's filter.
- A wrong file must never reach the install.

## Accepted files
| Platform | Accepts | Notes |
|---|---|---|
| Android TV | `.apk`, one file | `.xapk` rejected: only the phone flow unpacks it |
| Android Phone | `.apk`, `.xapk`, many files | grouped by app, as the Install button does; one bad file rejects the drop |
| Samsung | `.wgt`, `.tmg`, `.tpk`, one file | what the picker allows |
| LG | `.ipk`, one file | |

## Approaches
1. Native Tauri drag-drop events (chosen): the webview gets real file paths, and the path is known
   on hover, so the verdict can show before the drop. Needs `dragDropEnabled: true`
   (it was `false` since the first commit; nothing in the app uses HTML5 drag).
2. HTML5 `drop` events: no file paths in a desktop webview, so the installs, which take paths, can't run.
3. Read dropped bytes and write a temp file: slow for 100+ MB packages, pointless given option 1.

## Design
- `shared/package-kinds.ts` — `checkDroppedFiles(platform, paths)` → verdict. Unit-tested.
- `<app-package-drop>` (`shared/components/package-drop/`) — listens to
  `getCurrentWebview().onDragDropEvent`, draws the overlay, emits `files` on an accepted drop.
- Each Apps page splits "pick a file" from "install this path" and handles `files` with the latter.
