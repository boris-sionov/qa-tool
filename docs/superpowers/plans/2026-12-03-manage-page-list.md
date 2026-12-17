# Manage page: compact device list — Implementation Plan

> Executed natively in one session (Boris said "start building" after approving the design).

**Goal:** Samsung, Android TV and LG Manage pages show one compact row list with quick IP edit, a click opens the device, and a slim header with one Add button and a ⋯ menu.

**Spec:** `docs/superpowers/specs/2026-12-03-manage-page-list-design.md`

## Global Constraints
- One spinner component (`<app-spinner>`), buttons from `styles/_btn.scss`, tokens `#5B9FF5` / `#0F172B`.
- Page actions keep the `act(key, arg)` + `busyBtn` pattern; every click shows a spinner (`atLeast`).
- No commits. Update AGENTS.md (Device Picker / Edit sections).

## Tasks
1. **`shared/components/manage-header/`** (new, standalone `ManageHeaderComponent`): inputs `title`, `subtitle`, `menu: ManageMenuItem[]` (`{key,label,icon,danger?,warn?,disabled?,title?}`), `busy: string|null`; output `action: string` for Add (`'add'`), Scan (`'scan'`, only when `showScan`), and menu items.
2. **`shared/components/device-list/`** rewritten as rows. Inputs: `devices: ListedDevice[]`, `statuses?` (probes ports itself when absent, like the picker), `selected`, `busy`, `disconnectTitle`, `save: (dev, ip) => Promise<unknown>`. Outputs: `pick` (open), `more` (full Edit dialog), `disconnect`, `remove`. Inline IP edit owned by the component (IPv4 + not taken).
3. **`shared/ipv4.ts`**: `isIpv4(ip)`, used by `EditDeviceComponent` and the list.
4. **Wire Samsung, Android TV, LG pages**: new header, list, `openDevice` (select + navigate to `../apps`), quick-save through the same replace logic as the Edit dialog; delete old hero/card markup and styles.
5. **Verify**: `npx ngc -p tsconfig.app.json --noEmit`, dev server compile, AGENTS.md.
