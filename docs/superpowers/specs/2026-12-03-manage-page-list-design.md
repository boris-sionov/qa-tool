# Manage page: compact device list (Samsung, Android TV, LG)

Short design. Written 2026-12-03, from the conversation with Boris. Not committed (his rule).

## Intent
QA opens a platform's Manage page to see which TVs are up, add a TV, and change a TV's IP.
Today the page is a big header with four buttons plus large cards whose buttons compete with each
other, and clicking a card does nothing (Android TV only re-checks it; Samsung and LG ignore the click).

## What Boris decided
- Layout **A**: one compact row per device, with **quick IP edit**.
- A click on a row **opens** the device, as on the Home stage: select it, go to that platform's Apps page.

## Design
- **Row:** status dot, name, IP, chevron. The whole row is the click target.
- **Hover actions** on the row: pencil (quick IP edit), Disconnect, Delete. They do not open the device.
- **Quick IP edit:** the pencil turns the IP into a text field in the row. Enter or the check saves,
  Esc cancels. Same validation as the Edit dialog (IPv4, not another saved device's address), saved
  through the existing `replaceDevice` / LG `addDevice`, so no duplicate is left behind. The row has a
  "More options" link that opens the existing `EditDeviceComponent` (name, Samsung certificate, LG
  passphrase). That dialog stays; it is just no longer the first thing a click on Edit gives.
- **Header:** title with "N of M connected" and one primary **Add new device**. **Scan devices** stays
  visible as secondary (it is how most devices get added). Requirements (Samsung), Disconnect all and
  Delete all move into a **⋯ menu**. The 2x2 button grid goes away.
- **Status dot:** same `<app-status-dot>` and `ReachabilityService` as the device picker, so it means
  "the port answers". Android TV keeps its richer states (connected / Allow on TV / not connected)
  from `AdbStateService`. Ordering: connected first, as the picker does.
- Spinners on every action stay (`busyBtn` / `atLeast`).

## Approaches
1. **One shared row list for all three platforms (chosen, my call).** Rewrite
   `shared/components/device-list/` as rows and use it from Samsung, LG and Android TV; delete the
   three copies of card markup and styles. It is the only way the three stay identical, which is what
   Boris asked for earlier ("everything the same").
2. Restyle each page's own markup. Less moving parts per page, but three copies that drift again.
   Rejected.

## Goals / non-goals
- Goals: the three tasks (who is connected, add, change IP) take one glance or one click; the three
  pages are identical in layout and behaviour.
- Non-goals: no change to the add wizards, Scan dialog, Edit dialog internals, Home page, or
  VIDAA / Android Phone (they have no saved list). No new connection checks beyond what exists.
- Anti-goal: a row where a stray click on Delete or Disconnect is easier than opening the device.

## Left to the builder
Exact spacing and icon choices (use `_btn.scss` mixins and the existing tokens), the ⋯ menu
component (reuse an existing dropdown if the app has one, otherwise `ngbDropdown`), keyboard handling
of the inline field.

## Calls I made (to check)
- Pencil edits **IP only** inline; everything else is behind "More options".
- Scan stays visible next to Add.
- Clicking an unreachable TV still opens its Apps page, which already shows its own connection state.
- Samsung and LG gain a status dot they never had (port reachability).
