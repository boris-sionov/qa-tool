import {Component, Inject, OnDestroy, OnInit, Optional} from '@angular/core';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {firstValueFrom, noop, Subscription} from 'rxjs';
import {Device} from '../types';
import {
    DeviceInfo,
    DeviceManagerService,
    DevModeService,
    DevModeStatus,
    ScreenshotMethod,
} from '../core/services';
import {ProgressDialogComponent} from '../shared/components/progress-dialog/progress-dialog.component';
import {MessageDialogComponent} from "../shared/components/message-dialog/message-dialog.component";
import {RemoteFileService} from "../core/services/remote-file.service";
import {open as openPath} from "@tauri-apps/plugin-shell";
import {fromPromise} from "rxjs/internal/observable/innerFrom";
import {LgComponent} from "../lg/lg.component";
import {scanAndAddLg} from "../lg/scan-add";

@Component({
    selector: 'app-info',
    templateUrl: './info.component.html',
    styleUrls: ['./info.component.scss']
})
export class InfoComponent implements OnInit, OnDestroy {
    device: Device | null = null;
    deviceInfo: DeviceInfo | null = null;
    devModeInfo: DevModeStatus | null = null;
    infoError: any;
    loading = false;
    copySuccess = false;
    deviceSubscription!: Subscription;
    infoSubscription?: Subscription;

    async copyDeviceInfo(): Promise<void> {
        if (!this.deviceInfo) return;
        const modelName = this.deviceInfo.modelName || '';
        const osVersion = this.deviceInfo.osVersion || '';
        const text = `Model Name: ${modelName}\nwebOS Version: ${osVersion}`;
        try {
            await navigator.clipboard.writeText(text);
            this.copySuccess = true;
            setTimeout(() => { this.copySuccess = false; }, 2000);
        } catch (err) {
            console.error('Failed to copy:', err);
        }
    }

    constructor(
        private modalService: NgbModal,
        public deviceManager: DeviceManagerService,
        private files: RemoteFileService,
        private devMode: DevModeService,
        @Optional() @Inject(LgComponent) private lg: LgComponent | null,
    ) {
    }

    /** The picker's Scan devices: find an LG on the network and open the add wizard for it. */
    async scanForTv(): Promise<void> {
        const saved = (await firstValueFrom(this.deviceManager.devices$)) ?? [];
        await scanAndAddLg(this.modalService, this.lg, saved.map(d => d.host));
    }

    ngOnInit(): void {
        this.deviceSubscription = this.deviceManager.selected$.subscribe((selected) => {
            this.device = selected;
            this.deviceInfo = null;
            this.devModeInfo = null;
            this.loadInfo();
        });
    }

    ngOnDestroy() {
        this.deviceSubscription.unsubscribe();
        this.infoSubscription?.unsubscribe();
    }

    loadInfo(): void {
        const device = this.device;
        if (!device) return;
        this.infoError = null;
        this.loading = true;
        this.infoSubscription?.unsubscribe();
        this.infoSubscription = fromPromise(this.deviceManager.getDeviceInfo(device)).subscribe({
            next: (info) => {
                this.deviceInfo = info;
                this.loadDevModeInfo(device).then(noop).finally(() => this.loading = false);
            },
            error: (e) => {
                this.infoError = e;
                this.loading = false;
            }
        });
    }

    async renewDevMode(): Promise<void> {
        const device = this.device;
        if (!device) return;
        await this.deviceManager.extendDevMode(device);
        this.devMode.invalidateStatus(device.name);
        await this.loadDevModeInfo(device);
    }

    async takeScreenshot(method: ScreenshotMethod = 'DISPLAY'): Promise<void> {
        // TODO: unify root check
        const device = this.device;
        if (!device || device.username !== 'root') return;
        const progress = ProgressDialogComponent.open(this.modalService);
        try {
            const imgPath = await this.deviceManager.takeScreenshot(device, method);
            const tempPath = await this.files.getTemp(device, imgPath)
                .finally(() => this.files.rm(device, imgPath, false).catch(noop));
            await openPath(tempPath);
        } catch (e) {
            MessageDialogComponent.open(this.modalService, {
                message: 'Failed to take screenshot',
                error: e as Error,
                positive: 'OK'
            });
        } finally {
            progress.dismiss();
        }
    }

    private async loadDevModeInfo(device: Device): Promise<void> {
        if (!device || device.username !== 'prisoner') {
            this.devModeInfo = null;
            return;
        }
        try {
            this.devModeInfo = await this.devMode.status(device);
        } catch (e) {
            this.devModeInfo = null;
        }
    }
}
