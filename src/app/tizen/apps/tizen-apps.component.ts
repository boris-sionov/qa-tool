import {matches} from '../../shared/components/list-filter/list-filter.component';
import {AppConfig} from '../../../environments/environment';
import {Component, OnDestroy, OnInit} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {Router} from '@angular/router';
import {Subscription} from 'rxjs';
import {open as openUrl} from '@tauri-apps/plugin-shell';
import {ConnectionCheckService} from '../../core/services/connection-check.service';
import {SdbAppInfo, SdbService, WgtIcon} from '../../core/services/sdb.service';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';
import {ProgressDialogComponent} from '../../shared/components/progress-dialog/progress-dialog.component';
import {tizenSerial, TizenDevice, TizenStateService} from '../tizen-state.service';
import {PickerDevice} from '../../shared/components/device-picker/picker-device';
import {TizenWizardComponent} from '../wizard/tizen-wizard.component';
import {scanAndAddTizen} from '../wizard/scan-add';
import {TizenRemoteDialogComponent} from '../remote-dialog/tizen-remote-dialog.component';
import {isPriorityApp} from '../../shared/known-apps';
import {tizenEnvironmentIcon} from '../../shared/app-environment-icons';
import {brandIcon} from '../../shared/app-brand-icons';
import {RELEASE_PAGES} from '../../core/services/confluence.service';
import {BuildTab, ConfluenceBuildsDialogComponent} from '../../shared/components/confluence-builds/confluence-builds-dialog.component';

/**
 * The Samsung builds on "Releases Smart TV", told apart by file name. No store build: Samsung
 * re-signs a published app and offers no download of that package, and a retail TV will not
 * hand an installed one back over sdb.
 */
const TIZEN_TABS: BuildTab[] = [
    {label: 'PREPROD', kinds: [{label: 'PREPROD', match: /samsung-tizen-preprod-.*\.wgt$/i}]},
    {label: 'UAT', kinds: [{label: 'UAT', match: /samsung-tizen-uat-.*\.wgt$/i}]},
];
import {info as logInfo, warn as logWarn} from '@tauri-apps/plugin-log';
import {renderEnvironmentBadge, renderEnvironmentBadgeUrl, readIcon} from '../../shared/environment-badge';
import {InstallSource} from '../../shared/components/install-menu/install-menu.component';

@Component({
    selector: 'app-tizen-apps',
    templateUrl: './tizen-apps.component.html',
    styleUrls: ['./tizen-apps.component.scss'],
})
export class TizenAppsComponent implements OnInit, OnDestroy {
    readonly minimal = AppConfig.minimal;
    readonly installSources: InstallSource[] = [{id: 'file', label: 'From file', icon: 'bi-folder2-open'}, ...(AppConfig.minimal ? [] : [{id: 'confluence', label: 'From Confluence', icon: 'bi-journal-arrow-down', hint: 'The newest UAT or PREPROD build from Confluence'}])];
    selected: TizenDevice | null = null;
    private devices: TizenDevice[] = [];
    pickerDevices: PickerDevice[] = [];
    apps: SdbAppInfo[] | null = null;
    search = '';
    appVersions: Map<string, string> = new Map();
    appsError?: Error;
    loadingApps = false;
    installing = false;
    inspecting: string | null = null;
    /** App id whose Logs is starting: the debug launch takes a few seconds. */
    openingLogs: string | null = null;
    killing: string | null = null;
    certBannerDismissed = false;
    /** Why the environment badge was skipped, for the install result. */
    private iconProblem: string | null = null;
    /** Row artwork by app id — a bundled brand icon, or a badge drawn for a FreeTV build. */
    private listIcons = new Map<string, string>();
    private sub?: Subscription;

    get certProfile(): string | null { return this.state.getCertProfile(); }
    get showCertBanner(): boolean {
        return !!this.serial && !this.certProfile && !this.certBannerDismissed;
    }

    constructor(private sdb: SdbService, public state: TizenStateService, private modalService: NgbModal,
                private checks: ConnectionCheckService, private router: Router) {}

    /** The error card's **Check connection**. */
    readonly checkConnection = () => this.checks.tizen(this.selected!);

    ngOnInit(): void {
        this.loadDevices();
        this.sub = this.state.selected$.subscribe(dev => {
            this.selected = dev;
            this.apps = null;
            this.appsError = undefined;
            if (dev) this.loadApps();
        });
    }

    private loadDevices(): void {
        this.devices = this.state.getSavedDevices();
        this.pickerDevices = this.devices.map(d => ({key: tizenSerial(d), name: d.name, address: d.ip, port: d.port}));
    }

    /** The picker's Scan devices: find a TV on the network, add it, redraw the list. */
    async scanForTv(): Promise<void> {
        if (await scanAndAddTizen(this.modalService, this.devices.map(d => d.ip))) this.loadDevices();
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
    }

    get serial(): string | null {
        return this.selected ? tizenSerial(this.selected) : null;
    }

    // Sort order: FreeTV first, then the rest alphabetically
    isPriority(app: SdbAppInfo): boolean {
        return isPriorityApp(app.name, app.id, app.runtimeId, app.tizenId);
    }

    /** The rows on screen: every app, narrowed by the filter box. */
    get shownApps(): SdbAppInfo[] {
        return (this.filteredApps ?? []).filter(a => matches(this.search, a.name, a.id, a.tizenId));
    }

    /**
     * Every app the TV reports, FreeTV first and the rest alphabetically.
     *
     * The list used to keep only a fixed set of brands, which hid whatever QA had just
     * sideloaded — `13+` among them — behind a pattern nobody thought to extend. A Samsung TV
     * lists under two dozen apps, so showing all of them costs a few rows and no guessing.
     */
    get filteredApps(): SdbAppInfo[] | null {
        if (!this.apps) return null;
        return [...this.apps]
            .sort((a, b) => {
                const aPriority = this.isPriority(a);
                const bPriority = this.isPriority(b);
                if (aPriority !== bPriority) return aPriority ? -1 : 1;
                return a.name.localeCompare(b.name);
            });
    }

    /** The artwork for a row, or `null` while the placeholder stands. */
    iconFor(app: SdbAppInfo): string | null {
        return this.listIcons.get(app.id) ?? null;
    }

    /**
     * Works out each row's artwork once per list load.
     *
     * A FreeTV build gets the badge its environment and version earn — the same picture the TV
     * shows after an install — so the list distinguishes two PreProd builds the way the home
     * screen does. Everything else takes its bundled brand icon, and an app we ship none for
     * keeps the placeholder.
     */
    private async resolveListIcons(apps: SdbAppInfo[]): Promise<void> {
        const icons = new Map<string, string>();
        for (const app of apps) {
            const fields = [app.id, app.name, app.tizenId] as const;
            const badge = tizenEnvironmentIcon(this.appVersions.get(app.id), ...fields);
            if (badge?.environment) {
                try {
                    icons.set(app.id, await renderEnvironmentBadgeUrl(badge.base, badge.environment, badge.version));
                    continue;
                } catch (e) {
                    // Fall through to the plain brand icon rather than losing the row's artwork.
                    console.warn(`[apps] could not draw the badge for ${app.id}`, e);
                }
            }
            const asset = badge?.base ?? brandIcon(...fields);
            if (asset) icons.set(app.id, asset);
        }
        this.listIcons = icons;
    }

    /** A click on a row of the picker: open that TV. */
    pick(key: string): void {
        const device = this.devices.find(d => tizenSerial(d) === key);
        if (device) this.state.select(device);
    }

    async loadApps(force = false): Promise<void> {
        if (!this.serial) return;
        if (!force) {
            const cached = this.state.getCachedApps(this.serial);
            if (cached) {
                this.apps = cached.apps;
                this.appVersions = cached.versions;
                await this.resolveListIcons(this.filteredApps ?? []);
                return;
            }
        }
        this.loadingApps = true;
        this.apps = null;
        this.appVersions = new Map();
        this.listIcons = new Map();
        this.appsError = undefined;
        try {
            this.apps = await this.sdb.listApps(this.serial);
            // Fetch versions for filtered apps in parallel
            if (this.apps && this.filteredApps) {
                const serial = this.serial;
                await Promise.all(this.filteredApps.map(async app => {
                    const ver = app.versionName || await this.sdb.getAppVersion(serial, app.tizenId || app.id);
                    if (ver) this.appVersions.set(app.id, ver);
                }));
            }
            this.state.setCachedApps(this.serial, {apps: this.apps ?? [], versions: this.appVersions});
            await this.resolveListIcons(this.filteredApps ?? []);
        } catch (e) {
            this.appsError = e as Error;
        } finally {
            this.loadingApps = false;
        }
    }

    async configureCert(): Promise<void> {
        const ref = this.modalService.open(TizenWizardComponent, {
            size: 'lg', centered: true, scrollable: true,
        });
        (ref.componentInstance as TizenWizardComponent).startStep = 3;
        await ref.result.catch(() => {});
        // Banner re-evaluates via certProfile getter automatically
    }

    openRemote(): void {
        if (!this.selected || !this.serial) return;
        const ref = this.modalService.open(TizenRemoteDialogComponent, {centered: true});
        const inst = ref.componentInstance as TizenRemoteDialogComponent;
        inst.device = this.selected;
        inst.serial = this.serial;
    }

    /**
     * The environment badge for a WGT about to be installed, or `null` when it should keep its
     * packaged icon.
     *
     * Every FreeTV build ships the same green icon, so a TV holding PreProd and UAT side by side
     * shows two identical tiles — and two PreProd builds a week apart are worse still, since
     * nothing on the tile says which one is on the TV. The badge carries the build version for
     * exactly that, which is why it is drawn here rather than picked from a bundled file.
     *
     * webOS fixes the same problem after the install, writing the icon over SFTP. A retail Samsung
     * TV refuses sdb writes to `/opt/share/webappservice/apps_icon/`, so here the icon goes into
     * the package instead — which the install flow is already rebuilding and re-signing anyway.
     *
     * Best-effort: a WGT we cannot read, or artwork we cannot draw, installs with the icon it
     * shipped rather than failing an install over a picture.
     */
    private async environmentIconFor(path: string): Promise<{label: string; wgtIcon: WgtIcon} | null> {
        this.iconProblem = null;
        try {
            const info = await this.sdb.readWgtInfo(path);
            const icon = tizenEnvironmentIcon(info.version, info.id, info.name);
            tizenLog(`${info.id} v${info.version || '?'}, icon entry "${info.icon}" → ${icon ? icon.describe : 'no badge'}`);
            if (!icon) {
                if (isPriorityApp(info.id, info.name)) {
                    this.iconProblem = `no environment marker on ${info.id}`;
                }
                return null;
            }
            const png = icon.environment
                ? await renderEnvironmentBadge(icon.base, icon.environment, icon.version)
                : await readIcon(icon.base);
            tizenLog(`drew ${icon.describe} from ${icon.base} — ${png.length} bytes, replacing ${info.icon}`);
            return {label: icon.describe, wgtIcon: {entry: info.icon, png}};
        } catch (e) {
            // Best-effort, but not silent: the install carries on with the packaged icon, and the
            // reason lands in the log and on the progress dialog rather than looking like the
            // badge simply does not work.
            this.iconProblem = e instanceof Error ? e.message : String(e);
            tizenLog('could not draw the environment icon', e);
            return null;
        }
    }

    install(source: string): void {
        void (source === 'confluence' ? this.installFromConfluence() : this.installWgt());
    }

    async installWgt(): Promise<void> {
        if (!this.serial || this.installing) return;
        const path = await this.sdb.openWgtChooser().catch(() => null);
        if (path) await this.installWgtFile(path);
    }

    /** A package dropped on the page; `<app-package-drop>` has already checked it is a WGT / TPK. */
    onDrop(paths: string[]): void {
        void this.installWgtFile(paths[0]);
    }

    /** The newest UAT / PREPROD build from Confluence, through the same signed install. */
    async installFromConfluence(): Promise<void> {
        if (!this.serial || this.installing) return;
        const build = await ConfluenceBuildsDialogComponent.pick(
            this.modalService, 'Install from Confluence — Samsung', RELEASE_PAGES.smartTv, TIZEN_TABS);
        if (build) await this.installWgtFile(build.path);
    }

    private async installWgtFile(path: string): Promise<void> {
        if (!this.serial || this.installing) return;

        // Ensure cert profile is configured
        let certProfile = this.state.getCertProfile();
        if (!certProfile) {
            await this.configureCert();
            certProfile = this.state.getCertProfile();
            if (!certProfile) return; // user skipped
        }

        // Tizen Studio: the path saved when the certificate was configured, otherwise the one the app
        // finds (on Windows, inside QA Tool's own folder), which is then remembered.
        let studioPath = this.state.getStudioPath();
        if (!studioPath) {
            studioPath = (await this.sdb.detectTizenStudio().catch(() => null))?.path ?? null;
            if (studioPath) this.state.setStudioPath(studioPath);
        }
        if (!studioPath) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Tizen Studio path unknown',
                message: 'Please re-configure your certificate — browse to your SamsungCertificate folder again.',
                positive: 'Configure',
            }).result.then(() => this.configureCert()).catch(() => {});
            return;
        }

        const icon = await this.environmentIconFor(path);

        // One bar, one title: the stages (certificate, connect, sign, send) are not QA's concern.
        const progress = ProgressDialogComponent.open(this.modalService, {closable: true});
        const dialog = progress.componentInstance as ProgressDialogComponent;
        const TITLE = 'Installing on the TV';
        dialog.update(TITLE, 0);
        let progressClosed = false;
        this.installing = true;
        try {
            await this.sdb.installSigned(
                this.serial, path, certProfile, studioPath,
                p => dialog.update(TITLE, p.percent),
                icon?.wgtIcon,
            );
            tizenLog(`installed ${path} on ${this.serial}`);
            dialog.update(TITLE, 99);
            if (this.serial) this.state.invalidateApps(this.serial);
            await this.loadApps();
            dialog.update(TITLE, 100);
        } catch (e) {
            progressClosed = true;
            progress.close(true);
            const msg = typeof e === 'string' ? e : ((e as Error)?.message ?? String(e));
            tizenLog(`install of ${path} on ${this.serial} failed`, msg);
            // Match the bracketed pkgmgr codes (`install failed[118, -12]`) rather than a
            // bare '-11' / '-12', which also turn up in paths and version strings.
            const friendly =
                /\[\s*\d+\s*,\s*-11\s*]/.test(msg)
                    ? 'This app is already installed on the TV, signed with a different author certificate '
                      + '(for example the Samsung Store version, or a build signed by someone else). '
                      + 'A TV only updates an app signed by the same author, so it has to be removed first.\n\n'
                      + 'Click Remove on the app in the list. If the TV refuses, delete it on the TV: '
                      + 'Apps → Settings (gear icon) → select the app → Delete. Then install again.'
                    : /\[\s*\d+\s*,\s*-12\s*]/.test(msg)
                        ? 'The TV rejected the package signature. Its DUID is most likely missing from '
                          + 'the Samsung distributor certificate that signed the build — add this TV in '
                          + 'Certificate Manager, then try again.'
                        : msg;
            MessageDialogComponent.open(this.modalService, {
                title: 'Install failed',
                message: friendly || 'Unknown error — check that the TV is connected and the certificate is valid.',
                // Keep the raw CLI output reachable — the friendly text is a guess at the cause.
                error: friendly === msg ? undefined : Object.assign(new Error(friendly), {details: msg}),
                positive: 'Close',
            });
            return;
        } finally {
            this.installing = false;
            if (!progressClosed) progress.close(true);
        }
    }

    /** App id being launched: its Launch button shows a spinner while the TV accepts the command. */
    launching: string | null = null;

    async launchApp(app: SdbAppInfo): Promise<void> {
        if (!this.serial || this.launching) return;
        this.launching = app.id;
        try {
            await this.sdb.launch(this.serial, app.runtimeId || app.id);
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to launch app',
                message: (e as Error).message,
                error: e as Error,
                positive: 'Close',
            });
        } finally {
            this.launching = null;
        }
    }

    async killApp(app: SdbAppInfo): Promise<void> {
        if (!this.serial || this.killing) return;
        this.killing = app.id;
        const killId = app.runtimeId || app.id;
        console.log('[kill] app:', JSON.stringify({id: app.id, runtimeId: app.runtimeId, tizenId: app.tizenId}), '→ killing with:', killId);
        try {
            const result = await this.sdb.kill(this.serial, killId);
            console.log('[kill] success, result:', result);
        } catch (e) {
            const msg = (e as Error).message ?? '';
            console.error('[kill] error:', msg);
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to kill app',
                message: msg,
                error: e as Error,
                positive: 'Close',
            });
        } finally {
            this.killing = null;
        }
    }

    async uninstallApp(app: SdbAppInfo): Promise<void> {
        if (!this.serial) return;
        const confirm = MessageDialogComponent.open(this.modalService, {
            title: 'Uninstall App',
            message: `Uninstall "${app.name}"?`,
            positive: 'Uninstall',
            positiveStyle: 'danger',
            negative: 'Cancel',
            autofocus: 'negative',
        });
        if (!await confirm.result.catch(() => false)) return;

        const refused = (details: string) => MessageDialogComponent.open(this.modalService, {
            title: `Couldn't remove ${app.name}`,
            message: 'The TV did not allow the app to be removed from here — some TV models or firmware '
                + 'only let the TV itself uninstall certain apps.\n\n'
                + 'Delete it on the TV instead: Apps → Settings (gear icon) → select the app → Delete.',
            error: Object.assign(new Error('The TV refused the uninstall'), {details}),
            positive: 'Close',
        });

        try {
            await this.sdb.uninstall(this.serial, app.tizenId || app.id, app.runtimeId);
        } catch (e) {
            refused((e as Error).message);
            return;
        }
        this.state.invalidateApps(this.serial);
        await this.loadApps();
        // The TV can answer without an error and still keep the app; trust the list, not the answer.
        const ids = [app.id, app.tizenId, app.runtimeId].filter(Boolean);
        if (this.apps?.some(a => ids.includes(a.id) || ids.includes(a.tizenId))) {
            refused('The app is still in the TV\'s app list after the uninstall command.');
        }
    }

async inspectApp(app: SdbAppInfo): Promise<void> {
        if (!this.serial || !this.selected) return;
        this.inspecting = app.id;
        try {
            // Debug requires the tizenId format (e.g. Plusdrei00.FreeTV), not numeric app id
            const debugId = app.tizenId || app.id;
            const port = await this.sdb.debug(this.serial, debugId);
            await openUrl(`http://${this.selected.ip}:${port}`);
        } catch (e) {
            this.inspectFailed(e);
        } finally {
            this.inspecting = null;
        }
    }

    /**
     * Logs: the same debug launch as Inspect (it restarts the app, so it is done once, here), then the
     * in-app viewer attaches to that port and shows the app's requests and console.
     */
    async openLogs(app: SdbAppInfo): Promise<void> {
        if (!this.serial || !this.selected) return;
        this.openingLogs = app.id;
        try {
            const port = await this.sdb.debug(this.serial, app.tizenId || app.id);
            await this.router.navigate(['/tizen/logs'], {queryParams: {host: this.selected.ip, port, name: app.name}});
        } catch (e) {
            this.inspectFailed(e);
        } finally {
            this.openingLogs = null;
        }
    }

    private inspectFailed(e: unknown): void {
        const raw = (e as Error).message ?? '';
        const cannotInspect = /closed|not allowed|permission|denied|unsupported/i.test(raw);
        MessageDialogComponent.open(this.modalService, {
            title: 'Inspect failed',
            message: cannotInspect
                ? `This app cannot be inspected.\n\nOnly sideloaded development builds support remote inspection.`
                : raw,
            positive: 'Close',
        });
    }
}

/**
 * Writes to the app's log file as well as the console.
 *
 * `console.log` alone reaches neither: a release build opens no devtools, and the log plugin's
 * `attachConsole()` pipes the Rust log *into* the webview console rather than the reverse. Calling
 * the plugin's `info`/`warn` is what actually lands a line in ~/Library/Logs/<bundle id>/ —
 * the same thing `installLog` does on the webOS side.
 */
function tizenLog(message: string, error?: unknown): void {
    if (error === undefined) {
        console.log(`[Tizen] ${message}`);
        logInfo(`[Tizen] ${message}`).catch(() => undefined);
        return;
    }
    console.warn(`[Tizen] ${message}`, error);
    logWarn(`[Tizen] ${message}: ${error instanceof Error ? error.message : String(error)}`)
        .catch(() => undefined);
}
