import {scanAndAddAndroidTv} from '../wizard/scan-add';
import {matches} from '../../shared/components/list-filter/list-filter.component';
import {AppConfig} from '../../../environments/environment';
import {Component, OnDestroy, OnInit} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {noop, Subscription} from 'rxjs';
import {ConnectionCheckService} from '../../core/services/connection-check.service';
import {AdbService, AdbPackageInfo} from '../../core/services/adb.service';
import {AdbConnection, AdbStateService, deviceSerial, SavedDevice} from '../adb-state.service';
import {MessageDialogComponent} from '../../shared/components/message-dialog/message-dialog.component';
import {ProgressDialogComponent} from '../../shared/components/progress-dialog/progress-dialog.component';
import {extractMessage} from '../../core/utils/error.utils';
import {environmentIcon} from '../../shared/app-environment-icons';
import {brandIcon} from '../../shared/app-brand-icons';
import {CollectLogsComponent} from '../../shared/components/collect-logs/collect-logs.component';
import {ApkLibraryComponent, LibraryPick} from '../library/apk-library.component';
import {InstallSource} from '../../shared/components/install-menu/install-menu.component';
import {PickerDevice} from '../../shared/components/device-picker/picker-device';
import {DeviceStatus} from '../../shared/components/device-list/device-list.component';

/** pm's answers when an APK cannot replace the installed app without an uninstall first. */
const REPLACE_REFUSED = /INSTALL_FAILED_UPDATE_INCOMPATIBLE|INSTALL_FAILED_VERSION_DOWNGRADE/;

@Component({
    selector: 'app-android-tv-apps',
    templateUrl: './android-tv-apps.component.html',
    styleUrls: ['./android-tv-apps.component.scss']
})
export class AndroidTvAppsComponent implements OnInit, OnDestroy {
    readonly installSources: InstallSource[] = [{id: 'file', label: 'From file', icon: 'bi-folder2-open'}, ...(AppConfig.minimal ? [] : [{id: 'library', label: 'From library', icon: 'bi-collection', hint: 'A version from the shared APK library — downgrades allowed'}])];

    packages: AdbPackageInfo[] | null = null;
    search = '';
    packagesError?: Error;
    loading = false;
    selected: SavedDevice | null = null;
    connection: AdbConnection = {device: null, status: 'none'};
    connectionError?: Error;
    private devices: SavedDevice[] = [];
    pickerDevices: PickerDevice[] = [];
    private sub?: Subscription;
    private iconPaths = new Map<string, string>();
    /** An install is running — its dialog may have been closed with the X, so a second must not start. */
    private installing = false;

    constructor(private adb: AdbService, public state: AdbStateService, private modalService: NgbModal,
                private checks: ConnectionCheckService) {}

    /** The error card's **Check connection**. */
    readonly checkConnection = () => this.checks.androidTv(this.selected!);

    /** The whole-TV log collector: clears the log, streams it live and saves it when QA is done. */
    collectLogs(): void {
        if (!this.serial || !this.selected) return;
        const ref = this.modalService.open(CollectLogsComponent, {size: 'xl', centered: true, backdrop: 'static', keyboard: false});
        ref.componentInstance.serial = this.serial;
        ref.componentInstance.deviceName = this.selected.name;
        ref.result.catch(noop);
    }

    async screenshot(): Promise<void> {
        if (!this.serial || !this.selected) return;
        const progress = ProgressDialogComponent.open(this.modalService);
        (progress.componentInstance as ProgressDialogComponent).update('Taking a screenshot');
        try {
            const path = await this.adb.screenshot(this.serial, this.selected.name);
            progress.close(true);
            MessageDialogComponent.open(this.modalService, {title: 'Screenshot saved', message: path, positive: 'Close'});
        } catch (e) {
            progress.close(true);
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to take a screenshot', message: extractMessage(e, 'Failed to take a screenshot'), positive: 'Close',
            });
        }
    }

    /** Opens the "add a remote" screen on the TV, which starts searching for a new remote to pair. */
    async pairRemote(): Promise<void> {
        if (!this.serial) return;
        try {
            await this.adb.openRemotePairing(this.serial);
            MessageDialogComponent.open(this.modalService, {
                title: 'Pair a remote',
                message: 'The TV is now searching for a remote. Put the new remote in pairing mode and pick it on the TV screen.',
                positive: 'Close',
            });
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Could not open remote pairing', message: extractMessage(e, 'Could not open remote pairing'), positive: 'Close',
            });
        }
    }

    /** The icon to draw for an app, or `null` for the ATV placeholder. */
    iconPath(packageId: string): string | null {
        return this.iconPaths.get(packageId) ?? null;
    }

    /**
     * Takes a new app list and works out what each row's icon is.
     *
     * A FreeTV build gets the badged icon for its environment — PREPROD, UAT, PROD TEST — because
     * every FreeTV APK ships the same green icon and the list would otherwise be a row of
     * identical tiles. Other brands get the bundled artwork the Samsung list uses
     * (`assets/brand-icons/`); anything else gets the placeholder. Nothing is read from the APK.
     *
     * Resolved here rather than in `iconPath`, which the template calls on every row on every
     * change-detection pass.
     */
    get shown(): AdbPackageInfo[] {
        return (this.packages ?? []).filter(p => matches(this.search, p.name, p.id));
    }

    private setPackages(packages: AdbPackageInfo[] | null): void {
        this.packages = packages;
        this.iconPaths = new Map((packages ?? []).flatMap(pkg => {
            const asset = environmentIcon('android-tv', pkg.id, pkg.name)?.asset
                ?? brandIcon(pkg.id, pkg.name);
            return asset ? [[pkg.id, asset] as const] : [];
        }));
    }

    ngOnInit(): void {
        this.sub = new Subscription();

        this.sub.add(this.state.selected$.subscribe(dev => this.selected = dev));
        this.sub.add(this.state.connection$.subscribe(conn => {
            this.connection = conn;
            this.connectionError = conn.status === 'failed' ? new Error(conn.error) : undefined;
            this.setPackages(null);
            this.packagesError = undefined;
            if (conn.status === 'connected') this.loadPackages();
        }));

        this.loadDevices();
    }

    ngOnDestroy(): void {
        this.sub?.unsubscribe();
    }

    get serial(): string | null {
        const dev = this.state.selected$.value;
        return dev ? deviceSerial(dev) : null;
    }

    private loadDevices(): void {
        this.devices = this.state.getSavedDevices();
        this.pickerDevices = this.devices.map(d => ({key: deviceSerial(d), name: d.name, address: d.ip, lastConnected: d.lastConnected}));
    }

    /** The picker's Scan devices: find a TV on the network, add it, redraw the list and check its dot. */
    async scanForTv(): Promise<void> {
        if (!await scanAndAddAndroidTv(this.modalService, this.devices.map(d => d.ip))) return;
        this.loadDevices();
        void this.state.scan();
    }

    /** The picker's Reset: find the TVs adb holds, then redraw the list with what was saved. */
    async reset(): Promise<void> {
        await this.state.reset();
        this.loadDevices();
    }

    /** A click on a row of the picker: open that TV. */
    pick(key: string): void {
        const device = this.devices.find(d => deviceSerial(d) === key);
        if (device) this.state.choose(device);
    }

    /** The dot beside the open TV's name. */
    get chipStatus(): DeviceStatus | undefined {
        return this.connection.status === 'none' ? undefined : this.connection.status;
    }

    /** Retry from the error card: a failed connection is checked again, a failed list reloaded. */
    retry(): void {
        if (this.connection.status === 'connected') this.loadPackages(true);
        else this.state.checkConnection();
    }

    async loadPackages(force = false): Promise<void> {
        if (!this.serial) return;
        if (!force) {
            const cached = this.state.getCachedPackages(this.serial);
            if (cached) {
                this.setPackages(cached);
                return;
            }
        }
        this.packagesError = undefined;
        this.loading = true;
        this.setPackages(null);
        try {
            const packages = await this.adb.listPackages(this.serial);
            this.setPackages(packages);
            this.state.setCachedPackages(this.serial, packages);
        } catch (e) {
            this.packagesError = new Error(extractMessage(e, 'Failed to load apps'));
        } finally {
            this.loading = false;
        }
    }

    install(source: string): void {
        void (source === 'library' ? this.installFromLibrary() : this.installApk());
    }

    async installApk(): Promise<void> {
        if (!this.serial) return;
        const path = await this.adb.openApkChooser();
        if (path) await this.installApkFile(path);
    }

    /** An APK dropped on the page; `<app-package-drop>` has already checked it is one. */
    onDrop(paths: string[]): void {
        void this.installApkFile(paths[0]);
    }

    private async installApkFile(path: string): Promise<void> {
        if (!this.serial || this.installing) return;
        this.installing = true;
        const progress = ProgressDialogComponent.open(this.modalService, {closable: true});
        const component = progress.componentInstance as ProgressDialogComponent;
        try {
            component.update('Installing on the TV', 50);
            await this.adb.install(this.serial, path);
            if (this.serial) this.state.invalidatePackages(this.serial);
            await this.loadPackages();
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to install', message: extractMessage(e, 'Failed to install'), positive: 'Close',
            });
        } finally {
            this.installing = false;
            progress.close(true);
        }
    }

    /**
     * Installs an APK picked from the shared library with `adb install -r -d`.
     *
     * `-d` is not enough on a retail TV: Android honours it only for a debuggable app, so a
     * release build answers INSTALL_FAILED_VERSION_DOWNGRADE anyway — and an APK signed with a
     * different key (store build over a CI one) answers INSTALL_FAILED_UPDATE_INCOMPATIBLE. Both
     * need an uninstall first, which clears the app's data and login, so that is asked.
     */
    async installFromLibrary(): Promise<void> {
        const serial = this.serial;
        if (!serial) return;
        const picker = this.modalService.open(ApkLibraryComponent, {size: 'lg', centered: true, scrollable: true});
        const pick: LibraryPick | null = await picker.result.catch(() => null);
        if (!pick || this.installing) return;
        const label = pick.kind === 'store'
            ? `Store ${pick.version}`
            : pick.kind === 'firebase'
                ? `Firebase ${pick.build.release.version} (${pick.build.release.build})`
                : `${pick.build.label} ${pick.build.version}${/debug/i.test(pick.build.file) ? ' (debug)' : ''}`;

        this.installing = true;
        const progress = ProgressDialogComponent.open(this.modalService, {closable: true});
        const dialog = progress.componentInstance as ProgressDialogComponent;
        const TITLE = 'Installing on the TV';
        try {
            dialog.update(TITLE, 20);
            const path = pick.kind === 'store' ? await this.adb.fetchFromLibrary(pick.apk.location) : pick.build.path;
            dialog.update(TITLE, 60);
            try {
                await this.adb.install(serial, path, true);
            } catch (e) {
                const message = extractMessage(e, '');
                if (!REPLACE_REFUSED.test(message)) throw e;
                const {packageId} = await this.adb.apkManifest(path);
                const confirm = MessageDialogComponent.open(this.modalService, {
                    title: 'Uninstall first?',
                    message: (message.includes('VERSION_DOWNGRADE')
                        ? `The TV refused to downgrade ${packageId} to ${label} — Android allows that only for debug builds.`
                        : `${label} is signed with a different key than the ${packageId} on the TV.`)
                        + ' It installs after an uninstall, which also clears the app\'s data and login.',
                    positive: 'Uninstall and install', positiveStyle: 'danger', negative: 'Cancel', autofocus: 'negative',
                });
                if (!await confirm.result.catch(() => false)) return;
                dialog.update(TITLE, 75);
                await this.adb.uninstall(serial, packageId);
                dialog.update(TITLE, 85);
                await this.adb.install(serial, path, true);
            }
            dialog.update(TITLE, 100);
            this.state.invalidatePackages(serial);
            await this.loadPackages(true);
        } catch (e) {
            dialog.fail();
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to install', message: extractMessage(e, 'Failed to install'), positive: 'Close',
            });
        } finally {
            this.installing = false;
            progress.close(true);
        }
    }

    /** Package ids being opened: the Launch button shows a spinner from the click until the TV has the app on screen. */
    launching = new Set<string>();

    async launchApp(pkg: AdbPackageInfo): Promise<void> {
        const serial = this.serial;
        if (!serial || this.launching.has(pkg.id)) return;
        this.launching.add(pkg.id);
        try {
            await this.adb.launch(serial, pkg.id);
            // shortcut: gives up after 15 s without an error (a slow app or a permission screen is not a failure)
            for (let i = 0; i < 15 && !await this.adb.isForeground(serial, pkg.id).catch(() => true); i++) {
                await new Promise(r => setTimeout(r, 1000));
            }
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to launch', message: extractMessage(e, 'Failed to launch'), positive: 'Close',
            });
        } finally {
            this.launching.delete(pkg.id);
        }
    }

    /** Package ids being stopped: the Kill button shows a spinner while adb force-stops the app. */
    killing = new Set<string>();

    async killApp(pkg: AdbPackageInfo): Promise<void> {
        if (!this.serial || this.killing.has(pkg.id)) return;
        this.killing.add(pkg.id);
        try {
            await this.adb.forceStop(this.serial, pkg.id);
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to kill', message: extractMessage(e, 'Failed to kill app'), positive: 'Close',
            });
        } finally {
            this.killing.delete(pkg.id);
        }
    }

    async removePackage(pkg: AdbPackageInfo): Promise<void> {
        if (!this.serial) return;
        const confirm = MessageDialogComponent.open(this.modalService, {
            title: 'Uninstall App',
            message: `Uninstall "${pkg.name}"?`,
            positive: 'Uninstall', positiveStyle: 'danger', negative: 'Cancel', autofocus: 'negative',
        });
        if (!await confirm.result.catch(() => false)) return;
        this.removing.add(pkg.id);
        try {
            await this.adb.uninstall(this.serial, pkg.id);
            this.state.invalidatePackages(this.serial);
            await this.loadPackages();
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to uninstall', message: extractMessage(e, 'Failed to uninstall'), positive: 'Close',
            });
        } finally {
            this.removing.delete(pkg.id);
        }
    }

    /** Package ids being uninstalled: the Remove button shows a spinner instead of a blocking dialog. */
    removing = new Set<string>();
}
