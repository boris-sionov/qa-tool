# Android Phone live logs (Log tab) — design

Approved by Boris on 2026-12-10 (approach A).

## Intent

QA wants the live per-app debug log that Android TV has (Apps → **Logs**) on Android Phone, so a
tester can watch a FreeTV mobile app's logcat without saving a file and opening it. Today the phone
only has **Pull logs** (one-off `logcat -d` saved to Downloads).

## Findings that shape it

Checked on a Samsung SM_S928B with the prod build `tv.freetv.mobile.android` 1.56.1 (release,
React Native), on 2026-12-10:

- It writes **no** `HttpCurlLoggingInterceptor` lines, even while an episode starts playing. The TV
  viewer's **Network** tab has nothing to build from, so it is not offered on the phone.
- It does log the player config and tracking: URLs with session ids (`.../sessions/<uuid>`,
  `sessionId=`, `customerId=`). The raw Log tab is useful; the secrets mask must cover those.
- The UAT build (`.uat`) was not tested; Boris says to leave it. If it ever prints the curl lines the
  Network tab can be switched on by dropping the flag below.

## Goals

- A **Logs** button on every phone app row (between Launch and Kill), opening a live, app-filtered
  logcat view: level filter, search, pause, clear, copy, *Show secrets* toggle.
- One viewer for TV and phone: a later fix lands in both.

## Non-goals / anti-goals

- No Network tab on the phone. No Rust changes (`adb_logcat_start` / `adb_logcat_stop` are generic).
- Do not touch **Pull logs**. Do not change how the TV viewer behaves.

## Approaches considered

| | |
|---|---|
| **A — shared viewer (chosen)** | Move the viewer to `shared/components/log-viewer/`; the device serial comes in from outside; a `logsOnly` flag hides the Network tab. |
| B — copy the Log tab into a phone page | Rejected: every log fix would have to be made twice. |
| C — export the TV component and import `AndroidTvModule` in the phone module | Rejected: pulls the TV module and its routes into the phone module. |

## Design

- `git mv src/app/android-tv/logs/{android-tv-logs.component.*,logcat.ts,viewers.ts,*.spec.ts}` into
  `src/app/shared/components/log-viewer/` (component renamed `LogViewerComponent`, selector
  `app-log-viewer`). `collect-logs.component.*` stays with Android TV (it is the TV's dialog).
  Declared and exported by `SharedModule`; the TV module drops its declaration.
- The viewer gets its device from a route-data/query pair rather than `AdbStateService`:
  `serial` as a query param (TV: from its selected device; phone: from `PhoneStateService.current`)
  and `logsOnly` from route data. It still shows the existing "No device or app selected" error when
  either is missing.
- Routes: TV `logs` keeps its path (and keeps working); phone gets `logs` under `/android-phone`
  with `data: {logsOnly: true}`.
- Phone apps list: a **Logs** `routerLink` button per row with `{pkg, name, serial}`.
- `maskLine` also hides `/sessions/<uuid>` and `sessionId=<uuid>` values; covered by a spec in the
  existing `logcat.spec.ts`.

## Left to the builder

Exact class/CSS names, button icon (`bi-terminal`, as on the TV), spec wording. The uncommitted
2-line edit in `android-tv-logs.component.ts` (use `CURL_TAG`) moves with the file.

## Verification

`npm run ng -- test --browsers=TauriDesktop --include='**/logcat.spec.ts' --watch=false`, then
`npm run start` with a phone plugged in: open Logs from a phone app row, launch the app, see its
lines; open Logs from an Android TV row and check the Network and Log tabs still work. Port 4281 must
be free first.
