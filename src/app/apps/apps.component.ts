import {AppConfig} from '../../environments/environment';
import {Component, Inject, OnDestroy, OnInit, Optional} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {Router} from '@angular/router';
import {firstValueFrom, noop, Observable, Subscription} from 'rxjs';
import {Device, PackageInfo, RawPackageInfo} from '../types';
import {AppManagerService, DeviceManagerService} from '../core/services';
import {IconStampResult} from '../core/services/app-manager.service';
import {MessageDialogComponent} from '../shared/components/message-dialog/message-dialog.component';
import {ProgressDialogComponent} from '../shared/components/progress-dialog/progress-dialog.component';
import {open as showOpenDialog} from '@tauri-apps/plugin-dialog';
import {open as openUrl} from '@tauri-apps/plugin-shell';
import {basename, downloadDir} from "@tauri-apps/api/path";
import {APP_ID_HBCHANNEL} from "../shared/constants";
import {RELEASE_PAGES} from '../core/services/confluence.service';
import {BuildTab, ConfluenceBuildsDialogComponent} from '../shared/components/confluence-builds/confluence-builds-dialog.component';

/** The LG builds on "Releases Smart TV", told apart by file name. UHD only — QA's sets are UHD. */
const LG_TABS: BuildTab[] = [
    {label: 'PREPROD', kinds: [{label: 'PREPROD', match: /lg-webos-uhd-preprod-.*\.ipk$/i}]},
    {label: 'UAT', kinds: [{label: 'UAT', match: /lg-webos-uhd-uat-.*\.ipk$/i}]},
];
import {HbchannelRemoveComponent} from "./hbchannel-remove/hbchannel-remove.component";
import {InstallSource} from '../shared/components/install-menu/install-menu.component';
import {LgComponent} from '../lg/lg.component';
import {scanAndAddLg} from '../lg/scan-add';

@Component({
    selector: 'app-apps',
    templateUrl: './apps.component.html',
    styleUrls: ['./apps.component.scss']
})
export class AppsComponent implements OnInit, OnDestroy {
    readonly minimal = AppConfig.minimal;
    readonly installSources: InstallSource[] = [{id: 'file', label: 'From file', icon: 'bi-folder2-open'}, ...(AppConfig.minimal ? [] : [{id: 'confluence', label: 'From Confluence', icon: 'bi-journal-arrow-down', hint: 'The newest UAT or PREPROD build from Confluence'}])];

    packages$?: Observable<PackageInfo[] | null>;
    device: Device | null = null;
    devices$?: Observable<Device[]|null>;

    private deviceSubscription?: Subscription;
    private packagesSubscription?: Subscription;

    constructor(
        public deviceManager: DeviceManagerService,
        private modalService: NgbModal,
        private appManager: AppManagerService,
        @Optional() @Inject(LgComponent) private lg: LgComponent | null,
        private router: Router,
    ) {
    }

    /** The picker's Scan devices: find an LG on the network and open the add wizard for it. */
    async scanForTv(): Promise<void> {
        const saved = (await firstValueFrom(this.deviceManager.devices$)) ?? [];
        await scanAndAddLg(this.modalService, this.lg, saved.map(d => d.host));
    }

    ngOnInit(): void {
        this.devices$ = this.deviceManager.devices$;
        this.deviceSubscription = this.deviceManager.selected$.subscribe((device) => {
            this.device = device;
            if (device) {
                this.loadPackages();
            } else {
                this.packages$ = undefined;
                this.packagesSubscription?.unsubscribe();
                this.packagesSubscription = undefined;
            }
        });
    }

    ngOnDestroy(): void {
        this.deviceSubscription?.unsubscribe();
        this.packagesSubscription?.unsubscribe();
        this.packagesSubscription = undefined;
    }

    loadPackages(): void {
        const device = this.device;
        if (!device) return;
        this.packagesSubscription?.unsubscribe();
        this.packages$ = this.appManager.packages$(device);
        this.packagesSubscription = this.packages$.subscribe({
            next: noop, error: noop
        });
        // Developer apps only: the full TV list needs the remote-control pairing, which makes the
        // TV ask for confirmation.
        this.appManager.load(device).catch(noop);
    }

    install(source: string): void {
        void (source === 'confluence' ? this.installFromConfluence() : this.openInstallChooser());
    }

    async openInstallChooser(): Promise<void> {
        if (!this.device) return;
        const path = await showOpenDialog({
            filters: [{name: 'IPK package', extensions: ['ipk']}],
            multiple: false,
            defaultPath: await downloadDir(),
        }).then(result => result);
        if (!path) {
            return;
        }
        await this.installIpk(path);
    }

    /** The newest UAT / PREPROD build from Confluence, through the same install. */
    async installFromConfluence(): Promise<void> {
        if (!this.device) return;
        const build = await ConfluenceBuildsDialogComponent.pick(
            this.modalService, 'Install from Confluence — LG', RELEASE_PAGES.smartTv, LG_TABS);
        if (build) await this.installIpk(build.path);
    }

    /** An IPK dropped on the page; `<app-package-drop>` has already checked it is one. */
    onDrop(paths: string[]): void {
        void this.installIpk(paths[0]);
    }

    /** An install is running — its dialog may have been closed with the X, so a second must not start. */
    private installing = false;

    private async installIpk(path: string): Promise<void> {
        if (!this.device || this.installing) return;
        this.installing = true;
        const progress = ProgressDialogComponent.open(this.modalService, {closable: true});
        const component = progress.componentInstance as ProgressDialogComponent;
        let icons: IconStampResult | undefined;
        try {
            icons = await this.appManager.installByPath(this.device, path,
                (progress, statusText) => component.update(statusText, progress));
        } catch (e) {
            console.warn(e);
            this.handleInstallationError(await basename(path), e as Error);
        } finally {
            this.installing = false;
            progress.close(true);
        }
        // The install itself worked; say so when the environment icon didn't follow, instead of
        // leaving a generic tile and no explanation.
        if (icons?.problems.length) {
            MessageDialogComponent.open(this.modalService, {
                title: 'App icon not updated',
                message: `${icons.stamped.length ? `Stamped ${icons.stamped.join(', ')}. ` : ''}`
                    + `The app is installed, but its icon was left as the IPK shipped it:\n\n`
                    + icons.problems.join('\n'),
                positive: 'Close',
            });
        }
    }

    /** App id being launched: its Launch button shows a spinner while the TV accepts the command. */
    launching: string | null = null;

    async launchApp(id: string): Promise<boolean> {
        if (!this.device || this.launching) return false;
        this.launching = id;
        try {
            await this.appManager.launch(this.device, id);
            return true;
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to launch app',
                message: (e as Error).message,
                error: e as Error,
                positive: 'Close',
            });
            return false;
        } finally {
            this.launching = null;
        }
    }

    killApp(id: string): void {
        if (!this.device) return;
        this.appManager.close(this.device, id).then(noop);
    }

    /**
     * Logs: launches the app, then the in-app viewer attaches to the TV's inspector (port 9998, the one
     * Inspect opens in the browser) and shows that page's requests and console.
     */
    async openLogs(id: string, title: string): Promise<void> {
        const host = this.device?.host;
        if (!host || !await this.launchApp(id)) return;
        await this.router.navigate(['/lg/logs'], {queryParams: {host, port: 9998, name: title, match: id}});
    }

    /** App id being opened for Inspect: its button shows a spinner until DevTools is up. */
    inspecting: string | null = null;

    /**
     * The TV's inspector (:9998) lists only apps that are running, so an app that is closed is
     * launched first and given a few seconds to start before the inspector opens.
     */
    async inspectApp(id: string): Promise<void> {
        const device = this.device;
        if (!device || this.inspecting) return;
        this.inspecting = id;
        try {
            // Unknown (null) counts as closed: launching an app that is already open only brings it forward.
            if (await this.appManager.isRunning(device, id) !== true) {
                await this.appManager.launch(device, id);
                for (let i = 0; i < 10; i++) {
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    if (await this.appManager.isRunning(device, id) !== false) break;
                }
            }
            await openUrl(`http://${device.host}:9998`);
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                title: 'Failed to inspect app',
                message: (e as Error).message,
                error: e as Error,
                positive: 'Close',
            });
        } finally {
            this.inspecting = null;
        }
    }

    async removePackage(pkg: RawPackageInfo): Promise<boolean> {
        if (!this.device) return false;
        const confirm = MessageDialogComponent.open(this.modalService, {
            title: 'Uninstall App',
            message: `Uninstall app \"${pkg.title}\"?`,
            positive: 'Uninstall',
            positiveStyle: 'danger',
            negative: 'Cancel',
            autofocus: 'negative',
        });
        if (!await confirm.result.catch(() => false)) return false;
        if (pkg.id === APP_ID_HBCHANNEL) {
            const doubleConfirm = MessageDialogComponent.open(this.modalService, {
                message: HbchannelRemoveComponent,
                positive: 'Yes, uninstall Homebrew Channel',
                positiveStyle: 'danger',
                negative: 'Cancel',
                autofocus: 'negative',
            });
            if (!await doubleConfirm.result.catch(() => false)) return false;
        }
        const progress = ProgressDialogComponent.open(this.modalService);
        try {
            await this.appManager.remove(this.device, pkg.id);
            return true;
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                message: `Failed to uninstall ${pkg.title}`,
                error: e as Error,
                positive: 'Close'
            });
            return false;
        } finally {
            progress.close(true);
        }
    }

    private handleInstallationError(name: string, e: Error) {
        MessageDialogComponent.open(this.modalService, {
            title: `Failed to install ${name}`,
            message: e.message,
            error: e,
            positive: 'Close',
        });
    }
}
